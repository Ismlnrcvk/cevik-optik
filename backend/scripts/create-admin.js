const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "..", "..", ".env") });
process.env.DB_APP_ROLE = "none"; // yönetim scripti veritabanı sahibi olarak çalışır

const bcrypt = require("bcryptjs");
const crypto = require("crypto");
const { pool } = require("../server/db");

async function main() {
  const email = String(process.argv[2] || "").trim().toLowerCase();
  const password = String(process.argv[3] || "");
  const name = String(process.argv[4] || "Çevik Yönetici").trim();
  if (!email.includes("@") || password.length < 12) {
    console.error("Kullanım: npm run admin:create -- eposta en-az-12-karakter-sifre [ad]");
    process.exitCode = 1;
    return;
  }
  const id = `u-admin-${crypto.randomBytes(4).toString("hex")}`;
  const passwordHash = await bcrypt.hash(password, 12);
  const existing = await pool.query("SELECT id FROM users WHERE email = $1", [email]);
  if (existing.rowCount) {
    await pool.query(
      "UPDATE users SET name=$1, password_hash=$2, role='admin', is_active=TRUE, updated_at=NOW() WHERE email=$3",
      [name, passwordHash, email]
    );
    console.log(`Mevcut kullanıcı yönetici yapıldı: ${email}`);
  } else {
    await pool.query(
      `INSERT INTO users (id,name,email,password_hash,phone,role)
       VALUES ($1,$2,$3,$4,'',$5)`,
      [id, name, email, passwordHash, "admin"]
    );
    await pool.query("INSERT INTO carts (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING", [id]);
    console.log(`Yönetici oluşturuldu: ${email}`);
  }
}

main()
  .catch((error) => {
    console.error("Yönetici oluşturulamadı:", error.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
