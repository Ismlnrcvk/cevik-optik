const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const db = require("./db");

function tokenFrom(req) {
  const header = req.get("authorization") || "";
  if (header.startsWith("Bearer ")) return header.slice(7);
  const cookies = Object.fromEntries(
    String(req.get("cookie") || "")
      .split(";")
      .map((part) => part.trim().split(/=(.*)/s).slice(0, 2))
      .filter(([key, value]) => key && value)
      .map(([key, value]) => [key, value])
  );
  return cookies.cevik_session || null;
}

async function issueToken(user, req, res) {
  const jti = crypto.randomUUID();
  const expiresIn = process.env.JWT_EXPIRES_IN || "7d";
  const token = jwt.sign(
    { sub: user.id, role: user.role, jti },
    process.env.JWT_SECRET,
    { expiresIn }
  );
  const decoded = jwt.decode(token);
  await db.query(
    `INSERT INTO auth_sessions (user_id, token_jti, user_agent, ip_address, expires_at)
     VALUES ($1, $2, $3, NULLIF($4, '')::inet, to_timestamp($5))`,
    [user.id, jti, req.get("user-agent") || null, normalizeIp(req.ip), decoded.exp]
  );
  if (process.env.NODE_ENV === "production" && res) {
    res.cookie("cevik_session", token, {
      httpOnly: true,
      secure: process.env.ALLOW_INSECURE_LOCALHOST !== "true",
      sameSite: "lax",
      path: "/api",
      maxAge: Math.max(0, decoded.exp * 1000 - Date.now())
    });
  }
  return token;
}

function normalizeIp(ip) {
  if (!ip) return "";
  return ip.startsWith("::ffff:") ? ip.slice(7) : ip === "::1" ? "127.0.0.1" : ip;
}

async function authenticate(req, res, next) {
  try {
    const token = tokenFrom(req);
    if (!token) return res.status(401).json({ error: "Oturum açmanız gerekiyor." });
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    const result = await db.query(
      `SELECT u.id, u.name, u.email, u.phone, u.role, u.created_at
       FROM auth_sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_jti = $1 AND s.user_id = $2
         AND s.revoked_at IS NULL AND s.expires_at > NOW() AND u.is_active = TRUE`,
      [payload.jti, payload.sub]
    );
    if (!result.rowCount) return res.status(401).json({ error: "Oturum geçersiz veya süresi dolmuş." });
    req.user = result.rows[0];
    req.tokenPayload = payload;
    next();
  } catch {
    res.status(401).json({ error: "Oturum geçersiz veya süresi dolmuş." });
  }
}

async function optionalAuth(req, _res, next) {
  const token = tokenFrom(req);
  if (!token) return next();
  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    const result = await db.query(
      `SELECT u.id, u.name, u.email, u.phone, u.role, u.created_at
       FROM auth_sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_jti = $1 AND s.user_id = $2
         AND s.revoked_at IS NULL AND s.expires_at > NOW() AND u.is_active = TRUE`,
      [payload.jti, payload.sub]
    );
    req.user = result.rows[0] || null;
    req.tokenPayload = payload;
  } catch {
    req.user = null;
  }
  next();
}

function requireAdmin(req, res, next) {
  if (req.user?.role !== "admin") {
    return res.status(403).json({ error: "Yönetici yetkisi gerekiyor." });
  }
  next();
}

module.exports = { issueToken, authenticate, optionalAuth, requireAdmin, tokenFrom };
