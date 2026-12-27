const { Pool } = require("pg");

const useSsl = String(process.env.DB_SSL).toLowerCase() === "true";
const ssl = useSsl ? {
  rejectUnauthorized: process.env.DB_SSL_REJECT_UNAUTHORIZED !== "false",
  ...(process.env.DB_SSL_CA ? { ca: process.env.DB_SSL_CA.replace(/\\n/g, "\n") } : {})
} : false;

// Bağlantı açılınca az yetkili role geçilir (bkz. database/security.sql).
// Kurulum ve seed scriptleri DB_APP_ROLE=none ile veritabanı sahibi olarak çalışır.
const appRole = process.env.DB_APP_ROLE || "cevik_app";

function assumeAppRole(client, done) {
  if (appRole === "none") return done();
  client.query("SELECT set_config('role', rolname, false) FROM pg_roles WHERE rolname = $1", [appRole])
    .then((result) => {
      if (result.rowCount) return done();
      done(new Error(`Veritabanı rolü bulunamadı: ${appRole}. Önce "npm run db:migrate" çalıştırın.`));
    }, done);
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl,
  max: 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
  verify: assumeAppRole
});

pool.on("error", (error) => {
  console.error("Beklenmeyen PostgreSQL bağlantı hatası:", error);
});

async function transaction(callback, { role } = {}) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // Rol yalnızca bu transaction için daraltılır, COMMIT/ROLLBACK ile geri döner.
    if (role) await client.query("SELECT set_config('role', $1, true)", [role]);
    const result = await callback(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

module.exports = { pool, query: (...args) => pool.query(...args), transaction };
