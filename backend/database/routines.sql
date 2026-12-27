-- =====================================================================
-- Çevik Optik — 2/5: Fonksiyonlar, trigger'lar ve stored procedure'ler
--
-- İş kuralı hataları özel SQLSTATE kodlarıyla fırlatılır; API bunları HTTP
-- durum koduna çevirir:  CV400 -> 400,  CV404 -> 404,  CV409 -> 409
-- =====================================================================

-- ---------------------------------------------------------------------
-- A) Kullanıcı tanımlı fonksiyonlar
-- ---------------------------------------------------------------------

-- Kargo ücreti: 2.500 TL ve üzeri ücretsiz, altında 89 TL.
CREATE OR REPLACE FUNCTION calculate_shipping_fee(p_subtotal NUMERIC)
RETURNS NUMERIC AS $$
  SELECT CASE WHEN p_subtotal >= 2500 THEN 0 ELSE 89 END::NUMERIC(12,2);
$$ LANGUAGE sql IMMUTABLE;

-- Hangi sipariş "satış" sayılır? Bütün satış raporları bu tek tanımı kullanır.
-- İptaller ve ödemesi gelmemiş kart/havale siparişleri ciroya girmez;
-- kapıda ödeme siparişleri ödeme beklerken de satış sayılır.
CREATE OR REPLACE FUNCTION is_valid_sale(
  p_status order_status, p_payment_status TEXT, p_payment_method TEXT
) RETURNS BOOLEAN AS $$
  SELECT p_status <> 'iptal'
     AND (p_payment_status = 'paid'
          OR (p_payment_status = 'pending' AND p_payment_method = 'Kapıda ödeme'));
$$ LANGUAGE sql IMMUTABLE;

-- İl/ilçe adından ilçe anahtarını bulur, yoksa ekler (adres formu serbest metindir).
CREATE OR REPLACE FUNCTION resolve_district(p_city TEXT, p_district TEXT)
RETURNS BIGINT AS $$
DECLARE
  v_city     TEXT := COALESCE(NULLIF(BTRIM(p_city), ''), 'Belirtilmemiş');
  v_district TEXT := COALESCE(NULLIF(BTRIM(p_district), ''), 'Merkez');
  v_province_id BIGINT;
  v_district_id BIGINT;
BEGIN
  SELECT d.id INTO v_district_id
  FROM districts d JOIN provinces p ON p.id = d.province_id
  WHERE p.name = v_city AND d.name = v_district;
  IF FOUND THEN RETURN v_district_id; END IF;

  INSERT INTO provinces (name) VALUES (v_city)
    ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name RETURNING id INTO v_province_id;
  INSERT INTO districts (province_id, name) VALUES (v_province_id, v_district)
    ON CONFLICT (province_id, name) DO UPDATE SET name = EXCLUDED.name RETURNING id INTO v_district_id;
  RETURN v_district_id;
END;
$$ LANGUAGE plpgsql;

-- Maskeleme fonksiyonları (security.sql'deki maskeli view'lar kullanır)
--   mask_email('ayse@ornek.com')  -> a***@ornek.com
--   mask_phone('0533 111 22 33')  -> *** *** ** 33
--   mask_name('Ayşe Demir')       -> A*** D***
CREATE OR REPLACE FUNCTION mask_email(p_email TEXT) RETURNS TEXT AS $$
  SELECT CASE WHEN POSITION('@' IN p_email) > 1
    THEN LEFT(p_email, 1) || '***' || SUBSTRING(p_email FROM POSITION('@' IN p_email))
    ELSE '***' END;
$$ LANGUAGE sql IMMUTABLE STRICT;

CREATE OR REPLACE FUNCTION mask_phone(p_phone TEXT) RETURNS TEXT AS $$
  SELECT CASE WHEN LENGTH(REGEXP_REPLACE(p_phone, '\D', '', 'g')) >= 7
    THEN '*** *** ** ' || RIGHT(REGEXP_REPLACE(p_phone, '\D', '', 'g'), 2)
    ELSE '***' END;
$$ LANGUAGE sql IMMUTABLE STRICT;

CREATE OR REPLACE FUNCTION mask_name(p_name TEXT) RETURNS TEXT AS $$
  SELECT COALESCE(STRING_AGG(LEFT(part, 1) || '***', ' ' ORDER BY ord), '***')
  FROM REGEXP_SPLIT_TO_TABLE(BTRIM(p_name), '\s+') WITH ORDINALITY AS t(part, ord)
  WHERE part <> '';
$$ LANGUAGE sql IMMUTABLE STRICT;

-- Tarih aralığında en çok satan ürünler (tablo döndüren fonksiyon).
-- SECURITY DEFINER: rapor rolü sipariş tablolarını okuyamadan yalnızca bu özeti alır.
CREATE OR REPLACE FUNCTION top_selling_products(p_from DATE, p_to DATE, p_limit INTEGER DEFAULT 10)
RETURNS TABLE (sku VARCHAR, product_name VARCHAR, units BIGINT, revenue NUMERIC) AS $$
  SELECT oi.sku, MAX(oi.product_name)::VARCHAR, SUM(oi.quantity)::BIGINT, SUM(oi.line_total)
  FROM orders o
  JOIN order_items oi ON oi.order_id = o.id
  WHERE o.created_at >= p_from::timestamp AT TIME ZONE 'Europe/Istanbul'
    AND o.created_at <  (p_to + 1)::timestamp AT TIME ZONE 'Europe/Istanbul'
    AND is_valid_sale(o.status, o.payment_status, o.payment_method)
  GROUP BY oi.sku
  ORDER BY SUM(oi.quantity) DESC, SUM(oi.line_total) DESC, oi.sku
  LIMIT LEAST(GREATEST(p_limit, 1), 100);
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp;

-- ---------------------------------------------------------------------
-- B) Trigger fonksiyonları
-- ---------------------------------------------------------------------

CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DO $$
DECLARE table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'users', 'categories', 'brands', 'campaigns', 'products',
    'product_variants', 'addresses', 'carts', 'cart_items', 'orders', 'reviews',
    'payments', 'shipments', 'implementation_phases'
  ]
  LOOP
    EXECUTE FORMAT('DROP TRIGGER IF EXISTS %I_updated_at ON %I', table_name, table_name);
    EXECUTE FORMAT(
      'CREATE TRIGGER %I_updated_at BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION set_updated_at()',
      table_name, table_name
    );
  END LOOP;
END $$;

-- '52-18-145' biçimindeki ölçü metnini cam/köprü/sap kolonlarına ayırır.
-- Böylece aynı bilgi hem metin hem sayı olarak iki kez tutulmaz.
CREATE OR REPLACE FUNCTION normalize_product_size()
RETURNS TRIGGER AS $$
DECLARE parts TEXT[];
BEGIN
  parts := REGEXP_MATCH(NEW.frame_size, '^\s*(\d{1,3})\s*-\s*(\d{1,3})\s*-\s*(\d{1,3})\s*$');
  IF parts IS NOT NULL THEN
    NEW.lens_width_mm    := NULLIF(parts[1]::NUMERIC, 0);
    NEW.bridge_length_mm := NULLIF(parts[2]::NUMERIC, 0);
    NEW.temple_length_mm := NULLIF(parts[3]::NUMERIC, 0);
    NEW.frame_size       := NULL;
  ELSE
    NEW.frame_size := NULLIF(BTRIM(NEW.frame_size), '');
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS products_normalize_size ON products;
CREATE TRIGGER products_normalize_size
  BEFORE INSERT OR UPDATE OF frame_size ON products
  FOR EACH ROW WHEN (NEW.frame_size IS NOT NULL)
  EXECUTE FUNCTION normalize_product_size();

-- Eski kayıtları aynı trigger ile ayrıştırır.
UPDATE products SET frame_size = frame_size WHERE frame_size IS NOT NULL;

-- İptal edilen siparişin stoğu iade edilmiştir; yeniden açılırsa stok bozulur.
CREATE OR REPLACE FUNCTION prevent_cancelled_order_reopen()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'İptal edilmiş sipariş yeniden açılamaz.' USING ERRCODE = 'CV409';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS orders_no_reopen ON orders;
CREATE TRIGGER orders_no_reopen
  BEFORE UPDATE OF status ON orders
  FOR EACH ROW WHEN (OLD.status = 'iptal' AND NEW.status <> 'iptal')
  EXECUTE FUNCTION prevent_cancelled_order_reopen();

-- ---------------------------------------------------------------------
-- C) Stored procedure'ler
-- ---------------------------------------------------------------------

-- Fiziksel stoğu değiştirir ve hareketi deftere yazar (ikisi ayrı yapılamaz).
CREATE OR REPLACE PROCEDURE record_stock_movement(
  p_variant_id BIGINT, p_order_id TEXT, p_type inventory_movement_type,
  p_delta INTEGER, p_note TEXT, p_actor TEXT
) AS $$
DECLARE v_stock INTEGER;
BEGIN
  UPDATE product_variants SET stock_quantity = stock_quantity + p_delta
    WHERE id = p_variant_id RETURNING stock_quantity INTO v_stock;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Ürün varyantı bulunamadı.' USING ERRCODE = 'CV404';
  END IF;
  INSERT INTO inventory_movements
    (variant_id, order_id, movement_type, quantity_delta, stock_after, note, created_by)
  VALUES (p_variant_id, p_order_id, p_type, p_delta, v_stock, p_note, p_actor);
END;
$$ LANGUAGE plpgsql;

-- Sepeti siparişe çevirir: adres ve reçete kontrolü, stok kilidi, tutar hesabı,
-- sipariş + kalemler, stok düşümü (kapıda ödeme) veya rezervasyon (kart), sepet temizliği.
CREATE OR REPLACE PROCEDURE place_order(
  p_user_id TEXT,
  p_address_id TEXT,
  p_payment_method TEXT,
  p_prescription_id UUID,
  INOUT p_order_id TEXT DEFAULT NULL,
  INOUT p_total NUMERIC DEFAULT NULL
) AS $$
DECLARE
  v_address  RECORD;
  v_item     RECORD;
  v_cart_id  UUID;
  v_subtotal NUMERIC(12,2) := 0;
  v_shipping NUMERIC(12,2);
BEGIN
  SELECT a.full_name, a.phone, a.address_line, d.name AS district, p.name AS city
    INTO v_address
    FROM addresses a
    JOIN districts d ON d.id = a.district_id
    JOIN provinces p ON p.id = d.province_id
    WHERE a.id = p_address_id AND a.user_id = p_user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Teslimat adresi bulunamadı.' USING ERRCODE = 'CV400';
  END IF;

  IF p_prescription_id IS NOT NULL THEN
    PERFORM 1 FROM uploads
      WHERE id = p_prescription_id AND user_id = p_user_id AND kind = 'prescription'
        AND status = 'ready' AND order_id IS NULL
      FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Seçilen reçete kullanılamıyor.' USING ERRCODE = 'CV400';
    END IF;
  END IF;

  -- Aynı kullanıcının eşzamanlı ikinci isteği burada bekler ve boş sepet görür.
  SELECT id INTO v_cart_id FROM carts WHERE user_id = p_user_id FOR UPDATE;

  -- Varyantlar id sırasıyla kilitlenir: eşzamanlı siparişler birbirini kilitlemez.
  FOR v_item IN
    SELECT p.name, p.price, ci.quantity, v.stock_quantity - v.reserved_quantity AS available
    FROM cart_items ci
    JOIN product_variants v ON v.id = ci.variant_id
    JOIN products p ON p.id = v.product_id
    WHERE ci.cart_id = v_cart_id
    ORDER BY v.id
    FOR UPDATE OF v
  LOOP
    IF v_item.quantity > v_item.available THEN
      RAISE EXCEPTION '% için yeterli stok yok.', v_item.name USING ERRCODE = 'CV409';
    END IF;
    v_subtotal := v_subtotal + v_item.price * v_item.quantity;
  END LOOP;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Sepetiniz boş.' USING ERRCODE = 'CV400';
  END IF;

  v_shipping := calculate_shipping_fee(v_subtotal);
  p_total    := v_subtotal + v_shipping;
  p_order_id := 'CVK-' || RIGHT(FLOOR(EXTRACT(EPOCH FROM CLOCK_TIMESTAMP()) * 1000)::BIGINT::TEXT, 8)
                || '-' || UPPER(SUBSTRING(REPLACE(gen_random_uuid()::TEXT, '-', '') FOR 4));

  INSERT INTO orders
    (id, user_id, subtotal, shipping_amount, total, payment_method,
     shipping_full_name, shipping_phone, shipping_city, shipping_district, shipping_address)
  VALUES
    (p_order_id, p_user_id, v_subtotal, v_shipping, p_total, p_payment_method,
     v_address.full_name, v_address.phone, v_address.city, v_address.district,
     FORMAT('%s, %s, %s / %s', v_address.full_name, v_address.address_line,
            v_address.district, v_address.city));

  -- Ad, SKU ve fiyat bilerek kopyalanır: sipariş, satış anındaki değerleri belgeler.
  INSERT INTO order_items
    (order_id, product_id, variant_id, sku, product_name, brand_name, color, image_url, unit_price, quantity)
  SELECT p_order_id, c.product_id, c.variant_id, c.sku, c.name, c.brand, c.color, c.image, c.price, c.quantity
  FROM v_cart_details c WHERE c.cart_id = v_cart_id ORDER BY c.variant_id;

  IF p_payment_method = 'Kart ile öde' THEN
    UPDATE product_variants v SET reserved_quantity = v.reserved_quantity + ci.quantity
      FROM cart_items ci WHERE ci.cart_id = v_cart_id AND ci.variant_id = v.id;
  ELSE
    FOR v_item IN SELECT variant_id, quantity FROM cart_items WHERE cart_id = v_cart_id ORDER BY variant_id
    LOOP
      CALL record_stock_movement(v_item.variant_id, p_order_id, 'sale', -v_item.quantity, 'Online sipariş', p_user_id);
    END LOOP;
  END IF;

  IF p_prescription_id IS NOT NULL THEN
    UPDATE uploads SET order_id = p_order_id WHERE id = p_prescription_id;
  END IF;
  DELETE FROM cart_items WHERE cart_id = v_cart_id;
END;
$$ LANGUAGE plpgsql;

-- Siparişi iptal eder; rezervasyonu bırakır veya düşülen stoğu geri ekler.
CREATE OR REPLACE PROCEDURE cancel_order(p_order_id TEXT, p_actor TEXT) AS $$
DECLARE
  v_order RECORD;
  v_item  RECORD;
BEGIN
  SELECT status, payment_status, payment_method INTO v_order
    FROM orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Sipariş bulunamadı.' USING ERRCODE = 'CV404';
  END IF;
  IF v_order.status = 'iptal' THEN RETURN; END IF; -- ikinci çağrı stoğu tekrar artırmaz
  IF v_order.payment_status = 'paid' THEN
    RAISE EXCEPTION 'Ödenmiş siparişi iptal etmek için önce İyzico iadesi yapın.' USING ERRCODE = 'CV409';
  END IF;

  FOR v_item IN
    SELECT v.id AS variant_id, oi.quantity
    FROM order_items oi JOIN product_variants v ON v.id = oi.variant_id
    WHERE oi.order_id = p_order_id ORDER BY v.id FOR UPDATE OF v
  LOOP
    IF v_order.payment_method <> 'Kart ile öde' THEN
      CALL record_stock_movement(v_item.variant_id, p_order_id, 'return', v_item.quantity, 'Sipariş iptali', p_actor);
    ELSIF v_order.payment_status = 'pending' THEN
      UPDATE product_variants SET reserved_quantity = GREATEST(0, reserved_quantity - v_item.quantity)
        WHERE id = v_item.variant_id;
    END IF;
  END LOOP;

  UPDATE orders SET status = 'iptal' WHERE id = p_order_id;
END;
$$ LANGUAGE plpgsql;

-- Süresi dolan kart ödemelerinin stok rezervasyonunu kaldırır (zamanlanmış iş çağırır).
CREATE OR REPLACE PROCEDURE release_expired_reservations(
  p_older_than INTERVAL DEFAULT INTERVAL '30 minutes',
  INOUT p_released INTEGER DEFAULT 0
) AS $$
DECLARE
  v_order_ids TEXT[];
  v_item RECORD;
BEGIN
  SELECT ARRAY_AGG(id) INTO v_order_ids FROM (
    SELECT o.id FROM orders o
    WHERE o.payment_method = 'Kart ile öde' AND o.payment_status = 'pending' AND o.status <> 'iptal'
      AND o.created_at < NOW() - p_older_than
      AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.order_id = o.id AND p.status = 'processing')
    ORDER BY o.created_at
    LIMIT 50
    FOR UPDATE SKIP LOCKED
  ) expired;
  p_released := COALESCE(CARDINALITY(v_order_ids), 0);
  IF p_released = 0 THEN RETURN; END IF;

  FOR v_item IN
    SELECT variant_id, SUM(quantity)::INTEGER AS quantity
    FROM order_items WHERE order_id = ANY(v_order_ids) AND variant_id IS NOT NULL
    GROUP BY variant_id ORDER BY variant_id
  LOOP
    UPDATE product_variants SET reserved_quantity = GREATEST(0, reserved_quantity - v_item.quantity)
      WHERE id = v_item.variant_id;
  END LOOP;
  UPDATE orders SET payment_status = 'failed' WHERE id = ANY(v_order_ids);
  UPDATE payments SET status = 'failed', failure_reason = 'Ödeme süresi doldu.'
    WHERE order_id = ANY(v_order_ids) AND status IN ('pending', 'processing');
END;
$$ LANGUAGE plpgsql;

-- Ürünün etiketlerini ve öne çıkan özelliklerini verilen listelerle eşitler.
CREATE OR REPLACE PROCEDURE set_product_attributes(p_product_id TEXT, p_tags TEXT[], p_highlights TEXT[]) AS $$
BEGIN
  INSERT INTO tags (name)
    SELECT DISTINCT LEFT(BTRIM(t), 60) FROM UNNEST(p_tags) t WHERE BTRIM(t) <> ''
    ON CONFLICT (name) DO NOTHING;
  DELETE FROM product_tags WHERE product_id = p_product_id;
  INSERT INTO product_tags (product_id, tag_id)
    SELECT p_product_id, g.id FROM tags g
    WHERE g.name IN (SELECT LEFT(BTRIM(t), 60) FROM UNNEST(p_tags) t);

  DELETE FROM product_highlights WHERE product_id = p_product_id;
  INSERT INTO product_highlights (product_id, sort_order, body)
    SELECT p_product_id, ROW_NUMBER() OVER (ORDER BY ord), LEFT(BTRIM(h), 240)
    FROM UNNEST(p_highlights) WITH ORDINALITY AS x(h, ord) WHERE BTRIM(h) <> '';
END;
$$ LANGUAGE plpgsql;
