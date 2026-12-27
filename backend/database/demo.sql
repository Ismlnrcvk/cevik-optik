-- =====================================================================
-- Proje sunumu için gösterim sorguları (psql veya Adminer'da bölüm bölüm çalıştırın).
-- Veri değiştiren bölümler BEGIN ... ROLLBACK içindedir; kalıcı değişiklik yapmaz.
-- Adminer'da bir bölümü TEK SEFERDE yapıştırın: SET ROLE ve BEGIN yalnızca o çalıştırmada geçerlidir.
-- =====================================================================

-- 1) VARLIKLAR VE KISITLAR ------------------------------------------------
SELECT table_name FROM information_schema.tables
WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY 1;

SELECT CASE contype WHEN 'p' THEN 'PRIMARY KEY' WHEN 'f' THEN 'FOREIGN KEY'
                    WHEN 'u' THEN 'UNIQUE' WHEN 'c' THEN 'CHECK' END AS tur, COUNT(*) AS adet
FROM pg_constraint
WHERE connamespace = 'public'::regnamespace AND contype IN ('p', 'f', 'u', 'c')
GROUP BY 1 ORDER BY 1;

-- Her biri HATA vermelidir (tek tek çalıştırın):
UPDATE products SET price = -1 WHERE id = 'ko-08';                      -- CHECK
UPDATE users SET email = 'demo@cevikoptik.com' WHERE id = 'u-admin';    -- UNIQUE
INSERT INTO favorites (user_id, product_id) VALUES ('u-demo', 'yok');   -- FOREIGN KEY
DELETE FROM categories WHERE id = 'gunes';                              -- ON DELETE RESTRICT
UPDATE products SET name = NULL WHERE id = 'ko-08';                     -- NOT NULL

-- 2) VIEW'LAR ---------------------------------------------------------------
SELECT id, name, brand, shape, size, price, stock, tags FROM product_catalog LIMIT 5;
SELECT * FROM v_low_stock ORDER BY available LIMIT 5;
SELECT * FROM v_brand_sales ORDER BY revenue DESC;
SELECT * FROM v_category_sales ORDER BY revenue DESC;
SELECT * FROM v_monthly_sales ORDER BY month;

-- 3) KULLANICI TANIMLI FONKSİYONLAR -----------------------------------------
SELECT calculate_shipping_fee(1500) AS kargo_1500, calculate_shipping_fee(3000) AS kargo_3000;
SELECT mask_email('ayse@ornek.com'), mask_phone('0533 111 22 33'), mask_name('Ayşe Demir');
SELECT * FROM top_selling_products(CURRENT_DATE - 365, CURRENT_DATE, 5);
SELECT s.score, p.name FROM search_products('solarra') s JOIN products p ON p.id = s.product_id; -- yazım hatalı

-- 4) STORED PROCEDURE'LER ---------------------------------------------------
BEGIN;
DELETE FROM cart_items WHERE cart_id = (SELECT id FROM carts WHERE user_id = 'u-demo');
INSERT INTO cart_items (cart_id, variant_id, quantity)
  SELECT c.id, (SELECT id FROM product_variants WHERE product_id = 'so-21' AND is_default), 2
  FROM carts c WHERE c.user_id = 'u-demo';
SELECT stock_quantity AS once FROM product_variants WHERE product_id = 'so-21' AND is_default;
CALL place_order('u-demo', 'a-1', 'Kapıda ödeme', NULL, NULL, NULL);       -- sipariş no ve tutar döner
SELECT stock_quantity AS siparis_sonrasi FROM product_variants WHERE product_id = 'so-21' AND is_default;
DO $$
DECLARE v_order_id TEXT := (SELECT id FROM orders WHERE user_id = 'u-demo' ORDER BY created_at DESC LIMIT 1);
BEGIN
  CALL cancel_order(v_order_id, 'u-admin');
END $$;
SELECT stock_quantity AS iptal_sonrasi FROM product_variants WHERE product_id = 'so-21' AND is_default;
SELECT movement_type, quantity_delta, stock_after, note FROM inventory_movements ORDER BY id DESC LIMIT 2;
ROLLBACK;

-- 5) YETKİLENDİRME VE MASKELEME ---------------------------------------------
SET ROLE cevik_destek;
SELECT * FROM v_customers_masked LIMIT 5;      -- çalışır: maskeli
SELECT name, email, phone FROM users;          -- HATA: permission denied
SELECT email FROM contact_messages;            -- HATA: kolon yetkisi yok
RESET ROLE;

SET ROLE cevik_rapor;
SELECT * FROM v_monthly_sales ORDER BY month;  -- çalışır
SELECT * FROM v_customers_masked;              -- HATA: maskeli liste bile kapalı
RESET ROLE;

-- WHERE FALSE: yetki yine denetlenir ama rol ayarlanmamış olsa bile hiçbir satır etkilenmez.
SET ROLE cevik_app;
DELETE FROM orders WHERE FALSE;                -- HATA: uygulama sipariş silemez
UPDATE audit_logs SET action = 'x' WHERE FALSE; -- HATA: denetim kaydı değiştirilemez
CREATE TABLE izinsiz (id INT);                 -- HATA: şema değiştiremez
RESET ROLE;

-- 6) PERFORMANS -------------------------------------------------------------
-- Az satırda PostgreSQL tabloyu doğrudan taramayı seçebilir; indeksi görmek için kapatılır.
BEGIN;
SET LOCAL enable_seqscan = off;
EXPLAIN ANALYZE SELECT * FROM orders WHERE user_id = 'u-demo' ORDER BY created_at DESC;
EXPLAIN ANALYZE SELECT id FROM orders
  WHERE payment_method = 'Kart ile öde' AND payment_status = 'pending' AND created_at < NOW();
ROLLBACK;
