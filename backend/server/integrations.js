const crypto = require("crypto");
const express = require("express");
const db = require("./db");
const { authenticate, requireAdmin } = require("./auth");
const { assertCustomerSales } = require("./settings");
const paymentProvider = require("./services/payment");
const shippingProvider = require("./services/shipping");
const notifications = require("./services/notifications");
const storage = require("./services/storage");

const router = express.Router();
const text = (value, max = 500) => String(value ?? "")
  .replace(/\0/g, "").replace(/[<>]/g, "").trim().slice(0, max);
const safeIp = (ip) => {
  if (!ip) return null;
  return ip.startsWith("::ffff:") ? ip.slice(7) : ip === "::1" ? "127.0.0.1" : ip;
};
const isAdmin = (user) => user?.role === "admin";
const validTurkishIdentity = (value) => {
  const digits = String(value || "");
  if (!/^[1-9]\d{10}$/.test(digits)) return false;
  const n = [...digits].map(Number);
  const tenth = ((n[0] + n[2] + n[4] + n[6] + n[8]) * 7 - (n[1] + n[3] + n[5] + n[7])) % 10;
  return tenth === n[9] && n.slice(0, 10).reduce((sum, item) => sum + item, 0) % 10 === n[10];
};

async function writeAudit(actorUserId, action, entityType, entityId, afterData = {}) {
  await db.query(
    `INSERT INTO audit_logs (actor_user_id,action,entity_type,entity_id,after_data)
     VALUES ($1,$2,$3,$4,$5)`,
    [actorUserId, action, entityType, String(entityId || ""), JSON.stringify(afterData)]
  );
}

async function orderForUser(orderId, user, client = db) {
  const result = await client.query(
    `SELECT o.*, u.name AS user_name, u.email AS user_email, u.phone AS user_phone
     FROM orders o JOIN users u ON u.id=o.user_id
     WHERE o.id=$1 AND ($2::boolean OR o.user_id=$3)`,
    [orderId, isAdmin(user), user.id]
  );
  return result.rows[0];
}

async function reserveOrderStock(orderId, transactionClient) {
  const reserve = async (client) => {
    const items = await client.query(
      `SELECT oi.variant_id,oi.quantity,oi.product_name,v.stock_quantity,v.reserved_quantity
       FROM order_items oi JOIN product_variants v ON v.id=oi.variant_id
       WHERE oi.order_id=$1 FOR UPDATE OF v`,
      [orderId]
    );
    for (const item of items.rows) {
      if (item.quantity > item.stock_quantity - item.reserved_quantity) {
        throw Object.assign(new Error(`${item.product_name} için ödeme tekrarına yetecek stok yok.`), { status: 409 });
      }
    }
    for (const item of items.rows) {
      await client.query(
        "UPDATE product_variants SET reserved_quantity=reserved_quantity+$1 WHERE id=$2",
        [item.quantity, item.variant_id]
      );
    }
    await client.query("UPDATE orders SET payment_status='pending' WHERE id=$1", [orderId]);
  };
  return transactionClient ? reserve(transactionClient) : db.transaction(reserve);
}

async function releaseOrderStock(orderId) {
  return db.transaction(async (client) => {
    const items = await client.query(
      `SELECT oi.variant_id,oi.quantity FROM order_items oi
       JOIN product_variants v ON v.id=oi.variant_id
       WHERE oi.order_id=$1 FOR UPDATE OF v`,
      [orderId]
    );
    for (const item of items.rows) {
      await client.query(
        "UPDATE product_variants SET reserved_quantity=GREATEST(0,reserved_quantity-$1) WHERE id=$2",
        [item.quantity, item.variant_id]
      );
    }
    await client.query("UPDATE orders SET payment_status='failed' WHERE id=$1", [orderId]);
  });
}

router.post("/payments/iyzico/initialize", authenticate, async (req, res, next) => {
  try {
    if (!(await assertCustomerSales(req, res))) return;
    const order = await orderForUser(text(req.body.orderId, 80), req.user);
    if (!order) return res.status(404).json({ error: "Sipariş bulunamadı." });
    if (order.payment_status === "paid") return res.status(409).json({ error: "Bu sipariş zaten ödendi." });
    const identityNumber = text(req.body.identityNumber, 11);
    if (!paymentProvider.mockEnabled() && !validTurkishIdentity(identityNumber)) {
      return res.status(400).json({ error: "İyzico için geçerli fatura T.C. Kimlik No gereklidir; bu bilgi kaydedilmez." });
    }

    const idempotencyKey = text(req.get("idempotency-key") || req.body.idempotencyKey, 120);
    if (!idempotencyKey) return res.status(400).json({ error: "Idempotency-Key zorunludur." });
    const existing = await db.query(
      "SELECT id,checkout_token,provider_payload,status FROM payments WHERE idempotency_key=$1",
      [idempotencyKey]
    );
    if (existing.rowCount) {
      const row = existing.rows[0];
      return res.json({
        paymentId: row.id,
        status: row.status,
        token: row.checkout_token,
        paymentPageUrl: row.provider_payload.paymentPageUrl
      });
    }
    const intent = await db.transaction(async (client) => {
      const lockedOrder = await client.query("SELECT payment_status FROM orders WHERE id=$1 FOR UPDATE", [order.id]);
      const active = await client.query(
        `SELECT id,checkout_token,provider_payload,status FROM payments
         WHERE order_id=$1 AND status IN ('pending','processing') ORDER BY created_at DESC LIMIT 1`,
        [order.id]
      );
      if (active.rowCount) return { existing: active.rows[0] };
      if (lockedOrder.rows[0].payment_status === "failed") {
        await reserveOrderStock(order.id, client);
      }
      const inserted = await client.query(
        `INSERT INTO payments (order_id,provider,amount,idempotency_key)
         VALUES ($1,'iyzico',$2,$3) RETURNING id`,
        [order.id, order.total, idempotencyKey]
      );
      return { paymentId: inserted.rows[0].id };
    });
    if (intent.existing) {
      const row = intent.existing;
      return res.json({
        paymentId: row.id,
        status: row.status,
        token: row.checkout_token,
        paymentPageUrl: row.provider_payload.paymentPageUrl
      });
    }
    const paymentId = intent.paymentId;
    const items = await db.query("SELECT * FROM order_items WHERE order_id=$1 ORDER BY id", [order.id]);
    order.request_ip = safeIp(req.ip);
    let result;
    try {
      result = await paymentProvider.initialize({
        paymentId,
        order,
        user: {
          id: req.user.id,
          name: req.user.name,
          email: req.user.email,
          phone: req.user.phone,
          identityNumber: identityNumber || "11111111110"
        },
        items: items.rows,
        callbackUrl: `${process.env.APP_BASE_URL}/api/payments/iyzico/callback?paymentId=${paymentId}`
      });
    } catch (error) {
      await db.query(
        "UPDATE payments SET status='failed',failure_reason=$1 WHERE id=$2",
        [text(error.message, 1000), paymentId]
      );
      await releaseOrderStock(order.id);
      throw error;
    }
    await db.query(
      `UPDATE payments SET checkout_token=$1,status='processing',provider_payload=$2 WHERE id=$3`,
      [result.token, JSON.stringify({ ...result.providerPayload, paymentPageUrl: result.paymentPageUrl }), paymentId]
    );
    res.status(201).json({ paymentId, token: result.token, paymentPageUrl: result.paymentPageUrl });
  } catch (error) {
    next(error);
  }
});

async function finalizePayment(paymentId, token) {
  const providerResult = await paymentProvider.retrieve(token);
  const successful = providerResult.paymentStatus === "SUCCESS";
  return db.transaction(async (client) => {
    const payment = await client.query("SELECT * FROM payments WHERE id=$1 FOR UPDATE", [paymentId]);
    if (!payment.rowCount) throw Object.assign(new Error("Ödeme kaydı bulunamadı."), { status: 404 });
    const current = payment.rows[0];
    if (current.checkout_token !== token) {
      throw Object.assign(new Error("Ödeme belirteci eşleşmiyor."), { status: 400 });
    }
    if (["paid", "failed", "cancelled"].includes(current.status)) {
      return { orderId: current.order_id, paid: current.status === "paid", duplicate: true };
    }
    await client.query("SELECT id FROM orders WHERE id=$1 FOR UPDATE", [current.order_id]);

    const stockItems = await client.query(
      `SELECT oi.variant_id,oi.quantity,oi.product_name,v.stock_quantity,v.reserved_quantity,o.user_id
       FROM order_items oi JOIN product_variants v ON v.id=oi.variant_id
       JOIN orders o ON o.id=oi.order_id
       WHERE oi.order_id=$1 FOR UPDATE OF v`,
      [current.order_id]
    );
    if (successful) {
      for (const item of stockItems.rows) {
        if (item.reserved_quantity < item.quantity || item.stock_quantity < item.quantity) {
          throw Object.assign(new Error(`${item.product_name} stok rezervasyonu geçersiz.`), { status: 409 });
        }
      }
      for (const item of stockItems.rows) {
        const stockAfter = item.stock_quantity - item.quantity;
        await client.query(
          `UPDATE product_variants SET stock_quantity=$1,
           reserved_quantity=reserved_quantity-$2 WHERE id=$3`,
          [stockAfter, item.quantity, item.variant_id]
        );
        await client.query(
          `INSERT INTO inventory_movements
           (variant_id,order_id,movement_type,quantity_delta,stock_after,note,created_by)
           VALUES ($1,$2,'sale',$3,$4,'İyzico ödemesi doğrulandı',$5)`,
          [item.variant_id, current.order_id, -item.quantity, stockAfter, item.user_id]
        );
      }
    } else {
      for (const item of stockItems.rows) {
        await client.query(
          `UPDATE product_variants
           SET reserved_quantity=GREATEST(0,reserved_quantity-$1) WHERE id=$2`,
          [item.quantity, item.variant_id]
        );
      }
    }

    const eventKey = paymentProvider.eventKey({
      paymentId,
      token,
      providerPaymentId: providerResult.paymentId,
      status: providerResult.paymentStatus
    });
    await client.query(
      `INSERT INTO payment_events
       (payment_id,provider,event_key,event_type,signature_valid,payload,processed_at)
       VALUES ($1,'iyzico',$2,'checkout_callback',TRUE,$3,NOW())
       ON CONFLICT (provider,event_key) DO NOTHING`,
      [paymentId, eventKey, JSON.stringify(providerResult)]
    );
    await client.query(
      `UPDATE payments SET status=$1::varchar,provider_payment_id=$2,failure_reason=$3,
       provider_payload=$4,paid_at=CASE WHEN $1::varchar='paid' THEN NOW() END WHERE id=$5`,
      [
        successful ? "paid" : "failed",
        providerResult.paymentId || null,
        successful ? null : (providerResult.errorMessage || "Ödeme başarısız."),
        JSON.stringify(providerResult),
        paymentId
      ]
    );
    await client.query(
      "UPDATE orders SET payment_status=$1 WHERE id=$2",
      [successful ? "paid" : "failed", current.order_id]
    );
    return { orderId: current.order_id, paid: successful, duplicate: false };
  });
}

router.post(
  "/payments/iyzico/callback",
  express.urlencoded({ extended: false, limit: "32kb" }),
  async (req, res, next) => {
    try {
      const paymentId = text(req.query.paymentId, 80);
      const token = text(req.body.token, 250);
      if (!paymentId || !token) return res.status(400).send("Geçersiz ödeme dönüşü.");
      const result = await finalizePayment(paymentId, token);
      if (result.paid && !result.duplicate) {
        const order = await db.query(
          `SELECT o.*,u.id AS uid,u.name,u.email,u.phone FROM orders o
           JOIN users u ON u.id=o.user_id WHERE o.id=$1`,
          [result.orderId]
        );
        if (order.rowCount) {
          notifications.orderUpdate({
            user: { id: order.rows[0].uid, name: order.rows[0].name, email: order.rows[0].email, phone: order.rows[0].phone },
            order: order.rows[0],
            template: "payment_paid"
          }).catch(console.error);
        }
      }
      res.redirect(303, `/odeme-sonuc.html?orderId=${encodeURIComponent(result.orderId)}&paid=${result.paid ? "1" : "0"}`);
    } catch (error) {
      next(error);
    }
  }
);

router.post("/payments/iyzico/webhook", async (req, res, next) => {
  try {
    const signature = req.get("x-iyz-signature-v3");
    if (!paymentProvider.verifyWebhook(req.body, signature)) {
      return res.status(401).json({ error: "Geçersiz İyzico webhook imzası." });
    }
    const eventKey = text(req.body.iyziReferenceCode, 180) || paymentProvider.eventKey(req.body);
    const payment = await db.query(
      `SELECT * FROM payments
       WHERE id::text=$1 OR checkout_token=$2 OR provider_payment_id=$3
       ORDER BY created_at DESC LIMIT 1`,
      [
        text(req.body.paymentConversationId, 80),
        text(req.body.token, 250),
        text(req.body.paymentId || req.body.iyziPaymentId, 160)
      ]
    );
    const inserted = await db.query(
      `INSERT INTO payment_events
       (payment_id,provider,event_key,event_type,signature_valid,payload)
       VALUES ($1,'iyzico',$2,$3,TRUE,$4)
       ON CONFLICT (provider,event_key) DO NOTHING RETURNING id`,
      [
        payment.rows[0]?.id || null,
        eventKey,
        text(req.body.iyziEventType, 80) || "webhook",
        JSON.stringify(req.body)
      ]
    );
    let webhookEventId = inserted.rows[0]?.id;
    if (!webhookEventId) {
      const existingEvent = await db.query(
        "SELECT id,processed_at FROM payment_events WHERE provider='iyzico' AND event_key=$1",
        [eventKey]
      );
      if (existingEvent.rows[0]?.processed_at) {
        return res.status(200).json({ received: true, duplicate: true });
      }
      webhookEventId = existingEvent.rows[0]?.id;
    }
    if (payment.rowCount && req.body.token) {
      const result = await finalizePayment(payment.rows[0].id, req.body.token);
      await db.query(
        "UPDATE payment_events SET processed_at=NOW() WHERE id=$1",
        [webhookEventId]
      );
      return res.json({ received: true, paid: result.paid });
    }
    res.status(202).json({ received: true, pendingReconciliation: true });
  } catch (error) {
    next(error);
  }
});

router.post("/payments/mock/:paymentId/complete", authenticate, async (req, res, next) => {
  try {
    if (!paymentProvider.mockEnabled()) return res.status(404).json({ error: "Mock ödeme kapalı." });
    const payment = await db.query(
      `SELECT p.* FROM payments p JOIN orders o ON o.id=p.order_id
       WHERE p.id=$1 AND (o.user_id=$2 OR $3::boolean)`,
      [req.params.paymentId, req.user.id, isAdmin(req.user)]
    );
    if (!payment.rowCount) return res.status(404).json({ error: "Ödeme bulunamadı." });
    const result = await finalizePayment(payment.rows[0].id, payment.rows[0].checkout_token);
    res.json(result);
  } catch (error) {
    next(error);
  }
});

router.get("/payments/:paymentId", authenticate, async (req, res, next) => {
  try {
    const result = await db.query(
      `SELECT p.id,p.order_id,p.provider,p.status,p.amount,p.currency,p.failure_reason,p.paid_at,p.created_at
       FROM payments p JOIN orders o ON o.id=p.order_id
       WHERE p.id=$1 AND (o.user_id=$2 OR $3::boolean)`,
      [req.params.paymentId, req.user.id, isAdmin(req.user)]
    );
    if (!result.rowCount) return res.status(404).json({ error: "Ödeme bulunamadı." });
    res.json({ payment: result.rows[0] });
  } catch (error) {
    next(error);
  }
});

router.post("/admin/payments/:paymentId/refund", authenticate, requireAdmin, async (req, res, next) => {
  try {
    const result = await db.query("SELECT * FROM payments WHERE id=$1", [req.params.paymentId]);
    if (!result.rowCount) return res.status(404).json({ error: "Ödeme bulunamadı." });
    const payment = result.rows[0];
    if (payment.status === "refunded") return res.json({ refunded: true, duplicate: true });
    if (payment.status !== "paid") return res.status(409).json({ error: "Yalnızca ödenmiş işlem iade edilebilir." });
    const refunds = await paymentProvider.refund(payment, safeIp(req.ip) || "127.0.0.1");
    await db.transaction(async (client) => {
      const locked = await client.query("SELECT * FROM payments WHERE id=$1 FOR UPDATE", [payment.id]);
      if (locked.rows[0].status === "refunded") return;
      const items = await client.query(
        `SELECT oi.variant_id,oi.quantity,v.stock_quantity,o.user_id
         FROM order_items oi JOIN product_variants v ON v.id=oi.variant_id
         JOIN orders o ON o.id=oi.order_id
         WHERE oi.order_id=$1 FOR UPDATE OF v`,
        [payment.order_id]
      );
      for (const item of items.rows) {
        const stockAfter = item.stock_quantity + item.quantity;
        await client.query("UPDATE product_variants SET stock_quantity=$1 WHERE id=$2", [stockAfter, item.variant_id]);
        await client.query(
          `INSERT INTO inventory_movements
           (variant_id,order_id,movement_type,quantity_delta,stock_after,note,created_by)
           VALUES ($1,$2,'return',$3,$4,'İyzico iadesi',$5)`,
          [item.variant_id, payment.order_id, item.quantity, stockAfter, req.user.id]
        );
      }
      await client.query(
        `UPDATE payments SET status='refunded',
         provider_payload=provider_payload || $1::jsonb WHERE id=$2`,
        [JSON.stringify({ refunds }), payment.id]
      );
      await client.query(
        "UPDATE orders SET payment_status='refunded',status='iptal' WHERE id=$1",
        [payment.order_id]
      );
    });
    await writeAudit(req.user.id, "payment.refunded", "payment", payment.id, {
      orderId: payment.order_id
    });
    res.json({ refunded: true, duplicate: false });
  } catch (error) {
    next(error);
  }
});

router.post("/admin/payments/:paymentId/reconcile", authenticate, requireAdmin, async (req, res, next) => {
  try {
    const payment = await db.query("SELECT id,checkout_token FROM payments WHERE id=$1", [req.params.paymentId]);
    if (!payment.rowCount || !payment.rows[0].checkout_token) {
      return res.status(404).json({ error: "Uzlaştırılabilir ödeme bulunamadı." });
    }
    const result = await finalizePayment(payment.rows[0].id, payment.rows[0].checkout_token);
    res.json(result);
  } catch (error) {
    next(error);
  }
});

router.post("/uploads/presign", authenticate, async (req, res, next) => {
  try {
    const kind = text(req.body.kind, 30);
    if (kind === "product_image" && req.user.role !== "admin") {
      return res.status(403).json({ error: "Ürün görseli için yönetici yetkisi gerekiyor." });
    }
    if (!["product_image", "prescription"].includes(kind)) {
      return res.status(400).json({ error: "Geçersiz yükleme türü." });
    }
    if (kind === "prescription" && req.body.healthDataConsent !== true) {
      return res.status(400).json({ error: "Reçete için açık rıza onayı zorunludur." });
    }
    const contentType = text(req.body.contentType, 100).toLowerCase();
    const byteSize = Number(req.body.byteSize);
    storage.validate(kind, contentType, byteSize);
    const productId = kind === "product_image" ? text(req.body.productId, 80) : null;
    if (kind === "product_image") {
      const product = await db.query("SELECT id FROM products WHERE id=$1 AND is_active=TRUE", [productId]);
      if (!product.rowCount) return res.status(404).json({ error: "Ürün bulunamadı." });
    }
    const uploadId = crypto.randomUUID();
    const extension = contentType === "application/pdf" ? "pdf" : contentType.split("/")[1].replace("jpeg", "jpg");
    const objectKey = `${kind === "prescription" ? `prescriptions/${req.user.id}` : `products/${productId}`}/${uploadId}.${extension}`;
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000);
    await db.query(
      `INSERT INTO uploads
       (id,user_id,product_id,kind,object_key,original_name,content_type,byte_size,expires_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        uploadId, req.user.id, productId, kind, objectKey,
        text(req.body.fileName, 255) || `dosya.${extension}`,
        contentType, byteSize, expiresAt
      ]
    );
    if (kind === "prescription") {
      await db.query(
        `INSERT INTO legal_consents
         (user_id,consent_type,document_version,granted,evidence,ip_address,user_agent)
         VALUES ($1,'prescription_health_data',$2,TRUE,$3,NULLIF($4,'')::inet,$5)`,
        [
          req.user.id,
          process.env.KVKK_VERSION || "draft",
          JSON.stringify({ uploadId, explicitCheckbox: true }),
          safeIp(req.ip) || "",
          req.get("user-agent") || null
        ]
      );
    }
    const uploadUrl = await storage.presignPut({ key: objectKey, contentType });
    res.status(201).json({ uploadId, uploadUrl, expiresAt, requiredHeaders: { "Content-Type": contentType } });
  } catch (error) {
    next(error);
  }
});

router.post("/uploads/:id/complete", authenticate, async (req, res, next) => {
  try {
    const result = await db.query(
      `SELECT * FROM uploads WHERE id=$1 AND (user_id=$2 OR $3::boolean)`,
      [req.params.id, req.user.id, isAdmin(req.user)]
    );
    if (!result.rowCount) return res.status(404).json({ error: "Yükleme bulunamadı." });
    const upload = result.rows[0];
    if (upload.status === "ready") return res.json({ uploadId: upload.id, status: "ready" });
    const object = await storage.head(upload.object_key);
    const actualSize = Number(object.ContentLength);
    const signatureValid = await storage.hasValidSignature(upload.object_key, upload.content_type);
    if (actualSize < 1 || actualSize > storage.maxBytes() ||
        object.ContentType !== upload.content_type || !signatureValid) {
      await storage.remove(upload.object_key);
      await db.query("UPDATE uploads SET status='rejected' WHERE id=$1", [upload.id]);
      return res.status(422).json({ error: "Yüklenen dosya güvenlik doğrulamasından geçmedi." });
    }
    await db.transaction(async (client) => {
      await client.query(
        "UPDATE uploads SET status='ready',byte_size=$1,completed_at=NOW() WHERE id=$2",
        [actualSize, upload.id]
      );
      if (upload.kind === "product_image") {
        await client.query(
          `INSERT INTO product_images (product_id,url,alt_text,sort_order,is_primary)
           VALUES ($1,$2,'Ürün görseli',
             COALESCE((SELECT MAX(sort_order)+1 FROM product_images WHERE product_id=$1),0),
             NOT EXISTS(SELECT 1 FROM product_images WHERE product_id=$1))
           ON CONFLICT (product_id,url) DO NOTHING`,
          [upload.product_id, `/api/uploads/${upload.id}/content`]
        );
      }
    });
    res.json({ uploadId: upload.id, status: "ready" });
  } catch (error) {
    next(error);
  }
});

router.get("/uploads/:id/content", async (req, res, next) => {
  try {
    const result = await db.query(
      "SELECT object_key,kind,status FROM uploads WHERE id=$1",
      [req.params.id]
    );
    if (!result.rowCount || result.rows[0].kind !== "product_image" || result.rows[0].status !== "ready") {
      return res.status(404).end();
    }
    res.redirect(302, await storage.presignGet(result.rows[0].object_key, 300));
  } catch (error) {
    next(error);
  }
});

router.get("/uploads/:id/access", authenticate, async (req, res, next) => {
  try {
    const result = await db.query(
      `SELECT * FROM uploads WHERE id=$1 AND status='ready'
       AND (user_id=$2 OR $3::boolean)`,
      [req.params.id, req.user.id, isAdmin(req.user)]
    );
    if (!result.rowCount) return res.status(404).json({ error: "Dosya bulunamadı." });
    const access = {
      url: await storage.presignGet(
        result.rows[0].object_key,
        60,
        result.rows[0].kind === "prescription" ? result.rows[0].original_name : null
      ),
      expiresIn: 60
    };
    if (result.rows[0].kind === "prescription") {
      await writeAudit(req.user.id, "prescription.access_granted", "upload", req.params.id, {
        ownerAccess: result.rows[0].user_id === req.user.id,
        expiresIn: 60
      });
    }
    res.json(access);
  } catch (error) {
    next(error);
  }
});

router.get("/uploads", authenticate, async (req, res, next) => {
  try {
    const result = await db.query(
      `SELECT id,kind,original_name,content_type,byte_size,status,product_id,order_id,created_at
       FROM uploads WHERE user_id=$1 ORDER BY created_at DESC`,
      [req.user.id]
    );
    res.json({ uploads: result.rows });
  } catch (error) {
    next(error);
  }
});

router.delete("/uploads/:id", authenticate, async (req, res, next) => {
  try {
    const result = await db.query(
      `SELECT * FROM uploads WHERE id=$1 AND status<>'deleted'
       AND (user_id=$2 OR $3::boolean)`,
      [req.params.id, req.user.id, isAdmin(req.user)]
    );
    if (!result.rowCount) return res.status(404).json({ error: "Dosya bulunamadı." });
    await storage.remove(result.rows[0].object_key);
    await db.transaction(async (client) => {
      await client.query("UPDATE uploads SET status='deleted' WHERE id=$1", [req.params.id]);
      if (result.rows[0].kind === "product_image") {
        await client.query("DELETE FROM product_images WHERE url=$1", [`/api/uploads/${req.params.id}/content`]);
      }
    });
    await writeAudit(req.user.id, "upload.deleted", "upload", req.params.id, {
      kind: result.rows[0].kind
    });
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

router.post("/admin/orders/:id/shipment", authenticate, requireAdmin, async (req, res, next) => {
  try {
    const order = await orderForUser(req.params.id, req.user);
    if (!order) return res.status(404).json({ error: "Sipariş bulunamadı." });
    if (order.payment_method !== "Kapıda ödeme" && order.payment_status !== "paid") {
      return res.status(409).json({ error: "Ödeme doğrulanmadan gönderi oluşturulamaz." });
    }
    const existing = await db.query("SELECT * FROM shipments WHERE order_id=$1", [order.id]);
    if (existing.rowCount) return res.json({ shipment: existing.rows[0], duplicate: true });
    const created = await shippingProvider.createShipment(order);
    const result = await db.query(
      `INSERT INTO shipments
       (order_id,provider,provider_shipment_id,tracking_number,tracking_url,status,provider_payload)
       VALUES ($1,'yurtici',$2,$3,$4,$5,$6) RETURNING *`,
      [
        order.id, created.providerShipmentId, created.trackingNumber,
        created.trackingUrl, created.status, JSON.stringify(created.payload)
      ]
    );
    await db.query(
      "UPDATE orders SET status='kargo',tracking_number=$1 WHERE id=$2",
      [created.trackingNumber, order.id]
    );
    notifications.orderUpdate({
      user: { id: order.user_id, name: order.user_name, email: order.user_email, phone: order.user_phone },
      order,
      template: "shipment_created",
      trackingUrl: created.trackingUrl
    }).catch(console.error);
    await writeAudit(req.user.id, "shipment.created", "shipment", result.rows[0].id, {
      orderId: order.id,
      trackingNumber: created.trackingNumber
    });
    res.status(201).json({ shipment: result.rows[0] });
  } catch (error) {
    next(error);
  }
});

router.post("/admin/shipments/:id/refresh", authenticate, requireAdmin, async (req, res, next) => {
  try {
    const current = await db.query("SELECT * FROM shipments WHERE id=$1", [req.params.id]);
    if (!current.rowCount) return res.status(404).json({ error: "Gönderi bulunamadı." });
    const tracked = await shippingProvider.track(current.rows[0].tracking_number);
    await db.transaction(async (client) => {
      await client.query(
        "UPDATE shipments SET status=$1,last_event_at=NOW(),provider_payload=$2 WHERE id=$3",
        [tracked.status, JSON.stringify(tracked.payload || {}), req.params.id]
      );
      for (const event of tracked.events) {
        await client.query(
          `INSERT INTO shipment_events
           (shipment_id,event_key,status,description,location,occurred_at,raw_payload)
           VALUES ($1,$2,$3,$4,$5,$6,$7)
           ON CONFLICT (shipment_id,event_key) DO NOTHING`,
          [req.params.id, event.key, event.status, event.description, event.location, event.occurredAt, JSON.stringify(event.raw || {})]
        );
      }
    });
    res.json({ status: tracked.status, events: tracked.events });
  } catch (error) {
    next(error);
  }
});

router.get("/orders/:id/shipment", authenticate, async (req, res, next) => {
  try {
    const order = await orderForUser(req.params.id, req.user);
    if (!order) return res.status(404).json({ error: "Sipariş bulunamadı." });
    const shipment = await db.query("SELECT * FROM shipments WHERE order_id=$1", [order.id]);
    if (!shipment.rowCount) return res.status(404).json({ error: "Gönderi henüz oluşturulmadı." });
    const events = await db.query(
      "SELECT status,description,location,occurred_at FROM shipment_events WHERE shipment_id=$1 ORDER BY occurred_at DESC",
      [shipment.rows[0].id]
    );
    res.json({ shipment: shipment.rows[0], events: events.rows });
  } catch (error) {
    next(error);
  }
});

router.post("/consents", authenticate, async (req, res, next) => {
  try {
    const allowed = ["privacy", "cookies_analytics", "cookies_marketing", "distance_sales", "commercial_messages"];
    const type = text(req.body.type, 80);
    if (!allowed.includes(type)) return res.status(400).json({ error: "Geçersiz rıza türü." });
    const version = text(req.body.version, 40);
    if (!version) return res.status(400).json({ error: "Belge sürümü zorunludur." });
    const result = await db.query(
      `INSERT INTO legal_consents
       (user_id,order_id,consent_type,document_version,granted,evidence,ip_address,user_agent)
       VALUES ($1,$2,$3,$4,$5,$6,NULLIF($7,'')::inet,$8) RETURNING id,created_at`,
      [
        req.user.id, text(req.body.orderId, 80) || null, type, version,
        Boolean(req.body.granted), JSON.stringify({ source: text(req.body.source, 80) || "web" }),
        safeIp(req.ip) || "", req.get("user-agent") || null
      ]
    );
    res.status(201).json(result.rows[0]);
  } catch (error) {
    next(error);
  }
});

router.get("/admin/phases", authenticate, requireAdmin, async (_req, res, next) => {
  try {
    const result = await db.query("SELECT * FROM implementation_phases ORDER BY id");
    res.json({ phases: result.rows });
  } catch (error) {
    next(error);
  }
});

router.patch("/admin/phases/:id", authenticate, requireAdmin, async (req, res, next) => {
  try {
    const statuses = ["planned", "in_progress", "blocked", "ready", "verified"];
    if (!statuses.includes(req.body.status)) return res.status(400).json({ error: "Geçersiz faz durumu." });
    const result = await db.query(
      `UPDATE implementation_phases SET status=$1,last_report=$2,updated_by=$3
       WHERE id=$4 RETURNING *`,
      [
        req.body.status,
        JSON.stringify({
          note: text(req.body.report?.note, 1000),
          reviewedAt: new Date().toISOString()
        }),
        req.user.id,
        req.params.id
      ]
    );
    if (!result.rowCount) return res.status(404).json({ error: "Faz bulunamadı." });
    await writeAudit(req.user.id, "phase.reviewed", "implementation_phase", req.params.id, {
      status: req.body.status
    });
    res.json({ phase: result.rows[0] });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
