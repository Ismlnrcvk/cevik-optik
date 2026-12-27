"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const read = (relativePath) =>
  fs.readFileSync(path.join(root, relativePath), "utf8").replace(/\r\n/g, "\n");

function parseEnvTemplate(source) {
  return Object.fromEntries(
    source
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith("#") && line.includes("="))
      .map((line) => {
        const separator = line.indexOf("=");
        return [line.slice(0, separator), line.slice(separator + 1)];
      })
  );
}

test("production için gereken env, güvenlik ve operasyon dosyaları vardır", () => {
  const requiredFiles = [
    ".env.example",
    "package.json",
    "backend/server.js",
    "backend/server/auth.js",
    "backend/server/integrations.js",
    "backend/server/services/payment.js",
    "backend/server/services/shipping.js",
    "backend/server/services/storage.js",
    "backend/server/services/notifications.js",
    "backend/database/schema.sql",
    "docker-compose.production.yml",
    "Caddyfile",
    "Dockerfile",
    "backend/scripts/backup.ps1",
    "backend/scripts/restore.ps1",
    "backend/scripts/create-admin.js",
    "docs/PRODUCTION.md"
  ];

  for (const relativePath of requiredFiles) {
    assert.ok(
      fs.statSync(path.join(root, relativePath)).isFile(),
      `${relativePath} normal bir dosya olmalıdır`
    );
  }
});

test(".env.example kritik yapılandırma sözleşmesini belgeler", () => {
  const env = parseEnvTemplate(read(".env.example"));
  const requiredKeys = [
    "NODE_ENV", "DATABASE_URL", "JWT_SECRET", "DB_SSL",
    "DB_SSL_REJECT_UNAUTHORIZED", "APP_BASE_URL",
    "PAYMENT_MOCK", "IYZICO_API_KEY", "IYZICO_SECRET_KEY", "IYZICO_BASE_URL",
    "SHIPPING_MOCK", "YURTICI_API_URL", "YURTICI_USERNAME",
    "YURTICI_PASSWORD", "YURTICI_CUSTOMER_CODE",
    "NOTIFICATION_MOCK", "RESEND_API_KEY", "EMAIL_FROM",
    "NETGSM_USERCODE", "NETGSM_PASSWORD", "NETGSM_HEADER",
    "S3_REGION", "S3_ACCESS_KEY", "S3_SECRET_KEY", "S3_BUCKET",
    "S3_SERVER_SIDE_ENCRYPTION", "UPLOAD_MAX_BYTES",
    "KVKK_VERSION", "TERMS_VERSION", "DISTANCE_SALES_VERSION"
  ];

  for (const key of requiredKeys) {
    assert.ok(Object.hasOwn(env, key), `.env.example içinde ${key} eksik`);
  }
  assert.equal(env.IYZICO_BASE_URL, "https://sandbox-api.iyzipay.com");
  assert.equal(env.PAYMENT_MOCK, "true");
  assert.equal(env.SHIPPING_MOCK, "true");
  assert.equal(env.NOTIFICATION_MOCK, "true");
  assert.ok(Number.isInteger(Number(env.UPLOAD_MAX_BYTES)));
  assert.ok(Number(env.UPLOAD_MAX_BYTES) > 0);
});

test("production Compose fail-closed ve container güvenlik varsayımlarını korur", () => {
  const compose = read("docker-compose.production.yml");

  assert.match(compose, /NODE_ENV:\s*production/);
  assert.match(compose, /DATABASE_URL:\s*\$\{DATABASE_URL:\?/);
  assert.match(compose, /JWT_SECRET:\s*\$\{JWT_SECRET:\?/);
  assert.match(compose, /S3_ACCESS_KEY:\s*\$\{S3_ACCESS_KEY:\?/);
  assert.match(compose, /S3_SECRET_KEY:\s*\$\{S3_SECRET_KEY:\?/);
  assert.match(compose, /S3_BUCKET:\s*\$\{S3_BUCKET:\?/);
  assert.match(compose, /PAYMENT_MOCK:\s*"false"/);
  assert.match(compose, /SHIPPING_MOCK:\s*"false"/);
  assert.match(compose, /NOTIFICATION_MOCK:\s*"false"/);
  assert.match(compose, /S3_SERVER_SIDE_ENCRYPTION:.*AES256/);
  assert.match(compose, /read_only:\s*true/);
  assert.match(compose, /cap_drop:\s*\n\s*-\s*ALL/);
  assert.match(compose, /no-new-privileges:true/);
  assert.match(compose, /condition:\s*service_healthy/);

  const postgresBlock = compose.split(/\n\s{2}app:/)[0];
  assert.doesNotMatch(
    postgresBlock,
    /^\s{4}ports:/m,
    "Production PostgreSQL host portu yayınlamamalıdır"
  );
});

test("sunucu production'da güvensiz ayarlarla başlamayı reddeder", () => {
  const server = read("backend/server.js");

  assert.match(server, /JWT_SECRET\.length\s*<\s*24/);
  assert.match(server, /process\.env\.NODE_ENV\s*===\s*"production"/);
  assert.match(server, /CATALOG_ONLY/);
  for (const key of [
    "PAYMENT_MOCK", "SHIPPING_MOCK", "NOTIFICATION_MOCK", "APP_BASE_URL",
    "IYZICO_API_KEY", "YURTICI_USERNAME", "RESEND_API_KEY",
    "NETGSM_USERCODE", "S3_BUCKET", "S3_SERVER_SIDE_ENCRYPTION"
  ]) {
    assert.match(server, new RegExp(key), `production başlangıç kontrolünde ${key} olmalıdır`);
  }
  assert.match(server, /APP_BASE_URL\?\.startsWith\("https:\/\/"\)/);
  assert.match(server, /helmet\(\{/);
  assert.match(server, /contentSecurityPolicy/);
  assert.match(server, /referrerPolicy/);
  assert.match(server, /rateLimit\(\{/);
  assert.match(server, /express\.json\(\{\s*limit:\s*"1mb"\s*\}\)/);
  assert.match(server, /Cache-Control",\s*"no-store"/);
});

test("ödeme başlatma ve webhook tekrarları kalıcı olarak idempotenttir", () => {
  const schema = read("backend/database/schema.sql");
  const integrations = read("backend/server/integrations.js");
  const payment = read("backend/server/services/payment.js");

  assert.match(schema, /idempotency_key\s+VARCHAR\(120\)\s+NOT NULL UNIQUE/);
  assert.match(schema, /UNIQUE\(provider,\s*event_key\)/);
  assert.match(schema, /payments_one_active_per_order_uq/);
  assert.match(integrations, /Idempotency-Key zorunludur/);
  assert.match(integrations, /ON CONFLICT \(provider,event_key\) DO NOTHING/);
  assert.match(integrations, /received:\s*true,\s*duplicate:\s*true/);
  assert.match(integrations, /SELECT \* FROM payments WHERE id=\$1 FOR UPDATE/);
  assert.match(integrations, /verifyWebhook\(req\.body,\s*signature\)/);
  assert.match(payment, /createHmac\("sha256"/);
  assert.match(payment, /timingSafeEqual/);
  assert.match(payment, /process\.env\.NODE_ENV\s*!==\s*"production"/);
});

test("auth, reçete ve rıza kontrolleri kritik veri sınırlarını korur", () => {
  const auth = read("backend/server/auth.js");
  const integrations = read("backend/server/integrations.js");
  const storage = read("backend/server/services/storage.js");
  const schema = read("backend/database/schema.sql");

  assert.match(auth, /jwt\.verify\(token,\s*process\.env\.JWT_SECRET\)/);
  assert.match(auth, /revoked_at IS NULL AND s\.expires_at > NOW\(\)/);
  assert.match(auth, /req\.user\?\.role !== "admin"/);
  assert.match(integrations, /healthDataConsent\s*!==\s*true/);
  assert.match(integrations, /prescription_health_data/);
  assert.match(integrations, /kind\s*!==\s*"product_image"/);
  assert.match(integrations, /expiresAt\s*=\s*new Date\(Date\.now\(\) \+ 5 \* 60 \* 1000\)/);
  assert.match(integrations, /presignGet\([\s\S]*?,\s*60,/);
  assert.match(storage, /prescription:\s*new Set\(\["image\/jpeg",\s*"image\/png",\s*"application\/pdf"\]\)/);
  assert.match(storage, /hasValidSignature/);
  assert.match(storage, /ServerSideEncryption/);
  assert.match(schema, /CREATE TABLE IF NOT EXISTS legal_consents/);
  assert.match(schema, /CREATE TABLE IF NOT EXISTS uploads/);
});

test("yüz analizi açık kullanıcı eylemiyle başlar ve kamera yaşam döngüsünü kapatır", () => {
  const face = read("frontend/js/face-analysis.js");
  const page = read("frontend/yuz-analizi.html");

  assert.match(face, /startButton\.addEventListener\("click",\s*startCamera\)/);
  assert.match(face, /navigator\.mediaDevices\.getUserMedia/);
  assert.match(face, /audio:\s*false/);
  assert.match(face, /getTracks\(\)\.forEach\(\(track\) => track\.stop\(\)\)/);
  assert.match(face, /samples\s*=\s*\[\]/);
  assert.match(face, /pagehide/);
  assert.match(face, /visibilitychange/);
  assert.doesNotMatch(face, /\bfetch\s*\(/, "Yüz analizi görüntü veya ölçüm yüklememelidir");
  assert.doesNotMatch(face, /localStorage|sessionStorage|document\.cookie/);
  assert.match(face, /createObjectURL/);
  assert.match(face, /createLandmarker\("IMAGE"\)/);
  assert.match(page, /sunucuya gönderilmez,\s*kaydedilmez/);
  assert.match(page, /İsterseniz fotoğraf yükleyebilirsiniz/);
  assert.match(page, /id="photo-input"/);
});

test("backup ve restore betikleri güvenli operasyon varsayımlarını uygular", () => {
  const backup = read("backend/scripts/backup.ps1");
  const restore = read("backend/scripts/restore.ps1");
  const productionDocs = read("docs/PRODUCTION.md");

  assert.match(backup, /pg_dump/);
  assert.match(backup, /--format custom/);
  assert.match(backup, /--compress 9/);
  assert.match(backup, /Length -eq 0/);
  assert.match(backup, /cevikoptik_\*\.dump/);
  assert.match(backup, /Get-FileHash/);
  assert.match(backup, /SHA256/);
  assert.match(backup, /\.sha256/);
  assert.match(backup, /pg_restore --list/);
  assert.match(restore, /StartsWith\(\$AllowedPrefix/);
  assert.match(restore, /\$ExpectedConfirmation = "RESTORE \$DatabaseName"/);
  assert.match(restore, /docker @ComposeArgs stop app/);
  assert.match(restore, /pg_restore/);
  assert.match(restore, /--clean/);
  assert.match(restore, /--if-exists/);
  assert.match(restore, /--exit-on-error/);
  assert.match(restore, /finally/);
  assert.match(restore, /DryRun/);
  assert.match(restore, /Get-FileHash/);
  assert.match(restore, /SHA256/);
  assert.match(restore, /pg_restore --list/);
  assert.match(restore, /\/health/);
  assert.match(productionDocs, /PostgreSQL dump dosyalarına dahil\s+değildir/);
  assert.match(productionDocs, /Bucket Versioning/i);
  assert.match(productionDocs, /SHA256 sidecar/i);
  assert.match(productionDocs, /DryRun/);
  assert.match(productionDocs, /pg_restore --list/);
  assert.match(read("backend/scripts/seed.js"), /ALLOW_PRODUCTION_SEED/);
  assert.match(read("backend/scripts/create-admin.js"), /en-az-12-karakter/);
});

test("kargo takibi zamanlanmış ve reçete siparişe bağlanmıştır", () => {
  const jobs = read("backend/server/jobs.js");
  const routes = read("backend/server/routes.js");
  const cart = read("frontend/js/cart.js");

  assert.match(jobs, /refreshShipmentTracking/);
  assert.match(jobs, /shippingProvider\.track/);
  assert.match(jobs, /shipment_events/);
  assert.match(jobs, /tracked\.status === "delivered"/);
  assert.match(routes, /prescriptionUploadId/);
  assert.match(routes, /CALL place_order\(/);
  const routines = read("backend/database/routines.sql");
  assert.match(routines, /kind = 'prescription'/);
  assert.match(routines, /UPDATE uploads SET order_id = p_order_id/);
  assert.match(cart, /id="prescription"/);
});

const externalRequested = process.env.RUN_EXTERNAL_CONFIG_TESTS === "true";
const skipUnlessConfigured = (names) => {
  if (!externalRequested) {
    return "Harici yapılandırma testi opt-in'dir (RUN_EXTERNAL_CONFIG_TESTS=true).";
  }
  const missing = names.filter((name) => !process.env[name]?.trim());
  return missing.length ? `Credential eksik; kontrollü atlandı: ${missing.join(", ")}` : false;
};
const notPlaceholder = (name) => {
  const value = process.env[name];
  assert.ok(value.length >= 4, `${name} beklenenden kısa`);
  assert.doesNotMatch(value, /replace|example|changeme|your[_-]?/i, `${name} placeholder olamaz`);
};

test("İyzico sandbox credential yapılandırması", {
  skip: skipUnlessConfigured(["IYZICO_API_KEY", "IYZICO_SECRET_KEY", "IYZICO_BASE_URL"])
}, () => {
  notPlaceholder("IYZICO_API_KEY");
  notPlaceholder("IYZICO_SECRET_KEY");
  assert.match(process.env.IYZICO_BASE_URL, /^https:\/\/sandbox-api\.iyzipay\.com\/?$/);
});

test("Yurtiçi Kargo credential yapılandırması", {
  skip: skipUnlessConfigured([
    "YURTICI_API_URL", "YURTICI_USERNAME", "YURTICI_PASSWORD", "YURTICI_CUSTOMER_CODE"
  ])
}, () => {
  assert.match(process.env.YURTICI_API_URL, /^https:\/\//);
  for (const name of ["YURTICI_USERNAME", "YURTICI_PASSWORD", "YURTICI_CUSTOMER_CODE"]) {
    notPlaceholder(name);
  }
});

test("e-posta ve SMS credential yapılandırması", {
  skip: skipUnlessConfigured([
    "RESEND_API_KEY", "EMAIL_FROM", "NETGSM_USERCODE", "NETGSM_PASSWORD", "NETGSM_HEADER"
  ])
}, () => {
  notPlaceholder("RESEND_API_KEY");
  assert.match(process.env.EMAIL_FROM, /<[^@\s]+@[^>\s]+>/);
  for (const name of ["NETGSM_USERCODE", "NETGSM_PASSWORD", "NETGSM_HEADER"]) {
    notPlaceholder(name);
  }
});

test("private S3 credential ve şifreleme yapılandırması", {
  skip: skipUnlessConfigured([
    "S3_ACCESS_KEY", "S3_SECRET_KEY", "S3_BUCKET", "S3_SERVER_SIDE_ENCRYPTION"
  ])
}, () => {
  for (const name of ["S3_ACCESS_KEY", "S3_SECRET_KEY", "S3_BUCKET"]) {
    notPlaceholder(name);
  }
  assert.match(process.env.S3_SERVER_SIDE_ENCRYPTION, /^(AES256|aws:kms)$/);
  if (process.env.S3_SERVER_SIDE_ENCRYPTION === "aws:kms") {
    assert.ok(process.env.S3_KMS_KEY_ID?.trim(), "aws:kms için S3_KMS_KEY_ID zorunludur");
  }
});
