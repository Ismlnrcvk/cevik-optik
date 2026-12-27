const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "..", "..", ".env") });
process.env.DB_APP_ROLE = "none"; // yönetim scripti veritabanı sahibi olarak çalışır

const ExcelJS = require("exceljs");
const { pool, transaction } = require("../server/db");

const file = process.argv[2];
if (!file) {
  console.error('Kullanım: npm run db:import-excel -- "C:\\dosya\\çevikoptikdb.xlsx"');
  process.exit(1);
}

function normalize(value) {
  return String(value ?? "").trim().toLocaleLowerCase("tr-TR")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/ı/g, "i").replace(/ş/g, "s").replace(/ğ/g, "g")
    .replace(/ü/g, "u").replace(/ö/g, "o").replace(/ç/g, "c")
    .replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
}

function rowObject(row) {
  return Object.fromEntries(Object.entries(row).map(([key, value]) => [normalize(key), value]));
}

function pick(row, ...keys) {
  for (const key of keys) {
    const value = row[normalize(key)];
    if (value !== undefined && value !== null && String(value).trim() !== "") return value;
  }
  return null;
}

function slugify(value) {
  return normalize(value).replace(/_/g, "-");
}

async function importProducts(client, rows) {
  let imported = 0;
  for (const raw of rows) {
    const row = rowObject(raw);
    const name = pick(row, "ürün adı", "urun", "product", "model", "model adı");
    const sku = pick(row, "sku", "stok kodu", "ürün kodu", "barkod");
    const price = Number(pick(row, "fiyat", "satış fiyatı", "perakende fiyat") || 0);
    if (!name || !sku || price < 0) continue;

    const brandName = String(pick(row, "marka", "brand") || "RayBan").trim();
    const categoryName = String(pick(row, "kategori", "category") || "Optik Çerçeve").trim();
    const categoryId = slugify(categoryName).replace("optik-cerceve", "optik").replace("gunes-gozlugu", "gunes");
    const productId = String(pick(row, "id", "ürün id") || `excel-${slugify(sku)}`);
    const color = String(pick(row, "renk", "color") || "Standart");
    const stock = Math.max(0, Math.floor(Number(pick(row, "stok", "adet", "miktar") || 0)));

    const brand = await client.query(
      `INSERT INTO brands (name,slug) VALUES ($1,$2)
       ON CONFLICT (name) DO UPDATE SET is_active=TRUE RETURNING id`,
      [brandName, slugify(brandName)]
    );
    await client.query(
      `INSERT INTO categories (id,name,slug,description)
       VALUES ($1,$2,$3,'Excel içe aktarımı')
       ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name,is_active=TRUE`,
      [categoryId, categoryName, slugify(categoryName)]
    );
    const shapeName = String(pick(row, "form", "şekil", "shape") || "kare").trim();
    const shape = await client.query(
      `INSERT INTO frame_shapes (name,slug) VALUES ($1,$2)
       ON CONFLICT (name) DO UPDATE SET name=EXCLUDED.name RETURNING id`,
      [shapeName, slugify(shapeName)]
    );
    const frameColor = await client.query(
      `INSERT INTO frame_colors (name) VALUES ($1)
       ON CONFLICT (name) DO UPDATE SET name=EXCLUDED.name RETURNING id`,
      [color]
    );
    const product = await client.query(
      `INSERT INTO products
       (id,sku,name,slug,brand_id,category_id,gender,frame_shape_id,material,frame_size,
        description,price,old_price,featured)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,NULLIF($13,0),$14)
       ON CONFLICT (sku) DO UPDATE SET
        name=EXCLUDED.name,brand_id=EXCLUDED.brand_id,category_id=EXCLUDED.category_id,
        gender=EXCLUDED.gender,frame_shape_id=EXCLUDED.frame_shape_id,material=EXCLUDED.material,
        frame_size=EXCLUDED.frame_size,description=EXCLUDED.description,
        price=EXCLUDED.price,old_price=EXCLUDED.old_price,is_active=TRUE
       RETURNING id`,
      [
        productId, String(sku), String(name), slugify(`${name}-${sku}`), brand.rows[0].id,
        categoryId, normalize(pick(row, "cinsiyet", "gender") || "unisex"),
        shape.rows[0].id,
        pick(row, "malzeme", "material"), pick(row, "ölçü", "ebat", "size"),
        pick(row, "açıklama", "description"), price,
        Number(pick(row, "eski fiyat", "liste fiyatı") || 0),
        ["1", "true", "evet"].includes(normalize(pick(row, "öne çıkan", "featured") || ""))
      ]
    );
    // SKU zaten kayıtlıysa mevcut ürünün kimliği kullanılır.
    const savedId = product.rows[0].id;
    await client.query(
      `INSERT INTO product_variants (product_id,frame_color_id,barcode,stock_quantity,is_default)
       VALUES ($1,$2,$3,$4,NOT EXISTS(SELECT 1 FROM product_variants WHERE product_id=$1 AND is_default))
       ON CONFLICT (product_id,frame_color_id) DO UPDATE SET
         barcode=EXCLUDED.barcode,stock_quantity=EXCLUDED.stock_quantity,is_active=TRUE`,
      [savedId, frameColor.rows[0].id, pick(row, "barkod", "barcode"), stock]
    );
    const image = pick(row, "görsel", "resim", "image", "görsel url");
    if (image) {
      await client.query(
        `INSERT INTO product_images (product_id,url,alt_text,is_primary)
         VALUES ($1,$2,$3,NOT EXISTS(SELECT 1 FROM product_images WHERE product_id=$1 AND is_primary))
         ON CONFLICT (product_id,url) DO NOTHING`,
        [savedId, String(image), String(name)]
      );
    }
    imported++;
  }
  return imported;
}

async function main() {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(path.resolve(file));
  console.log("Excel sayfaları:", workbook.worksheets.map((sheet) => sheet.name).join(", "));
  let total = 0;
  await transaction(async (client) => {
    for (const sheet of workbook.worksheets) {
      const headers = [];
      sheet.getRow(1).eachCell({ includeEmpty: true }, (cell, column) => {
        headers[column] = cell.text.trim();
      });
      const rows = [];
      sheet.eachRow((row, rowNumber) => {
        if (rowNumber === 1) return;
        const item = {};
        headers.forEach((header, column) => {
          if (header) item[header] = row.getCell(column).text.trim() || null;
        });
        if (Object.values(item).some((value) => value !== null)) rows.push(item);
      });
      const imported = await importProducts(client, rows);
      console.log(`${sheet.name}: ${rows.length} satır okundu, ${imported} ürün işlendi.`);
      total += imported;
    }
  });
  console.log(`Toplam ${total} ürün PostgreSQL ile eşitlendi.`);
}

main()
  .catch((error) => {
    console.error("Excel içe aktarımı başarısız:", error);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
