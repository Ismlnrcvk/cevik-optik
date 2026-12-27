// Veritabanı nesnelerinin testleri. Her test kendi transaction'ında çalışır ve geri alınır.
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "..", "..", ".env"), quiet: true });
process.env.DB_APP_ROLE = "none";

const test = require("node:test");
const assert = require("node:assert/strict");
const { pool } = require("../server/db");

test.after(() => pool.end());

function dbTest(name, run) {
  test(name, async () => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await run({
        client,
        one: async (sql, params) => (await client.query(sql, params)).rows[0],
        // Hata beklenen sorgu: transaction bozulmasın diye savepoint içinde çalışır.
        rejects: async (sql, code, params) => {
          await client.query("SAVEPOINT s");
          await assert.rejects(client.query(sql, params), (error) => {
            assert.equal(error.code, code, `${sql} -> ${error.code} ${error.message}`);
            return true;
          });
          await client.query("ROLLBACK TO SAVEPOINT s");
        }
      });
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });
}

const variantOf = (one) => one(
  `SELECT v.id, v.stock_quantity, v.reserved_quantity, p.price FROM product_variants v
   JOIN products p ON p.id=v.product_id JOIN frame_colors c ON c.id=v.frame_color_id
   WHERE p.id='ko-08' AND c.name='Şampanya'`
);

async function fillCart(client, one, quantity) {
  const variant = await variantOf(one);
  await client.query("DELETE FROM cart_items WHERE cart_id=(SELECT id FROM carts WHERE user_id='u-demo')");
  await client.query(
    "INSERT INTO cart_items (cart_id,variant_id,quantity) SELECT id,$1,$2 FROM carts WHERE user_id='u-demo'",
    [variant.id, quantity]
  );
  return variant;
}

dbTest("kısıtlar hatalı veriyi reddeder", async ({ rejects }) => {
  await rejects("UPDATE products SET price=-1 WHERE id='ko-08'", "23514");                       // CHECK
  await rejects("UPDATE products SET old_price=price-1 WHERE id='ko-08'", "23514");              // CHECK (kolonlar arası)
  await rejects("UPDATE orders SET total=total+1 WHERE id='CVK-24081'", "23514");                // CHECK
  await rejects("UPDATE product_variants SET reserved_quantity=stock_quantity+1", "23514");      // CHECK
  await rejects("UPDATE users SET email='demo@cevikoptik.com' WHERE id='u-admin'", "23505");     // UNIQUE
  await rejects("INSERT INTO favorites VALUES ('u-demo','olmayan-urun')", "23503");              // FOREIGN KEY
  await rejects("DELETE FROM categories WHERE id='gunes'", "23503"); // RESTRICT
  await rejects("UPDATE products SET name=NULL WHERE id='ko-08'", "23502");                      // NOT NULL
  await rejects("UPDATE product_images SET is_primary=TRUE WHERE product_id IN (SELECT product_id FROM product_images GROUP BY 1 HAVING COUNT(*)>1)", "23505"); // kısmi UNIQUE
});

dbTest("ölçü metni kolonlara ayrılır, uymayan etiket korunur", async ({ client, one }) => {
  await client.query("UPDATE products SET frame_size='50 - 20 - 140' WHERE id='ko-08'");
  const row = await one("SELECT frame_size, lens_width_mm::int a, bridge_length_mm::int b, temple_length_mm::int c FROM products WHERE id='ko-08'");
  assert.deepEqual(row, { frame_size: null, a: 50, b: 20, c: 140 });
  assert.equal((await one("SELECT size FROM product_catalog WHERE id='ko-08'")).size, "50-20-140");
  await client.query("UPDATE products SET frame_size='M' WHERE id='ko-08'");
  assert.equal((await one("SELECT size FROM product_catalog WHERE id='ko-08'")).size, "M");
});

dbTest("fonksiyonlar beklenen değeri verir", async ({ one, client }) => {
  const row = await one(`SELECT calculate_shipping_fee(2499.99)::int a, calculate_shipping_fee(2500)::int b,
    mask_email('ayse@ornek.com') e, mask_phone('0533 111 22 33') p, mask_name('Ayşe Nur Demir') n,
    mask_email('bozuk') x, mask_phone(NULL) y`);
  assert.deepEqual(row, { a: 89, b: 0, e: "a***@ornek.com", p: "*** *** ** 33", n: "A*** N*** D***", x: "***", y: null });
  const first = await one("SELECT resolve_district('Bursa',' Kestel ') id");
  assert.equal((await one("SELECT resolve_district('Bursa','Kestel') id")).id, first.id);
  const search = async (q) => (await client.query("SELECT product_id FROM search_products($1)", [q])).rows.map((r) => r.product_id);
  assert.ok((await search("kora ar")).includes("ko-08"));
  assert.ok((await search("solarra")).includes("so-21"), "yazım hatası bulunmalı");
  assert.deepEqual(await search("';:*&|!()"), []);
});

dbTest("place_order ve cancel_order: kapıda ödeme stoğu düşer, iptalde geri gelir", async ({ client, one, rejects }) => {
  const before = await fillCart(client, one, 2);
  const { p_order_id: id, p_total: total } = await one("CALL place_order('u-demo','a-1','Kapıda ödeme',NULL,NULL,NULL)");
  assert.equal(Number(total), Number(before.price) * 2 + (Number(before.price) * 2 >= 2500 ? 0 : 89));
  assert.equal((await variantOf(one)).stock_quantity, before.stock_quantity - 2);
  assert.equal((await one("SELECT quantity_delta q FROM inventory_movements WHERE order_id=$1", [id])).q, -2);
  await rejects("CALL place_order('u-demo','a-1','Kapıda ödeme',NULL,NULL,NULL)", "CV400"); // sepet boşaldı
  await client.query("CALL cancel_order($1,'u-admin')", [id]);
  await client.query("CALL cancel_order($1,'u-admin')", [id]); // ikinci çağrı etkisiz
  assert.equal((await variantOf(one)).stock_quantity, before.stock_quantity);
  await rejects("UPDATE orders SET status='kargo' WHERE id=$1", "CV409", [id]);
  await rejects("CALL cancel_order('CVK-24081','u-admin')", "CV409"); // ödenmiş
});

dbTest("kartlı sipariş stoğu ayırır, süresi dolunca bırakır", async ({ client, one, rejects }) => {
  const before = await fillCart(client, one, 1);
  const { p_order_id: id } = await one("CALL place_order('u-demo','a-1','Kart ile öde',NULL,NULL,NULL)");
  const held = await variantOf(one);
  assert.equal(held.stock_quantity, before.stock_quantity);
  assert.equal(held.reserved_quantity, before.reserved_quantity + 1);
  await client.query("UPDATE orders SET created_at=NOW()-INTERVAL '31 minutes' WHERE id=$1", [id]);
  assert.ok((await one("CALL release_expired_reservations(INTERVAL '30 minutes',NULL)")).p_released >= 1);
  assert.equal((await variantOf(one)).reserved_quantity, before.reserved_quantity);
  await fillCart(client, one, 9999);
  await rejects("CALL place_order('u-demo','a-1','Kapıda ödeme',NULL,NULL,NULL)", "CV409");
});

dbTest("roller yalnızca kendi yetkisini kullanır", async ({ client, one, rejects }) => {
  const DENIED = "42501";
  await client.query("SET LOCAL ROLE cevik_rapor");
  await client.query("SELECT * FROM v_monthly_sales");
  await client.query("SELECT * FROM v_brand_sales");
  await client.query("SELECT * FROM top_selling_products(CURRENT_DATE-30, CURRENT_DATE, 5)");
  await rejects("SELECT * FROM users", DENIED);
  await rejects("SELECT * FROM orders", DENIED);
  await rejects("SELECT * FROM v_customers_masked", DENIED);

  await client.query("SET LOCAL ROLE cevik_destek");
  const demo = await one("SELECT * FROM v_customers_masked WHERE user_id='u-demo'");
  assert.equal(demo.email_masked, "d***@cevikoptik.com");
  assert.equal(demo.name_masked, "A*** D***");
  await client.query("SELECT id,topic,message,status FROM contact_messages");
  await rejects("SELECT email FROM contact_messages", DENIED);
  await rejects("UPDATE contact_messages SET message='x'", DENIED);
  await rejects("SELECT email FROM users", DENIED);
  await rejects("CALL cancel_order('CVK-25190','u-admin')", DENIED);

  await client.query("SET LOCAL ROLE cevik_app");
  await client.query("SELECT password_hash FROM users WHERE id='u-demo'");
  await rejects("DELETE FROM users WHERE id='u-demo'", DENIED);
  await rejects("DELETE FROM orders", DENIED);
  await rejects("UPDATE audit_logs SET action='x'", DENIED);
  await rejects("DROP TABLE reviews", DENIED);
  await rejects("CREATE TABLE sizma (id int)", DENIED);
});

dbTest("satış özeti iptal ve ödenmemiş kartlı siparişi saymaz", async ({ client, one }) => {
  const revenue = async () => {
    await client.query("REFRESH MATERIALIZED VIEW mv_daily_sales");
    return Number((await one("SELECT COALESCE(SUM(revenue),0) r FROM mv_daily_sales")).r);
  };
  const start = await revenue();
  await fillCart(client, one, 1);
  await client.query("CALL place_order('u-demo','a-1','Kart ile öde',NULL,NULL,NULL)");
  assert.equal(await revenue(), start);
  await fillCart(client, one, 1);
  const { p_order_id: id, p_total: total } = await one("CALL place_order('u-demo','a-1','Kapıda ödeme',NULL,NULL,NULL)");
  assert.equal(await revenue(), start + Number(total));
  await client.query("CALL cancel_order($1,'u-admin')", [id]);
  assert.equal(await revenue(), start);
});
