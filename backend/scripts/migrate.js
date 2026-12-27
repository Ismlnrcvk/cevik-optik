const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "..", "..", ".env") });

const fs = require("fs");
process.env.DB_APP_ROLE = "none"; // şemayı veritabanı sahibi kurar
const { transaction, pool } = require("../server/db");

const FILES = ["schema.sql", "routines.sql", "views.sql", "indexes.sql", "security.sql"];

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL tanımlı değil.");
  // Tek transaction: bir dosya hata verirse veritabanı önceki halinde kalır.
  await transaction(async (client) => {
    client.on("notice", (notice) => {
      if (notice.severity === "WARNING") console.warn("Uyarı:", notice.message);
    });
    for (const file of FILES) {
      try {
        await client.query(fs.readFileSync(path.join(__dirname, "..", "database", file), "utf8"));
      } catch (error) {
        throw new Error(`${file}: ${error.message}`);
      }
      console.log(`  uygulandı: ${file}`);
    }
  });
  console.log("PostgreSQL şeması başarıyla uygulandı.");
}

main()
  .catch((error) => {
    console.error("Migration başarısız:", error.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
