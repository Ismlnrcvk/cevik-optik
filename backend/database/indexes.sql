-- =====================================================================
-- Çevik Optik — 4/5: Sorgu performansı
-- PostgreSQL yabancı anahtarlara otomatik indeks AÇMAZ; JOIN ve silme
-- işlemlerinde taranan FK kolonları burada indekslenir.
-- (PRIMARY KEY ve UNIQUE kısıtlarının indeksleri kendiliğinden vardır.)
-- =====================================================================
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Yabancı anahtar indeksleri
CREATE INDEX IF NOT EXISTS auth_sessions_user_idx ON auth_sessions(user_id);
CREATE INDEX IF NOT EXISTS products_category_idx ON products(category_id);
CREATE INDEX IF NOT EXISTS products_brand_idx ON products(brand_id);
CREATE INDEX IF NOT EXISTS products_campaign_idx ON products(campaign_id);
CREATE INDEX IF NOT EXISTS products_frame_shape_idx ON products(frame_shape_id);
CREATE INDEX IF NOT EXISTS product_variants_frame_color_idx ON product_variants(frame_color_id);
CREATE INDEX IF NOT EXISTS product_tags_tag_idx ON product_tags(tag_id);
CREATE INDEX IF NOT EXISTS addresses_user_idx ON addresses(user_id);
CREATE INDEX IF NOT EXISTS addresses_district_idx ON addresses(district_id);
CREATE INDEX IF NOT EXISTS cart_items_variant_idx ON cart_items(variant_id);
CREATE INDEX IF NOT EXISTS favorites_product_idx ON favorites(product_id);
CREATE INDEX IF NOT EXISTS order_items_product_idx ON order_items(product_id);
CREATE INDEX IF NOT EXISTS order_items_variant_idx ON order_items(variant_id);
CREATE INDEX IF NOT EXISTS payment_events_payment_idx ON payment_events(payment_id);
CREATE INDEX IF NOT EXISTS uploads_order_idx ON uploads(order_id);
CREATE INDEX IF NOT EXISTS inventory_movements_order_idx ON inventory_movements(order_id);

-- Bileşik indeksler: eşitlik kolonu önce, sıralama kolonu sonra
DROP INDEX IF EXISTS orders_user_idx; -- aşağıdaki bileşik indeks aynı işi de görür
CREATE INDEX IF NOT EXISTS orders_user_created_idx ON orders(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS payments_order_idx ON payments(order_id, created_at DESC);
CREATE INDEX IF NOT EXISTS uploads_user_idx ON uploads(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS uploads_product_idx ON uploads(product_id, created_at DESC);
CREATE INDEX IF NOT EXISTS legal_consents_user_idx ON legal_consents(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS inventory_movements_variant_idx ON inventory_movements(variant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS audit_logs_entity_idx ON audit_logs(entity_type, entity_id);
CREATE INDEX IF NOT EXISTS orders_status_idx ON orders(status);
CREATE INDEX IF NOT EXISTS orders_created_idx ON orders(created_at DESC);
CREATE INDEX IF NOT EXISTS shipments_tracking_idx ON shipments(tracking_number);

-- Kapsayan (covering) indeks: satış toplamları kalem tablosuna gitmeden, yalnızca indeksten okunur
DROP INDEX IF EXISTS order_items_order_idx;
CREATE INDEX IF NOT EXISTS order_items_order_cover_idx
  ON order_items(order_id) INCLUDE (sku, quantity, line_total, product_name);

-- Kısmi (partial) indeksler: yalnızca aranan küçük satır kümesi tutulur
CREATE INDEX IF NOT EXISTS orders_pending_card_idx ON orders(created_at)
  WHERE payment_method = 'Kart ile öde' AND payment_status = 'pending';
CREATE INDEX IF NOT EXISTS product_variants_low_stock_idx
  ON product_variants((stock_quantity - reserved_quantity)) WHERE is_active;

-- Arama: tam metin (GIN) + yazım hatasına dayanıklı üçlü harf (trigram) indeksi
CREATE INDEX IF NOT EXISTS products_search_idx
  ON products USING GIN (to_tsvector('simple', COALESCE(name, '') || ' ' || COALESCE(description, '') || ' ' || COALESCE(sku, '')));
CREATE INDEX IF NOT EXISTS products_name_trgm_idx ON products USING GIN (name gin_trgm_ops);

-- Artık gereksiz olanlar: UNIQUE(province_id,name) zaten kapsıyor / seçiciliği yok
DROP INDEX IF EXISTS districts_province_idx;
DROP INDEX IF EXISTS product_variants_stock_idx;
DROP INDEX IF EXISTS products_gender_idx;

-- Ürün arama: kelime başlangıcı (tam metin), yazım hatası (trigram) veya marka adı.
CREATE OR REPLACE FUNCTION search_products(p_query TEXT, p_limit INTEGER DEFAULT 6)
RETURNS TABLE (product_id TEXT, score REAL) AS $$
DECLARE
  v_text  TEXT := BTRIM(REGEXP_REPLACE(COALESCE(p_query, ''), '[^[:alnum:]]+', ' ', 'g'));
  v_query TSQUERY;
BEGIN
  IF LENGTH(v_text) < 2 THEN RETURN; END IF;
  v_query := to_tsquery('simple', REPLACE(v_text, ' ', ':* & ') || ':*');
  RETURN QUERY
  WITH matches AS (
    SELECT p.id FROM products p
      WHERE to_tsvector('simple', COALESCE(p.name, '') || ' ' || COALESCE(p.description, '') || ' ' || COALESCE(p.sku, '')) @@ v_query
    UNION
    SELECT p.id FROM products p WHERE v_text <% p.name
    UNION
    SELECT p.id FROM products p JOIN brands b ON b.id = p.brand_id
      WHERE b.name ILIKE '%' || v_text || '%'
  )
  SELECT p.id, word_similarity(v_text, p.name)
  FROM matches m JOIN products p ON p.id = m.id
  WHERE p.is_active
  ORDER BY 2 DESC, p.featured DESC, p.name
  LIMIT LEAST(GREATEST(p_limit, 1), 50);
END;
$$ LANGUAGE plpgsql STABLE;

ANALYZE;
