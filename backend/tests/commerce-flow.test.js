const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");

const base = process.env.TEST_BASE_URL || "http://127.0.0.1:5500/api";
const json = (token) => ({
  "Content-Type": "application/json",
  ...(token ? { Authorization: `Bearer ${token}` } : {})
});

test("rıza, sipariş, İyzico mock idempotency ve kargo akışı", async (t) => {
  if (process.env.PAYMENT_MOCK === "false" || process.env.SHIPPING_MOCK === "false") {
    return t.skip("Bu test güvenli biçimde yalnızca mock sağlayıcılarla çalışır.");
  }
  const adminLogin = await fetch(`${base}/auth/login`, {
    method: "POST",
    headers: json(),
    body: JSON.stringify({ email: "admin@cevikoptik.com", password: "admin123" })
  });
  const adminAuth = await adminLogin.json();
  const openSales = await fetch(`${base}/admin/settings`, {
    method: "PATCH",
    headers: json(adminAuth.token),
    body: JSON.stringify({ salesEnabled: true })
  });
  assert.equal(openSales.status, 200);
  const suffix = Date.now().toString(36);
  const register = await fetch(`${base}/auth/register`, {
    method: "POST",
    headers: json(),
    body: JSON.stringify({
      name: "Akış Testi",
      email: `flow-${suffix}@example.test`,
      phone: "05320000000",
      password: "test1234",
      privacyAccepted: true,
      termsAccepted: true
    })
  });
  assert.equal(register.status, 201);
  const customer = await register.json();

  const prescriptionBytes = Buffer.from(
    "89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de",
    "hex"
  );
  const presign = await fetch(`${base}/uploads/presign`, {
    method: "POST",
    headers: json(customer.token),
    body: JSON.stringify({
      kind: "prescription",
      healthDataConsent: true,
      fileName: "test-recete.png",
      contentType: "image/png",
      byteSize: prescriptionBytes.length
    })
  });
  assert.equal(presign.status, 201);
  const preparedUpload = await presign.json();
  const put = await fetch(preparedUpload.uploadUrl, {
    method: "PUT",
    headers: preparedUpload.requiredHeaders,
    body: prescriptionBytes
  });
  assert.equal(put.ok, true);
  const completedUpload = await fetch(`${base}/uploads/${preparedUpload.uploadId}/complete`, {
    method: "POST",
    headers: json(customer.token)
  });
  assert.equal(completedUpload.status, 200);
  const access = await fetch(`${base}/uploads/${preparedUpload.uploadId}/access`, {
    headers: json(customer.token)
  });
  assert.equal(access.status, 200);
  assert.match((await access.json()).url, /^http/);

  const addressId = `a-${suffix}`;
  const address = await fetch(`${base}/addresses`, {
    method: "PUT",
    headers: json(customer.token),
    body: JSON.stringify({ addresses: [{
      id: addressId,
      title: "Test",
      fullName: "Akış Testi",
      phone: "05320000000",
      city: "İstanbul",
      district: "Şişli",
      line: "Test Mah. No: 1",
      isDefault: true
    }] })
  });
  assert.equal(address.status, 200);

  const cart = await fetch(`${base}/cart`, {
    method: "PUT",
    headers: json(customer.token),
    body: JSON.stringify({ items: [{ id: "ko-08", color: "Şampanya", qty: 1 }] })
  });
  assert.equal(cart.status, 200);

  const orderResponse = await fetch(`${base}/orders`, {
    method: "POST",
    headers: json(customer.token),
    body: JSON.stringify({
      addressId,
      payment: "Kart ile öde",
      distanceSalesAccepted: true,
      prescriptionUploadId: preparedUpload.uploadId
    })
  });
  assert.equal(orderResponse.status, 201);
  const { order } = await orderResponse.json();
  assert.equal(order.prescriptionUploadId, preparedUpload.uploadId);

  const idempotencyKey = crypto.randomUUID();
  const initialize = () => fetch(`${base}/payments/iyzico/initialize`, {
    method: "POST",
    headers: { ...json(customer.token), "Idempotency-Key": idempotencyKey },
    body: JSON.stringify({ orderId: order.id, idempotencyKey })
  });
  const first = await initialize();
  assert.equal(first.status, 201);
  const payment = await first.json();
  const duplicateInitialize = await initialize();
  assert.equal(duplicateInitialize.status, 200);
  assert.equal((await duplicateInitialize.json()).paymentId, payment.paymentId);

  const complete = () => fetch(`${base}/payments/mock/${payment.paymentId}/complete`, {
    method: "POST",
    headers: json(customer.token)
  });
  assert.equal((await complete()).status, 200);
  const duplicateComplete = await complete();
  assert.equal(duplicateComplete.status, 200);
  assert.equal((await duplicateComplete.json()).duplicate, true);

  const adminPrescriptionAccess = await fetch(`${base}/uploads/${preparedUpload.uploadId}/access`, {
    headers: json(adminAuth.token)
  });
  assert.equal(adminPrescriptionAccess.status, 200);

  const shipment = await fetch(`${base}/admin/orders/${order.id}/shipment`, {
    method: "POST",
    headers: json(adminAuth.token)
  });
  assert.equal(shipment.status, 201);
  assert.ok((await shipment.json()).shipment.tracking_number);

  const tracking = await fetch(`${base}/orders/${order.id}/shipment`, {
    headers: json(customer.token)
  });
  assert.equal(tracking.status, 200);
  assert.equal((await tracking.json()).shipment.provider, "yurtici");

  const deletedUpload = await fetch(`${base}/uploads/${preparedUpload.uploadId}`, {
    method: "DELETE",
    headers: json(customer.token)
  });
  assert.equal(deletedUpload.status, 204);

  const closeSales = await fetch(`${base}/admin/settings`, {
    method: "PATCH",
    headers: json(adminAuth.token),
    body: JSON.stringify({ salesEnabled: false })
  });
  assert.equal(closeSales.status, 200);
});
