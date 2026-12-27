const test = require("node:test");
const assert = require("node:assert/strict");

const base = process.env.TEST_BASE_URL || "http://127.0.0.1:5500/api";

async function adminLogin() {
  const login = await fetch(`${base}/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "admin@cevikoptik.com", password: "admin123" })
  });
  return login.json();
}

async function setSalesEnabled(enabled, token) {
  const response = await fetch(`${base}/admin/settings`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ salesEnabled: enabled })
  });
  assert.equal(response.status, 200);
  return response.json();
}

test("PostgreSQL sağlık kontrolü çalışır", async () => {
  const response = await fetch(`${base}/health`);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.ok, true);
  assert.equal(body.database, "connected");
});

test("katalog PostgreSQL'den yüklenir", async () => {
  const response = await fetch(`${base}/bootstrap`);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.products.length, 22);
  assert.equal(body.categories.length, 6);
  assert.equal(body.brands.length, 4);
  assert.ok(body.products.every((product) => product.id && product.sku && product.colors.length));
  assert.equal(typeof body.settings.salesEnabled, "boolean");
});

test("sunucu kaynak kodu ve veritabanı şeması webden yayınlanmaz", async () => {
  const [serverSource, schema] = await Promise.all([
    fetch("http://127.0.0.1:5500/server.js"),
    fetch("http://127.0.0.1:5500/database/schema.sql")
  ]);
  assert.equal(serverSource.status, 404);
  assert.equal(schema.status, 404);
});

test("müşteri oturumu ve kullanıcı verileri yüklenir", async () => {
  const login = await fetch(`${base}/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "demo@cevikoptik.com", password: "demo123" })
  });
  assert.equal(login.status, 200);
  const auth = await login.json();
  assert.ok(auth.token);
  assert.equal(auth.user.role, "customer");

  const bootstrap = await fetch(`${base}/bootstrap`, {
    headers: { Authorization: `Bearer ${auth.token}` }
  });
  assert.equal(bootstrap.status, 200);
  const body = await bootstrap.json();
  assert.equal(body.user.id, "u-demo");
  assert.ok(Array.isArray(body.cart));
  assert.ok(Array.isArray(body.orders));
  assert.ok(Array.isArray(body.addresses));
});

test("admin oturumu kullanıcı listesini görebilir", async () => {
  const login = await fetch(`${base}/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "admin@cevikoptik.com", password: "admin123" })
  });
  const auth = await login.json();
  assert.equal(login.status, 200);
  assert.equal(auth.user.role, "admin");

  const bootstrap = await fetch(`${base}/bootstrap`, {
    headers: { Authorization: `Bearer ${auth.token}` }
  });
  const body = await bootstrap.json();
  assert.ok(body.users.length >= 2);
  assert.ok(body.orders.length >= 2);
  const phases = await fetch(`${base}/admin/phases`, {
    headers: { Authorization: `Bearer ${auth.token}` }
  });
  assert.equal(phases.status, 200);
  assert.ok((await phases.json()).phases.length >= 8);
});

test("satış kapalıyken müşteri sepete yazamaz", async () => {
  const admin = await adminLogin();
  await setSalesEnabled(false, admin.token);
  const login = await fetch(`${base}/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "demo@cevikoptik.com", password: "demo123" })
  });
  const auth = await login.json();
  const denied = await fetch(`${base}/cart`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${auth.token}` },
    body: JSON.stringify({ items: [{ id: "ko-08", color: "Şampanya", qty: 1 }] })
  });
  assert.equal(denied.status, 403);
  const settings = await fetch(`${base}/bootstrap`);
  assert.equal((await settings.json()).settings.salesEnabled, false);
  await setSalesEnabled(true, admin.token);
});

test("sepet PostgreSQL'e yazılır ve tekrar okunur", async () => {
  const admin = await adminLogin();
  await setSalesEnabled(true, admin.token);
  const login = await fetch(`${base}/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "demo@cevikoptik.com", password: "demo123" })
  });
  const auth = await login.json();
  const headers = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${auth.token}`
  };
  const save = await fetch(`${base}/cart`, {
    method: "PUT",
    headers,
    body: JSON.stringify({ items: [{ id: "ko-08", color: "Şampanya", qty: 1 }] })
  });
  assert.equal(save.status, 200);
  const saved = await save.json();
  assert.equal(saved.items[0].id, "ko-08");
  assert.equal(saved.items[0].qty, 1);

  const bootstrap = await fetch(`${base}/bootstrap`, { headers });
  const body = await bootstrap.json();
  assert.equal(body.cart[0].id, "ko-08");

  const clear = await fetch(`${base}/cart`, {
    method: "PUT",
    headers,
    body: JSON.stringify({ items: [] })
  });
  assert.equal(clear.status, 200);
  await setSalesEnabled(false, admin.token);
});
