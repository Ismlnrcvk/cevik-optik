// Raporların dolu görünmesi için kurgusal müşteri ve geçmiş sipariş üretir (sunum/ödev amaçlı).
//   npm run db:demo-sales              40 müşteri, 400 sipariş
//   npm run db:demo-sales -- --remove  üretilen kayıtları siler
// Stoklara dokunmaz. Kayıtlar 'demo-musteri-' ve 'DEMO-' önekiyle ayırt edilir.
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "..", "..", ".env") });
process.env.DB_APP_ROLE = "none"; // yönetim scripti veritabanı sahibi olarak çalışır

const { pool, transaction } = require("../server/db");

const REMOVE = `
  DELETE FROM orders WHERE id LIKE 'DEMO-%';
  DELETE FROM users WHERE id LIKE 'demo-musteri-%';
`;

const CREATE = `
  SELECT SETSEED(0.42);

  -- Şifre alanı geçerli bir özet olmadığı için bu hesaplarla giriş yapılamaz.
  INSERT INTO users (id, name, email, password_hash, phone, created_at)
  SELECT 'demo-musteri-' || n,
         (ARRAY['Elif','Mert','Zeynep','Can','Derya','Emre','Selin','Burak'])[1 + n % 8] || ' ' ||
         (ARRAY['Yılmaz','Kaya','Şahin','Aydın','Arslan'])[1 + n % 5],
         'demo' || n || '@example.com', '!', '0500 000 ' || LPAD(n::text, 2, '0') || ' ' || LPAD((n * 7 % 100)::text, 2, '0'),
         NOW() - INTERVAL '400 days'
  FROM GENERATE_SERIES(1, 40) n;

  CREATE TEMP TABLE demo_items ON COMMIT DROP AS
  SELECT o.n AS order_no, v.*
  FROM GENERATE_SERIES(1, 400) o(n)
  CROSS JOIN LATERAL (
    SELECT p.id AS product_id, pv.id AS variant_id, p.sku, p.name, b.name AS brand, c.name AS color, p.price,
           CASE WHEN RANDOM() < 0.85 THEN 1 ELSE 2 END AS quantity
    FROM product_variants pv
    JOIN products p ON p.id = pv.product_id AND p.is_active
    JOIN frame_colors c ON c.id = pv.frame_color_id
    LEFT JOIN brands b ON b.id = p.brand_id
    WHERE o.n > 0 -- LATERAL her sipariş için yeniden seçsin
    ORDER BY RANDOM() * (CASE WHEN p.featured THEN 1 ELSE 2 END)
    LIMIT 1 + (o.n % 3 = 0)::int
  ) v;

  INSERT INTO orders
    (id, user_id, status, subtotal, shipping_amount, total, payment_method, payment_status,
     shipping_full_name, shipping_phone, shipping_city, shipping_district, shipping_address, created_at)
  SELECT 'DEMO-' || LPAD(t.order_no::text, 4, '0'), u.id,
         (CASE WHEN t.order_no % 12 = 0 THEN 'iptal' WHEN t.order_no <= 8 THEN 'hazirlaniyor'
               WHEN t.order_no <= 20 THEN 'kargo' ELSE 'teslim' END)::order_status,
         t.subtotal, calculate_shipping_fee(t.subtotal), t.subtotal + calculate_shipping_fee(t.subtotal),
         CASE WHEN t.order_no % 4 = 0 THEN 'Kapıda ödeme' ELSE 'Kart ile öde' END,
         CASE WHEN t.order_no % 12 = 0 THEN 'refunded' ELSE 'paid' END,
         u.name, u.phone, 'Bursa', 'Kestel', u.name || ', Örnek Mah. No:' || t.order_no || ', Kestel / Bursa',
         -- Küçük numara = yeni sipariş; son aylara doğru yoğunlaşır.
         NOW() - POWER(t.order_no / 400.0, 1.3) * INTERVAL '350 days' - INTERVAL '1 hour'
  FROM (SELECT order_no, SUM(price * quantity) AS subtotal FROM demo_items GROUP BY order_no) t
  JOIN users u ON u.id = 'demo-musteri-' || (1 + (t.order_no * 17 + t.order_no / 40 * 7) % (CASE WHEN t.order_no % 3 = 0 THEN 12 ELSE 40 END));

  INSERT INTO order_items (order_id, product_id, variant_id, sku, product_name, brand_name, color, unit_price, quantity)
  SELECT 'DEMO-' || LPAD(order_no::text, 4, '0'), product_id, variant_id, sku, name, brand, color, price, quantity
  FROM demo_items;
`;

async function main() {
  if (process.env.NODE_ENV === "production") throw new Error("Production ortamında kurgusal satış üretilemez.");
  const remove = process.argv.includes("--remove");
  await transaction(async (client) => {
    await client.query(REMOVE);
    if (!remove) await client.query(CREATE);
    await client.query("CALL refresh_sales_summary()");
  });
  console.log(remove ? "Kurgusal satışlar silindi." : "40 kurgusal müşteri ve 400 sipariş eklendi.");
}

main()
  .catch((error) => {
    console.error("İşlem başarısız:", error.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
