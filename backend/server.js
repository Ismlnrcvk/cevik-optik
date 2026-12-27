const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "..", ".env") });

const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const { rateLimit } = require("express-rate-limit");
const api = require("./server/routes");
const integrations = require("./server/integrations");
const { pool } = require("./server/db");
const { startJobs } = require("./server/jobs");

if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL tanımlı değil. .env.example dosyasını .env olarak kopyalayın.");
  process.exit(1);
}
if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 24) {
  console.error("JWT_SECRET en az 24 karakter olmalıdır.");
  process.exit(1);
}
if (process.env.NODE_ENV === "production") {
  const catalogOnly = process.env.CATALOG_ONLY === "true";
  const localHttpAllowed = process.env.ALLOW_INSECURE_LOCALHOST === "true" &&
    /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(process.env.APP_BASE_URL || "");
  const commerceMissing = catalogOnly ? [] : [
    !process.env.IYZICO_API_KEY && "IYZICO_API_KEY",
    !process.env.YURTICI_USERNAME && "YURTICI_USERNAME",
    !process.env.RESEND_API_KEY && "RESEND_API_KEY",
    !process.env.NETGSM_USERCODE && "NETGSM_USERCODE",
    !process.env.S3_BUCKET && "S3_BUCKET",
    !process.env.S3_SERVER_SIDE_ENCRYPTION && "S3_SERVER_SIDE_ENCRYPTION"
  ];
  const unsafe = [
    process.env.PAYMENT_MOCK === "true" && "PAYMENT_MOCK",
    process.env.SHIPPING_MOCK === "true" && "SHIPPING_MOCK",
    process.env.NOTIFICATION_MOCK === "true" && "NOTIFICATION_MOCK",
    !process.env.APP_BASE_URL?.startsWith("https://") && !localHttpAllowed && "APP_BASE_URL",
    process.env.JWT_SECRET.includes("local") && "JWT_SECRET",
    ...commerceMissing
  ].filter(Boolean);
  if (unsafe.length) {
    console.error(`Production güvenlik kontrolü başarısız: ${unsafe.join(", ")}`);
    process.exit(1);
  }
}

const app = express();
const port = Number(process.env.PORT) || 5500;
const frontendDir = path.join(__dirname, "..", "frontend");

app.set("trust proxy", 1);
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'wasm-unsafe-eval'", "https://cdn.jsdelivr.net"],
      styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
      fontSrc: ["'self'", "https://fonts.gstatic.com"],
      imgSrc: ["'self'", "data:", "blob:", "https:"],
      connectSrc: [
        "'self'",
        process.env.S3_ENDPOINT,
        "https://cdn.jsdelivr.net",
        "https://storage.googleapis.com"
      ].filter(Boolean),
      mediaSrc: ["'self'", "blob:"],
      workerSrc: ["'self'", "blob:"],
      frameSrc: ["'self'", "https://*.iyzipay.com"]
    }
  },
  crossOriginResourcePolicy: { policy: "same-site" },
  referrerPolicy: { policy: "strict-origin-when-cross-origin" }
}));
app.use((_req, res, next) => {
  res.set("Permissions-Policy", "camera=(self), microphone=(), geolocation=()");
  next();
});
const allowedOrigins = new Set([
  process.env.APP_BASE_URL,
  "http://127.0.0.1:5500",
  "http://localhost:5500"
].filter(Boolean));
app.use(cors({
  credentials: true,
  origin(origin, callback) {
    if (!origin || allowedOrigins.has(origin)) return callback(null, true);
    callback(Object.assign(new Error("Bu origin için CORS izni yok."), { status: 403 }));
  }
}));
app.use((req, res, next) => {
  const cookieAuthenticated = /(?:^|;\s*)cevik_session=/.test(req.get("cookie") || "") &&
    !req.get("authorization");
  const unsafeMethod = !["GET", "HEAD", "OPTIONS"].includes(req.method);
  const providerCallback = req.path === "/api/payments/iyzico/callback" ||
    req.path === "/api/payments/iyzico/webhook";
  if (cookieAuthenticated && unsafeMethod && !providerCallback) {
    const origin = req.get("origin");
    if (!origin || !allowedOrigins.has(origin)) {
      return res.status(403).json({ error: "İstek kaynağı doğrulanamadı." });
    }
  }
  next();
});
app.use(rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: process.env.NODE_ENV === "production" ? 300 : 2000,
  standardHeaders: "draft-8",
  legacyHeaders: false
}));
app.use(express.json({ limit: "1mb" }));
app.use("/api", (_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
app.use("/api", integrations);
app.use("/api", api);
app.get("/sitemap.xml", (_req, res) => {
  const base = (process.env.APP_BASE_URL || "http://127.0.0.1:5500").replace(/\/$/, "");
  const pages = ["/", "/urunler.html", "/iletisim.html", "/yasal.html", "/yuz-analizi.html", "/auth.html"];
  res.type("application/xml").send(
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${
      pages.map((path) => `  <url><loc>${base}${path === "/" ? "/" : path}</loc></url>`).join("\n")
    }\n</urlset>\n`
  );
});
app.use(express.static(frontendDir, {
  dotfiles: "deny",
  index: "index.html",
  immutable: process.env.NODE_ENV === "production",
  maxAge: process.env.NODE_ENV === "production" ? "1h" : 0
}));

app.use("/api", (_req, res) => {
  res.status(404).json({ error: "API yolu bulunamadı." });
});

app.use((error, _req, res, _next) => {
  console.error(error);
  // CV4xx: stored procedure'lerin iş kuralı hataları (mesajları kullanıcıya uygundur).
  const byCode = {
    CV400: [400], CV404: [404], CV409: [409],
    23503: [409, "Bu kayıt başka kayıtlarla ilişkili."],
    23514: [400, "Girilen bilgiler veri kurallarına uymuyor."]
  }[error.code];
  const status = error.status || byCode?.[0] || 500;
  res.status(status).json({
    error: status === 500 ? "Sunucuda beklenmeyen bir hata oluştu." : byCode?.[1] || error.message
  });
});

const server = app.listen(port, () => {
  console.log(`Çevik Optik: http://127.0.0.1:${port}`);
});
startJobs();

async function shutdown() {
  server.close(async () => {
    await pool.end();
    process.exit(0);
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
