const db = require("../db");

const mockEnabled = () =>
  process.env.NOTIFICATION_MOCK === "true" && process.env.NODE_ENV !== "production";

const escapeHtml = (value) => String(value ?? "")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;").replace(/'/g, "&#039;");

const mask = (value) => {
  const text = String(value || "");
  if (text.includes("@")) {
    const [name, domain] = text.split("@");
    return `${name.slice(0, 2)}***@${domain}`;
  }
  return `${text.slice(0, 4)}***${text.slice(-2)}`;
};

async function log({ userId, orderId, channel, provider, template, recipient, status, messageId, error }) {
  await db.query(
    `INSERT INTO notification_logs
     (user_id,order_id,channel,provider,template_key,recipient_masked,status,provider_message_id,error_message,sent_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7::varchar,$8,$9,CASE WHEN $7::varchar='sent' THEN NOW() END)`,
    [userId, orderId, channel, provider, template, mask(recipient), status, messageId || null, error || null]
  );
}

async function sendEmail({ userId, orderId, to, subject, html, template }) {
  const provider = "resend";
  try {
    if (mockEnabled()) {
      await log({ userId, orderId, channel: "email", provider, template, recipient: to, status: "mocked" });
      return { mocked: true };
    }
    if (!process.env.RESEND_API_KEY) throw new Error("RESEND_API_KEY tanımlı değil.");
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ from: process.env.EMAIL_FROM, to: [to], subject, html })
    });
    const body = await response.json();
    if (!response.ok) throw new Error(body.message || "Resend e-posta isteği başarısız.");
    await log({ userId, orderId, channel: "email", provider, template, recipient: to, status: "sent", messageId: body.id });
    return body;
  } catch (error) {
    await log({ userId, orderId, channel: "email", provider, template, recipient: to, status: "failed", error: error.message });
    throw error;
  }
}

async function sendSms({ userId, orderId, to, message, template }) {
  const provider = "netgsm";
  try {
    if (mockEnabled()) {
      await log({ userId, orderId, channel: "sms", provider, template, recipient: to, status: "mocked" });
      return { mocked: true };
    }
    if (!process.env.NETGSM_USERCODE || !process.env.NETGSM_PASSWORD) {
      throw new Error("Netgsm bilgileri tanımlı değil.");
    }
    const response = await fetch(process.env.NETGSM_API_URL || "https://restapi.netgsm.com.tr/sms/rest/v2/send", {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`${process.env.NETGSM_USERCODE}:${process.env.NETGSM_PASSWORD}`).toString("base64")}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        msgheader: process.env.NETGSM_HEADER,
        messages: [{ msg: message, no: String(to).replace(/\D/g, "") }],
        encoding: "TR",
        iysfilter: "11"
      })
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok || body.code && body.code !== "00") {
      throw new Error(body.description || "Netgsm SMS isteği başarısız.");
    }
    await log({ userId, orderId, channel: "sms", provider, template, recipient: to, status: "sent", messageId: body.jobid });
    return body;
  } catch (error) {
    await log({ userId, orderId, channel: "sms", provider, template, recipient: to, status: "failed", error: error.message });
    throw error;
  }
}

async function orderUpdate({ user, order, template = "order_created", trackingUrl }) {
  const title = template === "payment_paid"
    ? "Ödemeniz alındı"
    : template === "shipment_created" ? "Siparişiniz kargoya verildi" : "Siparişiniz alındı";
  const details = trackingUrl ? `<p><a href="${escapeHtml(trackingUrl)}">Kargonuzu takip edin</a></p>` : "";
  const emailPromise = sendEmail({
    userId: user.id,
    orderId: order.id,
    to: user.email,
    subject: `${title} · ${order.id}`,
    template,
    html: `<h1>${escapeHtml(title)}</h1><p>${escapeHtml(order.id)} numaralı siparişiniz için güncelleme var.</p>${details}`
  });
  const smsPromise = user.phone ? sendSms({
    userId: user.id,
    orderId: order.id,
    to: user.phone,
    template,
    message: `${title}. Sipariş: ${order.id}${trackingUrl ? ` Takip: ${trackingUrl}` : ""}`
  }) : Promise.resolve({ skipped: true });
  return Promise.allSettled([emailPromise, smsPromise]);
}

module.exports = { sendEmail, sendSms, orderUpdate, mockEnabled };
