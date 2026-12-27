const express = require("express");
const bcrypt = require("bcryptjs");
const crypto = require("crypto");
const db = require("./db");
const { issueToken, authenticate, optionalAuth, requireAdmin } = require("./auth");
const notifications = require("./services/notifications");
const { getSalesEnabled, setSalesEnabled, assertCustomerSales, catalogOnly } = require("./settings");

const router = express.Router();

const text = (value, max = 500) => String(value ?? "")
  .replace(/\0/g, "").replace(/[<>]/g, "").trim().slice(0, max);
const email = (value) => text(value, 254).toLowerCase();
const number = (value, fallback = 0) => Number.isFinite(Number(value)) ? Number(value) : fallback;
const id = (prefix) => `${prefix}-${crypto.randomBytes(6).toString("hex")}`;
const slugify = (value) => text(value, 180).toLocaleLowerCase("tr-TR")
  .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .replace(/ı/g, "i").replace(/ş/g, "s").replace(/ğ/g, "g")
  .replace(/ü/g, "u").replace(/ö/g, "o").replace(/ç/g, "c")
  .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

async function writeAudit(actorUserId, action, entityType, entityId, afterData, client = db) {
  await client.query(
    `INSERT INTO audit_logs (actor_user_id,action,entity_type,entity_id,after_data)
     VALUES ($1,$2,$3,$4,$5)`,
    [actorUserId, action, entityType, String(entityId || ""), JSON.stringify(afterData || {})]
  );
}

function publicUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    phone: row.phone || "",
    role: row.role,
    createdAt: new Date(row.created_at).toISOString().slice(0, 10)
  };
}

// Yönetici listelerinde e-posta ve telefon maskelidir; açık hali tek tek ve
// denetim kaydı bırakılarak /admin/users/:id/contact üzerinden istenir.
const MASKED_USERS = `SELECT u.id, u.name, mask_email(u.email) AS email, mask_phone(u.phone) AS phone,
                             u.role, u.created_at FROM users u`;

function product(row) {
  return {
    id: row.id,
    sku: row.sku,
    name: row.name,
    brand: row.brand,
    category: row.category,
    campaign: row.campaign,
    gender: row.gender,
    shape: row.shape,
    material: row.material,
    size: row.size,
    bridgeLength: row.bridge_length_mm == null ? null : Number(row.bridge_length_mm),
    templeLength: row.temple_length_mm == null ? null : Number(row.temple_length_mm),
    lensWidth: row.lens_width_mm == null ? null : Number(row.lens_width_mm),
    description: row.description,
    price: Number(row.price),
    oldPrice: row.old_price == null ? null : Number(row.old_price),
    stock: Number(row.stock),
    rating: Number(row.rating),
    reviews: row.reviews,
    featured: row.featured,
    tags: row.tags || [],
    highlights: row.highlights || [],
    colors: row.colors || [],
    color: row.color,
    image: row.image,
    gallery: row.gallery || []
  };
}

async function getCart(userId, client = db) {
  const result = await client.query(
    `SELECT product_id AS id, name, brand, price, image, color, quantity AS qty
     FROM v_cart_details WHERE user_id = $1 ORDER BY created_at, variant_id`,
    [userId]
  );
  return result.rows.map((row) => ({
    id: row.id,
    name: row.name,
    brand: row.brand,
    price: Number(row.price),
    image: row.image,
    color: row.color,
    qty: row.qty
  }));
}

async function getAddresses(userId, client = db) {
  const result = await client.query(
    `SELECT id, title, full_name, phone, city, district, address_line, postal_code, is_default
     FROM v_address_details WHERE user_id = $1 ORDER BY is_default DESC, created_at`,
    [userId]
  );
  return result.rows.map((row) => ({
    id: row.id,
    title: row.title,
    fullName: row.full_name,
    phone: row.phone,
    city: row.city,
    district: row.district,
    line: row.address_line,
    postalCode: row.postal_code || "",
    isDefault: row.is_default
  }));
}

async function getOrders(user, client = db) {
  const params = [];
  const where = user.role === "admin" ? "" : "WHERE o.user_id = $1";
  if (user.role !== "admin") params.push(user.id);
  const orders = await client.query(
    `SELECT * FROM v_order_summary o ${where} ORDER BY o.created_at DESC`,
    params
  );
  if (!orders.rowCount) return [];
  const orderIds = orders.rows.map((row) => row.id);
  const items = await client.query(
    `SELECT * FROM order_items WHERE order_id = ANY($1::text[]) ORDER BY id`,
    [orderIds]
  );
  return orders.rows.map((row) => ({
    id: row.id,
    userId: row.user_id,
    items: items.rows.filter((item) => item.order_id === row.id).map((item) => ({
      id: item.product_id,
      name: item.product_name,
      brand: item.brand_name,
      qty: item.quantity,
      price: Number(item.unit_price),
      color: item.color,
      image: item.image_url
    })),
    subtotal: Number(row.subtotal),
    shipping: Number(row.shipping_amount),
    total: Number(row.total),
    status: row.status,
    payment: row.payment_method,
    paymentStatus: row.payment_status,
    paymentId: row.payment_id,
    prescriptionUploadId: row.prescription_upload_id,
    trackingNumber: row.tracking_number,
    address: row.shipping_address,
    createdAt: row.created_at
  }));
}

router.get("/health", async (_req, res, next) => {
  try {
    const result = await db.query("SELECT NOW() AS time");
    res.json({ ok: true, database: "connected", time: result.rows[0].time });
  } catch (error) {
    next(error);
  }
});

router.get("/bootstrap", optionalAuth, async (req, res, next) => {
  try {
    const [products, categories, brands, campaigns] = await Promise.all([
      db.query("SELECT * FROM product_catalog ORDER BY featured DESC, name"),
      db.query("SELECT id, name, icon, description AS blurb FROM categories WHERE is_active = TRUE ORDER BY sort_order, name"),
      db.query("SELECT name FROM brands WHERE is_active = TRUE ORDER BY name"),
      db.query(`SELECT id, badge, title, subtitle, cta, href, tone,
                       discount_percent AS discount
                FROM campaigns
                WHERE is_active = TRUE AND (starts_at IS NULL OR starts_at <= NOW())
                  AND (ends_at IS NULL OR ends_at >= NOW())
                ORDER BY created_at`)
    ]);
    const payload = {
      products: products.rows.map(product),
      categories: categories.rows,
      brands: brands.rows.map((row) => row.name),
      campaigns: campaigns.rows.map((row) => ({ ...row, discount: Number(row.discount) })),
      settings: { salesEnabled: await getSalesEnabled(), catalogOnly: catalogOnly() }
    };
    if (req.user) {
      const [cart, addresses, orders, favorites] = await Promise.all([
        getCart(req.user.id),
        getAddresses(req.user.id),
        getOrders(req.user),
        db.query("SELECT product_id FROM favorites WHERE user_id = $1 ORDER BY created_at", [req.user.id])
      ]);
      Object.assign(payload, {
        user: publicUser(req.user),
        cart,
        addresses,
        orders,
        wishlist: favorites.rows.map((row) => row.product_id)
      });
      if (req.user.role === "admin") {
        const users = await db.query(`${MASKED_USERS} ORDER BY u.created_at DESC`);
        payload.users = users.rows.map(publicUser);
      }
    }
    res.json(payload);
  } catch (error) {
    next(error);
  }
});

router.get("/products/search", async (req, res, next) => {
  try {
    const result = await db.query("SELECT product_id FROM search_products($1, 6)", [text(req.query.q, 80)]);
    res.json({ productIds: result.rows.map((row) => row.product_id) });
  } catch (error) {
    next(error);
  }
});

router.post("/auth/register", async (req, res, next) => {
  try {
    const name = text(req.body.name, 140);
    const userEmail = email(req.body.email);
    const password = String(req.body.password || "");
    if (name.length < 2 || !userEmail.includes("@") || password.length < 6) {
      return res.status(400).json({ error: "Ad, geçerli e-posta ve en az 6 karakter şifre gereklidir." });
    }
    if (req.body.termsAccepted !== true || req.body.privacyAccepted !== true) {
      return res.status(400).json({ error: "Üyelik koşulları ve KVKK aydınlatması onaylanmalıdır." });
    }
    const userId = id("u");
    const passwordHash = await bcrypt.hash(password, 12);
    const result = await db.query(
      `INSERT INTO users (id, name, email, password_hash, phone)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, name, email, phone, role, created_at`,
      [userId, name, userEmail, passwordHash, text(req.body.phone, 30) || null]
    );
    await db.query("INSERT INTO carts (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING", [userId]);
    await db.query(
      `INSERT INTO legal_consents
       (user_id,consent_type,document_version,granted,evidence,ip_address,user_agent)
       VALUES
       ($1,'privacy',$2,TRUE,'{"source":"register"}',NULLIF($4,'')::inet,$5),
       ($1,'membership_terms',$3,TRUE,'{"source":"register"}',NULLIF($4,'')::inet,$5)`,
      [
        userId,
        process.env.KVKK_VERSION || "draft",
        process.env.TERMS_VERSION || "draft",
        String(req.ip || "").replace("::ffff:", "").replace("::1", "127.0.0.1"),
        req.get("user-agent") || null
      ]
    );
    const token = await issueToken(result.rows[0], req, res);
    res.status(201).json({
      ...(process.env.NODE_ENV === "production" ? {} : { token }),
      user: publicUser(result.rows[0])
    });
  } catch (error) {
    if (error.code === "23505") return res.status(409).json({ error: "Bu e-posta ile kayıtlı bir hesap var." });
    next(error);
  }
});

router.post("/auth/login", async (req, res, next) => {
  try {
    const result = await db.query(
      `SELECT id, name, email, phone, role, password_hash, created_at
       FROM users WHERE email = $1 AND is_active = TRUE`,
      [email(req.body.email)]
    );
    const user = result.rows[0];
    if (!user || !(await bcrypt.compare(String(req.body.password || ""), user.password_hash))) {
      return res.status(401).json({ error: "E-posta veya şifre hatalı." });
    }
    await db.query("UPDATE users SET last_login_at = NOW() WHERE id = $1", [user.id]);
    await db.query("INSERT INTO carts (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING", [user.id]);
    const token = await issueToken(user, req, res);
    res.json({
      ...(process.env.NODE_ENV === "production" ? {} : { token }),
      user: publicUser(user)
    });
  } catch (error) {
    next(error);
  }
});

router.post("/auth/logout", authenticate, async (req, res, next) => {
  try {
    await db.query("UPDATE auth_sessions SET revoked_at = NOW() WHERE token_jti = $1", [req.tokenPayload.jti]);
    res.clearCookie("cevik_session", { path: "/api" });
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

router.patch("/me", authenticate, async (req, res, next) => {
  try {
    const updates = [text(req.body.name, 140), email(req.body.email), text(req.body.phone, 30), req.user.id];
    if (!updates[0] || !updates[1].includes("@")) return res.status(400).json({ error: "Ad ve e-posta gereklidir." });
    const result = await db.query(
      `UPDATE users SET name = $1, email = $2, phone = NULLIF($3, '')
       WHERE id = $4 RETURNING id, name, email, phone, role, created_at`,
      updates
    );
    if (req.body.password) {
      if (String(req.body.password).length < 6) return res.status(400).json({ error: "Şifre en az 6 karakter olmalıdır." });
      await db.query("UPDATE users SET password_hash = $1 WHERE id = $2", [
        await bcrypt.hash(String(req.body.password), 12), req.user.id
      ]);
    }
    res.json(publicUser(result.rows[0]));
  } catch (error) {
    if (error.code === "23505") return res.status(409).json({ error: "Bu e-posta kullanılıyor." });
    next(error);
  }
});

router.put("/cart", authenticate, async (req, res, next) => {
  try {
    if (!(await assertCustomerSales(req, res))) return;
    const items = Array.isArray(req.body.items) ? req.body.items : [];
    await db.transaction(async (client) => {
      const cart = await client.query(
        `INSERT INTO carts (user_id) VALUES ($1)
         ON CONFLICT (user_id) DO UPDATE SET updated_at = NOW()
         RETURNING id`,
        [req.user.id]
      );
      await client.query("DELETE FROM cart_items WHERE cart_id = $1", [cart.rows[0].id]);
      for (const item of items) {
        const variant = await client.query(
          `SELECT v.id, v.stock_quantity FROM product_variants v
           JOIN frame_colors c ON c.id = v.frame_color_id
           WHERE v.product_id = $1 AND c.name = $2 AND v.is_active = TRUE`,
          [text(item.id, 80), text(item.color, 80)]
        );
        if (!variant.rowCount) throw Object.assign(new Error("Ürün varyantı bulunamadı."), { status: 400 });
        const qty = Math.max(1, Math.floor(number(item.qty, 1)));
        if (qty > variant.rows[0].stock_quantity) throw Object.assign(new Error("Yeterli stok yok."), { status: 409 });
        await client.query(
          "INSERT INTO cart_items (cart_id, variant_id, quantity) VALUES ($1, $2, $3)",
          [cart.rows[0].id, variant.rows[0].id, qty]
        );
      }
    });
    res.json({ items: await getCart(req.user.id) });
  } catch (error) {
    next(error);
  }
});

router.put("/wishlist", authenticate, async (req, res, next) => {
  try {
    const productIds = [...new Set((Array.isArray(req.body.productIds) ? req.body.productIds : []).map((x) => text(x, 80)))];
    await db.transaction(async (client) => {
      await client.query("DELETE FROM favorites WHERE user_id = $1", [req.user.id]);
      for (const productId of productIds) {
        await client.query(
          "INSERT INTO favorites (user_id, product_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
          [req.user.id, productId]
        );
      }
    });
    res.json({ productIds });
  } catch (error) {
    next(error);
  }
});

router.put("/addresses", authenticate, async (req, res, next) => {
  try {
    const addresses = Array.isArray(req.body.addresses) ? req.body.addresses : [];
    await db.transaction(async (client) => {
      await client.query("DELETE FROM addresses WHERE user_id = $1", [req.user.id]);
      for (const address of addresses) {
        await client.query(
          `INSERT INTO addresses
           (id, user_id, title, full_name, phone, district_id, address_line, postal_code, is_default)
           VALUES ($1,$2,$3,$4,$5,resolve_district($6,$7),$8,NULLIF($9,''),$10)`,
          [
            text(address.id, 80) || id("a"), req.user.id, text(address.title, 60),
            text(address.fullName, 140), text(address.phone, 30), text(address.city, 80),
            text(address.district, 100), text(address.line, 1000),
            text(address.postalCode, 20), Boolean(address.isDefault)
          ]
        );
      }
    });
    res.json({ addresses: await getAddresses(req.user.id) });
  } catch (error) {
    next(error);
  }
});

router.post("/orders", authenticate, async (req, res, next) => {
  try {
    if (!(await assertCustomerSales(req, res))) return;
    if (req.body.distanceSalesAccepted !== true) {
      return res.status(400).json({ error: "Ön bilgilendirme ve mesafeli satış sözleşmesi onaylanmalıdır." });
    }
    const addressId = text(req.body.addressId, 80);
    const prescriptionUploadId = text(req.body.prescriptionUploadId, 80) || null;
    const order = await db.transaction(async (client) => {
      // Adres/reçete/stok kontrolü, sipariş ve stok hareketi: place_order procedure'ü
      const placed = await client.query(
        "CALL place_order($1,$2,$3,$4::uuid,NULL,NULL)",
        [req.user.id, addressId, text(req.body.payment, 80) || "Kart ile öde", prescriptionUploadId]
      );
      const { p_order_id: orderId, p_total: total } = placed.rows[0];
      await client.query(
        `INSERT INTO legal_consents
         (user_id,order_id,consent_type,document_version,granted,evidence,ip_address,user_agent)
         VALUES ($1,$2,'distance_sales',$3,TRUE,$4,NULLIF($5,'')::inet,$6)`,
        [
          req.user.id, orderId, process.env.DISTANCE_SALES_VERSION || "draft",
          JSON.stringify({ explicitCheckbox: true, total: Number(total) }),
          String(req.ip || "").replace("::ffff:", "").replace("::1", "127.0.0.1"),
          req.get("user-agent") || null
        ]
      );
      return orderId;
    });
    const orders = await getOrders(req.user);
    const createdOrder = orders.find((item) => item.id === order);
    notifications.orderUpdate({ user: req.user, order: createdOrder, template: "order_created" }).catch(console.error);
    res.status(201).json({ order: createdOrder });
  } catch (error) {
    next(error);
  }
});

router.get("/admin/settings", authenticate, requireAdmin, async (_req, res, next) => {
  try {
    res.json({ salesEnabled: await getSalesEnabled(), catalogOnly: catalogOnly() });
  } catch (error) {
    next(error);
  }
});

router.patch("/admin/settings", authenticate, requireAdmin, async (req, res, next) => {
  try {
    if (typeof req.body.salesEnabled !== "boolean") {
      return res.status(400).json({ error: "salesEnabled true veya false olmalıdır." });
    }
    const salesEnabled = await setSalesEnabled(req.body.salesEnabled, req.user.id);
    await writeAudit(req.user.id, "settings.sales_updated", "site_settings", "sales_enabled", { salesEnabled });
    res.json({ salesEnabled });
  } catch (error) {
    next(error);
  }
});

router.get("/admin/brands", authenticate, requireAdmin, async (_req, res, next) => {
  try {
    const result = await db.query(
      `SELECT b.id, b.name, b.slug, b.is_active, COUNT(p.id)::int AS product_count
       FROM brands b
       LEFT JOIN products p ON p.brand_id = b.id
       GROUP BY b.id
       ORDER BY b.name`
    );
    res.json({ brands: result.rows });
  } catch (error) {
    next(error);
  }
});

router.post("/admin/brands", authenticate, requireAdmin, async (req, res, next) => {
  try {
    const name = text(req.body.name, 120);
    if (name.length < 2) return res.status(400).json({ error: "Marka adı en az 2 karakter olmalı." });
    const result = await db.query(
      `INSERT INTO brands (name, slug) VALUES ($1, $2)
       ON CONFLICT (name) DO UPDATE SET is_active = TRUE, updated_at = NOW()
       RETURNING id, name, slug, is_active`,
      [name, slugify(name)]
    );
    await writeAudit(req.user.id, "brand.upserted", "brand", result.rows[0].id, { name });
    res.status(201).json({ brand: result.rows[0] });
  } catch (error) {
    if (error.code === "23505") return res.status(409).json({ error: "Bu marka adı veya kısa adı zaten var." });
    next(error);
  }
});

router.patch("/admin/brands/:id", authenticate, requireAdmin, async (req, res, next) => {
  try {
    const name = text(req.body.name, 120);
    if (name.length < 2) return res.status(400).json({ error: "Marka adı en az 2 karakter olmalı." });
    const result = await db.query(
      `UPDATE brands SET name = $1, slug = $2, updated_at = NOW()
       WHERE id = $3 RETURNING id, name, slug, is_active`,
      [name, slugify(name), Number(req.params.id)]
    );
    if (!result.rowCount) return res.status(404).json({ error: "Marka bulunamadı." });
    await writeAudit(req.user.id, "brand.renamed", "brand", result.rows[0].id, { name });
    res.json({ brand: result.rows[0] });
  } catch (error) {
    if (error.code === "23505") return res.status(409).json({ error: "Bu marka adı zaten kayıtlı." });
    next(error);
  }
});

router.get("/admin/users", authenticate, requireAdmin, async (_req, res, next) => {
  try {
    const result = await db.query(`${MASKED_USERS} ORDER BY u.created_at DESC`);
    res.json({ users: result.rows.map(publicUser) });
  } catch (error) {
    next(error);
  }
});

router.patch("/admin/users/:id", authenticate, requireAdmin, async (req, res, next) => {
  try {
    const role = ["admin", "customer"].includes(req.body.role) ? req.body.role : "customer";
    const result = await db.query(
      `UPDATE users SET role = $1 WHERE id = $2
       RETURNING id, name, mask_email(email) AS email, mask_phone(phone) AS phone, role, created_at`,
      [role, req.params.id]
    );
    if (!result.rowCount) return res.status(404).json({ error: "Kullanıcı bulunamadı." });
    await writeAudit(req.user.id, "user.role_updated", "user", req.params.id, { role });
    res.json({ user: publicUser(result.rows[0]) });
  } catch (error) {
    next(error);
  }
});

router.post("/admin/users/:id/contact", authenticate, requireAdmin, async (req, res, next) => {
  try {
    const contact = await db.transaction(async (client) => {
      const result = await client.query("SELECT email, phone FROM users WHERE id = $1", [req.params.id]);
      if (result.rowCount) await writeAudit(req.user.id, "user.contact_revealed", "user", req.params.id, {}, client);
      return result.rows[0];
    });
    if (!contact) return res.status(404).json({ error: "Kullanıcı bulunamadı." });
    res.json({ email: contact.email, phone: contact.phone || "" });
  } catch (error) {
    next(error);
  }
});

// Raporlar yalnızca toplulaştırılmış satış verisini görebilen cevik_rapor rolüyle,
// müşteri listesi yalnızca maskeli view'ları görebilen cevik_destek rolüyle okunur.
router.get("/admin/reports", authenticate, requireAdmin, async (_req, res, next) => {
  try {
    const sales = await db.transaction(async (client) => ({
      summary: (await client.query(
        `SELECT COALESCE(SUM(orders),0)::int AS orders, COALESCE(SUM(units),0)::int AS units,
                COALESCE(SUM(revenue),0) AS revenue,
                COALESCE(ROUND(SUM(revenue)/NULLIF(SUM(orders),0),2),0) AS average_order
         FROM mv_daily_sales`
      )).rows[0],
      monthly: (await client.query(
        `SELECT TO_CHAR(month,'YYYY-MM') AS month, orders, units, revenue, change_percent
         FROM v_monthly_sales ORDER BY month DESC LIMIT 12`
      )).rows.reverse(),
      topProducts: (await client.query(
        "SELECT * FROM top_selling_products(CURRENT_DATE - 365, CURRENT_DATE, 10)"
      )).rows,
      brands: (await client.query("SELECT * FROM v_brand_sales ORDER BY revenue DESC, brand")).rows,
      categories: (await client.query("SELECT * FROM v_category_sales ORDER BY revenue DESC, category")).rows,
      lowStock: (await client.query("SELECT * FROM v_low_stock ORDER BY available, product_name LIMIT 50")).rows
    }), { role: "cevik_rapor" });
    const customers = await db.transaction(async (client) => (await client.query(
      `SELECT name_masked, email_masked, phone_masked, order_count, total_spent
       FROM v_customers_masked WHERE role = 'customer' AND order_count > 0
       ORDER BY total_spent DESC, created_at LIMIT 20`
    )).rows, { role: "cevik_destek" });
    res.json({ ...sales, customers });
  } catch (error) {
    next(error);
  }
});

router.post("/admin/reports/refresh", authenticate, requireAdmin, async (_req, res, next) => {
  try {
    await db.query("CALL refresh_sales_summary()");
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

router.put("/admin/products/:id", authenticate, requireAdmin, async (req, res, next) => {
  try {
    const body = req.body;
    const productId = text(req.params.id, 80);
    await db.transaction(async (client) => {
      const brand = await client.query(
        `INSERT INTO brands (name, slug) VALUES ($1, $2)
         ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name RETURNING id`,
        [text(body.brand, 120), slugify(body.brand)]
      );
      const shapeName = text(body.shape, 80) || "kare";
      const shape = await client.query(
        `INSERT INTO frame_shapes (name, slug) VALUES ($1, $2)
         ON CONFLICT (name) DO UPDATE SET slug = EXCLUDED.slug RETURNING id`,
        [shapeName, slugify(shapeName)]
      );
      // Ölçü metni ("52-18-145") veritabanındaki trigger ile kolonlara ayrılır;
      // metin yoksa ayrı gönderilen değerler kullanılır.
      const size = text(body.size, 40);
      const dimension = (value) => size ? null : number(value) || null;
      const list = (value) => (Array.isArray(value) ? value : []).map((item) => text(item, 240));
      await client.query(
        `INSERT INTO products
         (id,sku,name,slug,brand_id,category_id,campaign_id,frame_shape_id,gender,
          material,frame_size,bridge_length_mm,temple_length_mm,lens_width_mm,
          description,price,old_price,rating,review_count,featured)
         VALUES ($1,$2,$3,$4,$5,$6,NULLIF($7,''),$8,$9,$10,$11,$12,$13,$14,
                 $15,$16,NULLIF($17::numeric,0),$18,$19,$20)
         ON CONFLICT (id) DO UPDATE SET
          sku=EXCLUDED.sku,name=EXCLUDED.name,slug=EXCLUDED.slug,brand_id=EXCLUDED.brand_id,
          category_id=EXCLUDED.category_id,campaign_id=EXCLUDED.campaign_id,
          frame_shape_id=EXCLUDED.frame_shape_id,gender=EXCLUDED.gender,
          material=EXCLUDED.material,frame_size=EXCLUDED.frame_size,
          bridge_length_mm=EXCLUDED.bridge_length_mm,temple_length_mm=EXCLUDED.temple_length_mm,
          lens_width_mm=EXCLUDED.lens_width_mm,
          description=EXCLUDED.description,price=EXCLUDED.price,old_price=EXCLUDED.old_price,
          rating=EXCLUDED.rating,review_count=EXCLUDED.review_count,featured=EXCLUDED.featured,
          is_active=TRUE`,
        [
          productId, text(body.sku, 80) || productId.toUpperCase(), text(body.name, 180),
          slugify(`${body.name}-${productId}`), brand.rows[0].id, text(body.category, 80),
          text(body.campaign, 80), shape.rows[0].id,
          ["kadin", "erkek", "cocuk"].includes(body.gender) ? body.gender : "unisex",
          text(body.material, 100), size,
          dimension(body.bridgeLength), dimension(body.templeLength), dimension(body.lensWidth),
          text(body.description, 4000), number(body.price), number(body.oldPrice),
          number(body.rating, 5), Math.max(0, Math.floor(number(body.reviews))), Boolean(body.featured)
        ]
      );
      await client.query("CALL set_product_attributes($1,$2::text[],$3::text[])",
        [productId, list(body.tags), list(body.highlights)]);
      await client.query("DELETE FROM product_lens_features WHERE product_id = $1", [productId]);
      const lensFeatureSource = Array.isArray(body.lensFeatures)
        ? body.lensFeatures
        : Array.isArray(body.highlights) ? body.highlights : [];
      const lensFeatureNames = [...new Set(
        lensFeatureSource
          .map((value) => text(value, 120))
          .filter((value) => /uv|polarize|mavi|anti-refle|degrade/i.test(value))
      )];
      for (const featureName of lensFeatureNames) {
        const feature = await client.query(
          `INSERT INTO lens_features (name) VALUES ($1)
           ON CONFLICT (name) DO UPDATE SET name=EXCLUDED.name RETURNING id`,
          [featureName]
        );
        await client.query(
          "INSERT INTO product_lens_features (product_id,lens_feature_id) VALUES ($1,$2)",
          [productId, feature.rows[0].id]
        );
      }
      const colors = Array.isArray(body.colors) && body.colors.length ? body.colors : [body.color || "Standart"];
      const lensColor = await client.query(
        `INSERT INTO lens_colors (name) VALUES ($1)
         ON CONFLICT (name) DO UPDATE SET name=EXCLUDED.name RETURNING id`,
        [text(body.lensColor, 80) || (body.category === "gunes" ? "Füme" : "Şeffaf")]
      );
      await client.query("UPDATE product_variants SET is_default=FALSE WHERE product_id=$1", [productId]);
      let remainingStock = Math.max(0, Math.floor(number(body.stock)));
      for (let index = 0; index < colors.length; index++) {
        const stock = Math.ceil(remainingStock / (colors.length - index));
        remainingStock -= stock;
        const frameColor = await client.query(
          `INSERT INTO frame_colors (name) VALUES ($1)
           ON CONFLICT (name) DO UPDATE SET name=EXCLUDED.name RETURNING id`,
          [text(colors[index], 80)]
        );
        await client.query(
          `INSERT INTO product_variants
           (product_id,frame_color_id,lens_color_id,stock_quantity,is_default)
           VALUES ($1,$2,$3,$4,$5)
           ON CONFLICT (product_id,frame_color_id) DO UPDATE SET stock_quantity=EXCLUDED.stock_quantity,
             lens_color_id=EXCLUDED.lens_color_id,
             is_default=EXCLUDED.is_default,is_active=TRUE`,
          [productId, frameColor.rows[0].id, lensColor.rows[0].id, stock, index === 0]
        );
      }
      const images = [...new Set([body.image, ...(body.gallery || [])].filter(Boolean))];
      await client.query("DELETE FROM product_images WHERE product_id = $1", [productId]);
      for (let index = 0; index < images.length; index++) {
        await client.query(
          "INSERT INTO product_images (product_id,url,alt_text,sort_order,is_primary) VALUES ($1,$2,$3,$4,$5)",
          [productId, text(images[index], 2000), text(body.name, 180), index, index === 0]
        );
      }
    });
    const result = await db.query("SELECT * FROM product_catalog WHERE id = $1", [productId]);
    await writeAudit(req.user.id, "product.upserted", "product", productId, {
      name: text(body.name, 180),
      sku: text(body.sku, 80),
      stock: number(body.stock)
    });
    res.json({ product: product(result.rows[0]) });
  } catch (error) {
    next(error);
  }
});

router.delete("/admin/products/:id", authenticate, requireAdmin, async (req, res, next) => {
  try {
    await db.query("UPDATE products SET is_active = FALSE WHERE id = $1", [req.params.id]);
    await writeAudit(req.user.id, "product.disabled", "product", req.params.id, {});
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

router.put("/admin/campaigns/:id", authenticate, requireAdmin, async (req, res, next) => {
  try {
    const result = await db.query(
      `UPDATE campaigns SET badge=$1,title=$2,subtitle=$3,cta=$4,href=$5,tone=$6
       WHERE id=$7 RETURNING id,badge,title,subtitle,cta,href,tone,discount_percent AS discount`,
      [
        text(req.body.badge, 80), text(req.body.title, 180), text(req.body.subtitle, 2000),
        text(req.body.cta, 100), text(req.body.href, 1000), text(req.body.tone, 30) || "sage",
        req.params.id
      ]
    );
    if (!result.rowCount) return res.status(404).json({ error: "Kampanya bulunamadı." });
    await writeAudit(req.user.id, "campaign.updated", "campaign", req.params.id, {
      title: text(req.body.title, 180)
    });
    res.json({ campaign: { ...result.rows[0], discount: Number(result.rows[0].discount) } });
  } catch (error) {
    next(error);
  }
});

router.patch("/admin/orders/:id", authenticate, requireAdmin, async (req, res, next) => {
  try {
    const allowed = ["hazirlaniyor", "kargo", "teslim", "iptal"];
    if (!allowed.includes(req.body.status)) return res.status(400).json({ error: "Geçersiz sipariş durumu." });
    const result = await db.transaction(async (client) => {
      if (req.body.status === "iptal") {
        await client.query("CALL cancel_order($1,$2)", [req.params.id, req.user.id]);
      }
      return (await client.query(
        "UPDATE orders SET status=$1 WHERE id=$2 RETURNING id,status",
        [req.body.status, req.params.id]
      )).rows[0];
    });
    if (!result) return res.status(404).json({ error: "Sipariş bulunamadı." });
    await writeAudit(req.user.id, "order.status_updated", "order", req.params.id, {
      status: req.body.status
    });
    res.json(result);
  } catch (error) {
    next(error);
  }
});

router.post("/contact", async (req, res, next) => {
  try {
    const values = [text(req.body.name, 140), email(req.body.email), text(req.body.topic, 100), text(req.body.message, 5000)];
    if (!values[0] || !values[1].includes("@") || !values[3]) return res.status(400).json({ error: "Zorunlu alanları doldurun." });
    const result = await db.query(
      "INSERT INTO contact_messages (name,email,topic,message) VALUES ($1,$2,$3,$4) RETURNING id",
      values
    );
    const inbox = process.env.CONTACT_INBOX || "macevik@hotmail.com";
    const safe = (value) => String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    notifications.sendEmail({
      to: inbox,
      subject: `Çevik Optik iletişim: ${values[2] || "Mesaj"}`,
      template: "contact_message",
      html: `<p><b>${safe(values[0])}</b> (${safe(values[1])})</p><p>${safe(values[2])}</p><p>${safe(values[3]).replace(/\n/g, "<br>")}</p>`
    }).catch((error) => console.warn("İletişim e-postası gönderilemedi:", error.message));
    res.status(201).json({ id: result.rows[0].id });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
