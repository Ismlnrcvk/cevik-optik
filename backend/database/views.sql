-- =====================================================================
-- Çevik Optik — 3/5: View'lar
-- =====================================================================

-- 1) Vitrin kataloğu: normalleştirilmiş ürün tablolarını tek satırda toplar.
CREATE VIEW product_catalog AS
SELECT
  p.id,
  p.sku,
  p.name,
  p.slug,
  b.name AS brand,
  p.category_id AS category,
  p.campaign_id AS campaign,
  p.gender,
  s.name AS shape,
  p.material,
  COALESCE(p.frame_size, NULLIF(CONCAT_WS('-',
    TRIM_SCALE(p.lens_width_mm), TRIM_SCALE(p.bridge_length_mm), TRIM_SCALE(p.temple_length_mm)), '')) AS size,
  p.bridge_length_mm,
  p.temple_length_mm,
  p.lens_width_mm,
  p.description,
  p.price,
  p.old_price,
  p.rating,
  p.review_count AS reviews,
  p.featured,
  COALESCE(t.tags, '[]'::jsonb) AS tags,
  COALESCE(h.highlights, '[]'::jsonb) AS highlights,
  COALESCE(v.stock, 0)::INTEGER AS stock,
  COALESCE(v.colors, '[]'::jsonb) AS colors,
  COALESCE(v.color, '') AS color,
  COALESCE(i.image, '') AS image,
  COALESCE(i.gallery, '[]'::jsonb) AS gallery
FROM products p
JOIN frame_shapes s ON s.id = p.frame_shape_id
LEFT JOIN brands b ON b.id = p.brand_id
LEFT JOIN LATERAL (
  SELECT
    SUM(pv.stock_quantity - pv.reserved_quantity) AS stock,
    JSONB_AGG(fc.name ORDER BY pv.is_default DESC, pv.id) AS colors,
    (ARRAY_AGG(fc.name ORDER BY pv.is_default DESC, pv.id))[1] AS color
  FROM product_variants pv
  JOIN frame_colors fc ON fc.id = pv.frame_color_id
  WHERE pv.product_id = p.id AND pv.is_active = TRUE
) v ON TRUE
LEFT JOIN LATERAL (
  SELECT
    (ARRAY_AGG(pi.url ORDER BY pi.is_primary DESC, pi.sort_order, pi.id))[1] AS image,
    JSONB_AGG(pi.url ORDER BY pi.is_primary DESC, pi.sort_order, pi.id) AS gallery
  FROM product_images pi
  WHERE pi.product_id = p.id
) i ON TRUE
LEFT JOIN LATERAL (
  SELECT JSONB_AGG(g.name ORDER BY g.name) AS tags
  FROM product_tags pt JOIN tags g ON g.id = pt.tag_id
  WHERE pt.product_id = p.id
) t ON TRUE
LEFT JOIN LATERAL (
  SELECT JSONB_AGG(ph.body ORDER BY ph.sort_order) AS highlights
  FROM product_highlights ph
  WHERE ph.product_id = p.id
) h ON TRUE
WHERE p.is_active = TRUE;

-- 2) Adres + ilçe + il
CREATE VIEW v_address_details AS
SELECT a.id, a.user_id, a.title, a.full_name, a.phone, p.name AS city, d.name AS district,
       a.address_line, a.postal_code, a.is_default, a.created_at
FROM addresses a
JOIN districts d ON d.id = a.district_id
JOIN provinces p ON p.id = d.province_id;

-- 3) Sepet kalemleri: ürün, renk, güncel fiyat ve ana görsel
CREATE VIEW v_cart_details AS
SELECT c.user_id, ci.cart_id, ci.variant_id, p.id AS product_id, p.sku, p.name, b.name AS brand,
       fc.name AS color, p.price, ci.quantity, p.price * ci.quantity AS line_total,
       COALESCE(img.url, '') AS image, ci.created_at
FROM carts c
JOIN cart_items ci ON ci.cart_id = c.id
JOIN product_variants v ON v.id = ci.variant_id
JOIN frame_colors fc ON fc.id = v.frame_color_id
JOIN products p ON p.id = v.product_id
LEFT JOIN brands b ON b.id = p.brand_id
LEFT JOIN LATERAL (
  SELECT pi.url FROM product_images pi WHERE pi.product_id = p.id
  ORDER BY pi.is_primary DESC, pi.sort_order, pi.id LIMIT 1
) img ON TRUE;

-- 4) Sipariş özeti: son ödeme ve bağlı reçete ile birlikte
CREATE VIEW v_order_summary AS
SELECT o.*, pay.id AS payment_id, pre.id AS prescription_upload_id
FROM orders o
LEFT JOIN LATERAL (
  SELECT p.id FROM payments p WHERE p.order_id = o.id ORDER BY p.created_at DESC LIMIT 1
) pay ON TRUE
LEFT JOIN LATERAL (
  SELECT u.id FROM uploads u WHERE u.order_id = o.id AND u.kind = 'prescription'
  ORDER BY u.created_at DESC LIMIT 1
) pre ON TRUE;

-- 5) Kritik stok: satılabilir adedi 5 ve altındaki varyantlar
CREATE VIEW v_low_stock AS
SELECT v.id AS variant_id, p.sku, p.name AS product_name, b.name AS brand, fc.name AS color,
       v.stock_quantity, v.reserved_quantity, v.stock_quantity - v.reserved_quantity AS available
FROM product_variants v
JOIN products p ON p.id = v.product_id
JOIN frame_colors fc ON fc.id = v.frame_color_id
LEFT JOIN brands b ON b.id = p.brand_id
WHERE v.is_active AND p.is_active AND v.stock_quantity - v.reserved_quantity <= 5;

-- 6) Marka bazında satış (satış yapmayan markalar da listelenir)
CREATE VIEW v_brand_sales AS
SELECT b.id AS brand_id, b.name AS brand,
       COUNT(DISTINCT s.order_id) AS orders,
       COALESCE(SUM(s.quantity), 0)::BIGINT AS units,
       COALESCE(SUM(s.line_total), 0) AS revenue
FROM brands b
LEFT JOIN (
  SELECT p.brand_id, oi.order_id, oi.quantity, oi.line_total
  FROM order_items oi
  JOIN products p ON p.id = oi.product_id
  JOIN orders o ON o.id = oi.order_id
  WHERE is_valid_sale(o.status, o.payment_status, o.payment_method)
) s ON s.brand_id = b.id
GROUP BY b.id;

-- 7) Kategori bazında satış
CREATE VIEW v_category_sales AS
SELECT c.id AS category_id, c.name AS category,
       COUNT(DISTINCT s.order_id) AS orders,
       COALESCE(SUM(s.quantity), 0)::BIGINT AS units,
       COALESCE(SUM(s.line_total), 0) AS revenue
FROM categories c
LEFT JOIN (
  SELECT p.category_id, oi.order_id, oi.quantity, oi.line_total
  FROM order_items oi
  JOIN products p ON p.id = oi.product_id
  JOIN orders o ON o.id = oi.order_id
  WHERE is_valid_sale(o.status, o.payment_status, o.payment_method)
) s ON s.category_id = c.id
GROUP BY c.id;

-- 8) Maskeli müşteri listesi (KVKK): açık e-posta, telefon veya ad içermez.
--    security_barrier: sorgudaki koşullar maskelenmemiş satırları sızdıramaz.
CREATE VIEW v_customers_masked WITH (security_barrier = true) AS
SELECT u.id AS user_id, mask_name(u.name) AS name_masked, mask_email(u.email) AS email_masked,
       mask_phone(u.phone) AS phone_masked, u.role, u.is_active, u.created_at,
       COALESCE(s.orders, 0)::INTEGER AS order_count, COALESCE(s.spent, 0) AS total_spent
FROM users u
LEFT JOIN (
  SELECT user_id, COUNT(*) AS orders, SUM(total) AS spent FROM orders
  WHERE is_valid_sale(status, payment_status, payment_method)
  GROUP BY user_id
) s ON s.user_id = u.id;

-- 9) Maskeli sipariş listesi: destek ekibi durumu görür, açık adresi görmez.
CREATE VIEW v_orders_masked WITH (security_barrier = true) AS
SELECT o.id AS order_id, o.status, o.payment_status, o.payment_method, o.total,
       mask_name(o.shipping_full_name) AS customer_masked, mask_phone(o.shipping_phone) AS phone_masked,
       o.shipping_city, o.tracking_number, o.created_at
FROM orders o;

-- 10) Günlük satış özeti (materialized): rapor her açılışta bütün siparişleri taramaz.
--     refresh_sales_summary() ile yenilenir.
CREATE MATERIALIZED VIEW mv_daily_sales AS
SELECT (o.created_at AT TIME ZONE 'Europe/Istanbul')::DATE AS sale_date,
       COUNT(*)::INTEGER AS orders,
       SUM(i.units)::INTEGER AS units,
       SUM(o.subtotal) AS product_revenue,
       SUM(o.total) AS revenue
FROM orders o
JOIN (SELECT order_id, SUM(quantity) AS units FROM order_items GROUP BY order_id) i ON i.order_id = o.id
WHERE is_valid_sale(o.status, o.payment_status, o.payment_method)
GROUP BY 1;
CREATE UNIQUE INDEX mv_daily_sales_date_uq ON mv_daily_sales(sale_date); -- CONCURRENTLY yenileme için şart

-- 11) Aylık satış ve bir önceki aya göre değişim (pencere fonksiyonu)
CREATE VIEW v_monthly_sales AS
SELECT month, orders, units, revenue,
       ROUND(100 * (revenue - LAG(revenue) OVER (ORDER BY month))
             / NULLIF(LAG(revenue) OVER (ORDER BY month), 0), 1) AS change_percent
FROM (
  SELECT DATE_TRUNC('month', sale_date)::DATE AS month,
         SUM(orders)::INTEGER AS orders, SUM(units)::INTEGER AS units, SUM(revenue) AS revenue
  FROM mv_daily_sales GROUP BY 1
) m;

-- Materialized view'ı yalnızca sahibi yenileyebilir; SECURITY DEFINER sayesinde
-- uygulama rolü tablo sahibi olmadan bu tek işlemi yapabilir.
CREATE OR REPLACE PROCEDURE refresh_sales_summary()
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  REFRESH MATERIALIZED VIEW CONCURRENTLY mv_daily_sales;
END;
$$;
