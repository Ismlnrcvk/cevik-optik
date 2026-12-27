const crypto = require("crypto");
const Iyzipay = require("iyzipay");

const mockEnabled = () =>
  process.env.PAYMENT_MOCK === "true" && process.env.NODE_ENV !== "production";

function client() {
  if (!process.env.IYZICO_API_KEY || !process.env.IYZICO_SECRET_KEY) {
    throw Object.assign(new Error("İyzico anahtarları tanımlı değil."), { status: 503 });
  }
  return new Iyzipay({
    apiKey: process.env.IYZICO_API_KEY,
    secretKey: process.env.IYZICO_SECRET_KEY,
    uri: process.env.IYZICO_BASE_URL || "https://sandbox-api.iyzipay.com"
  });
}

function call(target, method, request) {
  return new Promise((resolve, reject) => {
    target[method](request, (error, result) => {
      if (error) return reject(error);
      if (!result || result.status !== "success") {
        return reject(Object.assign(
          new Error(result?.errorMessage || "Ödeme sağlayıcısı isteği reddetti."),
          { status: 502, providerResult: result }
        ));
      }
      resolve(result);
    });
  });
}

function cleanPhone(value) {
  const digits = String(value || "").replace(/\D/g, "");
  return digits.startsWith("90") ? `+${digits}` : `+90${digits.replace(/^0/, "")}`;
}

async function initialize({ paymentId, order, user, items, callbackUrl }) {
  if (mockEnabled()) {
    return {
      token: `mock-${paymentId}`,
      paymentPageUrl: `${process.env.APP_BASE_URL}/odeme-sonuc.html?mock=success&paymentId=${paymentId}`,
      providerPayload: { mode: "mock" }
    };
  }

  const names = String(user.name || "Müşteri").trim().split(/\s+/);
  const request = {
    locale: Iyzipay.LOCALE.TR,
    conversationId: paymentId,
    price: Number(order.total).toFixed(2),
    paidPrice: Number(order.total).toFixed(2),
    currency: Iyzipay.CURRENCY.TRY,
    basketId: order.id,
    paymentGroup: Iyzipay.PAYMENT_GROUP.PRODUCT,
    callbackUrl,
    enabledInstallments: [1, 2, 3, 6],
    buyer: {
      id: user.id,
      name: names[0] || "Müşteri",
      surname: names.slice(1).join(" ") || "-",
      gsmNumber: cleanPhone(user.phone),
      email: user.email,
      identityNumber: user.identityNumber,
      registrationAddress: order.shipping_address,
      ip: order.request_ip || "127.0.0.1",
      city: order.shipping_city || "Bursa",
      country: "Türkiye"
    },
    shippingAddress: {
      contactName: order.shipping_full_name,
      city: order.shipping_city || "Bursa",
      country: "Türkiye",
      address: order.shipping_address
    },
    billingAddress: {
      contactName: order.shipping_full_name,
      city: order.shipping_city || "Bursa",
      country: "Türkiye",
      address: order.shipping_address
    },
    basketItems: [
      ...items.map((item) => ({
      id: item.sku,
      name: item.product_name,
      category1: "Gözlük",
      itemType: Iyzipay.BASKET_ITEM_TYPE.PHYSICAL,
      price: Number(item.line_total).toFixed(2)
      })),
      ...(Number(order.shipping_amount) > 0 ? [{
        id: `${order.id}-shipping`,
        name: "Kargo",
        category1: "Teslimat",
        itemType: Iyzipay.BASKET_ITEM_TYPE.VIRTUAL,
        price: Number(order.shipping_amount).toFixed(2)
      }] : [])
    ]
  };
  const result = await call(client().checkoutFormInitialize, "create", request);
  return {
    token: result.token,
    paymentPageUrl: result.paymentPageUrl,
    providerPayload: result
  };
}

async function retrieve(token) {
  if (String(token).startsWith("mock-") && mockEnabled()) {
    return {
      status: "success",
      paymentStatus: "SUCCESS",
      paymentId: `mock-provider-${token.slice(5)}`,
      token
    };
  }
  return call(client().checkoutForm, "retrieve", {
    locale: Iyzipay.LOCALE.TR,
    token
  });
}

async function refund(payment, ip) {
  if (mockEnabled()) return [{ status: "success", mode: "mock" }];
  const transactions = payment.provider_payload?.itemTransactions || [];
  if (!transactions.length) {
    throw Object.assign(new Error("İade edilecek İyzico işlem kalemi bulunamadı."), { status: 409 });
  }
  const results = [];
  for (const item of transactions) {
    results.push(await call(client().refund, "create", {
      locale: Iyzipay.LOCALE.TR,
      conversationId: `${payment.id}-refund`,
      paymentTransactionId: item.paymentTransactionId,
      price: String(item.paidPrice || item.price),
      currency: Iyzipay.CURRENCY.TRY,
      ip
    }));
  }
  return results;
}

function eventKey(payload) {
  return crypto.createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

function verifyWebhook(payload, signature) {
  if (!process.env.IYZICO_SECRET_KEY || !signature) return false;
  const parts = payload.token
    ? [
      process.env.IYZICO_SECRET_KEY,
      payload.iyziEventType,
      payload.iyziPaymentId,
      payload.token,
      payload.paymentConversationId,
      payload.status
    ]
    : [
      process.env.IYZICO_SECRET_KEY,
      payload.iyziEventType,
      payload.paymentId,
      payload.paymentConversationId,
      payload.status
    ];
  const expected = crypto.createHmac("sha256", process.env.IYZICO_SECRET_KEY)
    .update(parts.map((part) => String(part ?? "")).join(""))
    .digest("hex");
  const supplied = String(signature).toLowerCase();
  return supplied.length === expected.length &&
    crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(expected));
}

module.exports = { initialize, retrieve, refund, eventKey, verifyWebhook, mockEnabled };
