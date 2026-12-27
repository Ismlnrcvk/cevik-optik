const crypto = require("crypto");

const mockEnabled = () =>
  process.env.SHIPPING_MOCK === "true" && process.env.NODE_ENV !== "production";

async function request(path, body) {
  if (!process.env.YURTICI_API_URL || !process.env.YURTICI_USERNAME || !process.env.YURTICI_PASSWORD) {
    throw Object.assign(new Error("Yurtiçi Kargo API bilgileri tanımlı değil."), { status: 503 });
  }
  const response = await fetch(`${process.env.YURTICI_API_URL.replace(/\/$/, "")}${path}`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${Buffer.from(`${process.env.YURTICI_USERNAME}:${process.env.YURTICI_PASSWORD}`).toString("base64")}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(body)
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw Object.assign(new Error(payload.message || "Kargo sağlayıcısı isteği reddetti."), {
      status: 502,
      providerPayload: payload
    });
  }
  return payload;
}

async function createShipment(order) {
  if (mockEnabled()) {
    const trackingNumber = `YK${Date.now().toString().slice(-9)}${crypto.randomInt(10, 99)}`;
    return {
      providerShipmentId: `mock-${order.id}`,
      trackingNumber,
      trackingUrl: `https://www.yurticikargo.com/tr/online-servisler/gonderi-sorgula?code=${trackingNumber}`,
      status: "accepted",
      payload: { mode: "mock" }
    };
  }
  const payload = await request(process.env.YURTICI_CREATE_PATH || "/shipments", {
    customerCode: process.env.YURTICI_CUSTOMER_CODE,
    cargoKey: order.id,
    invoiceKey: order.id,
    receiver: {
      name: order.shipping_full_name,
      phone: order.shipping_phone,
      city: order.shipping_city,
      district: order.shipping_district,
      address: order.shipping_address
    },
    pieces: 1
  });
  return {
    providerShipmentId: payload.shipmentId || payload.cargoKey,
    trackingNumber: payload.trackingNumber || payload.cargoKey,
    trackingUrl: payload.trackingUrl || null,
    status: payload.status || "accepted",
    payload
  };
}

async function track(trackingNumber) {
  if (mockEnabled()) {
    return {
      status: "in_transit",
      events: [{
        key: `mock-${trackingNumber}-accepted`,
        status: "accepted",
        description: "Gönderi bilgisi kargo firmasına iletildi.",
        location: "Çevik Optik",
        occurredAt: new Date().toISOString()
      }]
    };
  }
  const payload = await request(process.env.YURTICI_TRACK_PATH || "/shipments/track", {
    customerCode: process.env.YURTICI_CUSTOMER_CODE,
    trackingNumber
  });
  return {
    status: payload.status || "unknown",
    events: (payload.events || []).map((event, index) => ({
      key: String(event.id || `${trackingNumber}-${event.date}-${index}`),
      status: event.status || "unknown",
      description: event.description || "",
      location: event.location || "",
      occurredAt: event.occurredAt || event.date || new Date().toISOString(),
      raw: event
    })),
    payload
  };
}

module.exports = { createShipment, track, mockEnabled };
