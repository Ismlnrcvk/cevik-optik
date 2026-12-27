-- =====================================================================
-- Çevik Optik — 1/5: Tablolar, anahtarlar, kısıtlar (PostgreSQL 15+)
--
-- Kurulum sırası (npm run db:migrate bu sırayla, TEK transaction içinde uygular):
--   schema.sql      tablolar, birincil/yabancı anahtarlar, kısıtlar
--   routines.sql    kullanıcı tanımlı fonksiyonlar, trigger'lar, stored procedure'ler
--   views.sql       view'lar ve materialized view
--   indexes.sql     sorgu performansı için indeksler
--   security.sql    roller, yetkiler, maskeleme erişimi
-- Bütün dosyalar tekrar çalıştırılabilir; mevcut veriler korunur.
-- =====================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- View'lar kolonlara bağlı olduğu için tablo değişikliğinden önce kaldırılır,
-- views.sql içinde yeniden oluşturulur. (View veri tutmaz, kayıp olmaz.)
DROP VIEW IF EXISTS v_monthly_sales, v_brand_sales, v_category_sales, v_low_stock,
  v_orders_masked, v_customers_masked, v_order_summary, v_cart_details,
  v_address_details, product_catalog;
DROP MATERIALIZED VIEW IF EXISTS mv_daily_sales;

DO $$ BEGIN
  CREATE TYPE user_role AS ENUM ('customer', 'admin');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE order_status AS ENUM ('hazirlaniyor', 'kargo', 'teslim', 'iptal');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE inventory_movement_type AS ENUM ('seed', 'sale', 'return', 'adjustment', 'restock');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  name VARCHAR(140) NOT NULL,
  email VARCHAR(254) NOT NULL,
  password_hash TEXT NOT NULL,
  phone VARCHAR(30),
  role user_role NOT NULL DEFAULT 'customer',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  email_verified_at TIMESTAMPTZ,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT users_email_normalized CHECK (email = LOWER(TRIM(email)))
);
CREATE UNIQUE INDEX IF NOT EXISTS users_email_uq ON users (LOWER(email));

UPDATE users SET role = 'admin' WHERE role::text = 'manager';
DO $$ BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_enum e
    JOIN pg_type t ON t.oid = e.enumtypid
    WHERE t.typname = 'user_role' AND e.enumlabel = 'manager'
  ) THEN
    ALTER TABLE users ALTER COLUMN role DROP DEFAULT;
    ALTER TABLE users ALTER COLUMN role TYPE TEXT USING role::text;
    DROP TYPE user_role;
    CREATE TYPE user_role AS ENUM ('customer', 'admin');
    ALTER TABLE users ALTER COLUMN role TYPE user_role USING role::user_role;
    ALTER TABLE users ALTER COLUMN role SET DEFAULT 'customer';
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS auth_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_jti UUID NOT NULL UNIQUE,
  user_agent TEXT,
  ip_address INET,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS categories (
  id TEXT PRIMARY KEY,
  name VARCHAR(100) NOT NULL UNIQUE,
  slug VARCHAR(120) NOT NULL UNIQUE,
  description TEXT,
  icon VARCHAR(50),
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS brands (
  id BIGSERIAL PRIMARY KEY,
  name VARCHAR(120) NOT NULL UNIQUE,
  slug VARCHAR(140) NOT NULL UNIQUE,
  description TEXT,
  logo_url TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS provinces (
  id BIGSERIAL PRIMARY KEY,
  name VARCHAR(80) NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS districts (
  id BIGSERIAL PRIMARY KEY,
  province_id BIGINT NOT NULL REFERENCES provinces(id) ON DELETE RESTRICT,
  name VARCHAR(100) NOT NULL,
  UNIQUE(province_id, name)
);

CREATE TABLE IF NOT EXISTS frame_colors (
  id BIGSERIAL PRIMARY KEY,
  name VARCHAR(80) NOT NULL UNIQUE,
  hex_code VARCHAR(7),
  CHECK (hex_code IS NULL OR hex_code ~ '^#[0-9A-Fa-f]{6}$')
);

CREATE TABLE IF NOT EXISTS lens_colors (
  id BIGSERIAL PRIMARY KEY,
  name VARCHAR(80) NOT NULL UNIQUE,
  hex_code VARCHAR(7),
  CHECK (hex_code IS NULL OR hex_code ~ '^#[0-9A-Fa-f]{6}$')
);

CREATE TABLE IF NOT EXISTS frame_shapes (
  id BIGSERIAL PRIMARY KEY,
  name VARCHAR(80) NOT NULL UNIQUE,
  slug VARCHAR(100) NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS lens_features (
  id BIGSERIAL PRIMARY KEY,
  name VARCHAR(120) NOT NULL UNIQUE,
  description TEXT
);

CREATE TABLE IF NOT EXISTS campaigns (
  id TEXT PRIMARY KEY,
  badge VARCHAR(80),
  title VARCHAR(180) NOT NULL,
  subtitle TEXT,
  cta VARCHAR(100),
  href TEXT,
  tone VARCHAR(30) NOT NULL DEFAULT 'sage',
  discount_percent NUMERIC(5,2) NOT NULL DEFAULT 0 CHECK (discount_percent BETWEEN 0 AND 100),
  starts_at TIMESTAMPTZ,
  ends_at TIMESTAMPTZ,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  sku VARCHAR(80) NOT NULL UNIQUE,
  name VARCHAR(180) NOT NULL,
  slug VARCHAR(200) NOT NULL UNIQUE,
  brand_id BIGINT REFERENCES brands(id) ON DELETE SET NULL,
  category_id TEXT NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
  campaign_id TEXT REFERENCES campaigns(id) ON DELETE SET NULL,
  frame_shape_id BIGINT NOT NULL REFERENCES frame_shapes(id) ON DELETE RESTRICT,
  gender VARCHAR(20) NOT NULL DEFAULT 'unisex'
    CHECK (gender IN ('unisex', 'kadin', 'erkek', 'cocuk')),
  material VARCHAR(100),
  frame_size VARCHAR(40), -- yalnızca '52-18-145' biçimine uymayan etiketler (ör. 'M'); bkz. normalize_product_size()
  bridge_length_mm NUMERIC(5,2) CHECK (bridge_length_mm IS NULL OR bridge_length_mm > 0),
  temple_length_mm NUMERIC(5,2) CHECK (temple_length_mm IS NULL OR temple_length_mm > 0),
  lens_width_mm NUMERIC(5,2) CHECK (lens_width_mm IS NULL OR lens_width_mm > 0),
  description TEXT,
  price NUMERIC(12,2) NOT NULL CHECK (price >= 0),
  old_price NUMERIC(12,2) CHECK (old_price IS NULL OR old_price >= price),
  rating NUMERIC(2,1) NOT NULL DEFAULT 0 CHECK (rating BETWEEN 0 AND 5),
  review_count INTEGER NOT NULL DEFAULT 0 CHECK (review_count >= 0),
  featured BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS product_variants (
  id BIGSERIAL PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  frame_color_id BIGINT NOT NULL REFERENCES frame_colors(id) ON DELETE RESTRICT,
  lens_color_id BIGINT REFERENCES lens_colors(id) ON DELETE SET NULL,
  barcode VARCHAR(80),
  stock_quantity INTEGER NOT NULL DEFAULT 0 CHECK (stock_quantity >= 0),
  reserved_quantity INTEGER NOT NULL DEFAULT 0 CHECK (reserved_quantity >= 0 AND reserved_quantity <= stock_quantity),
  price_override NUMERIC(12,2) CHECK (price_override IS NULL OR price_override >= 0),
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT product_variants_product_color_uq UNIQUE(product_id, frame_color_id)
);

CREATE TABLE IF NOT EXISTS product_lens_features (
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  lens_feature_id BIGINT NOT NULL REFERENCES lens_features(id) ON DELETE RESTRICT,
  PRIMARY KEY(product_id, lens_feature_id)
);

-- 1NF: ürün etiketleri ve öne çıkan özellikler JSON dizisi yerine ayrı satırlardır.
CREATE TABLE IF NOT EXISTS tags (
  id BIGSERIAL PRIMARY KEY,
  name VARCHAR(60) NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS product_tags (
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  tag_id BIGINT NOT NULL REFERENCES tags(id) ON DELETE RESTRICT,
  PRIMARY KEY(product_id, tag_id)
);

CREATE TABLE IF NOT EXISTS product_highlights (
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  sort_order SMALLINT NOT NULL CHECK (sort_order > 0),
  body VARCHAR(240) NOT NULL CHECK (body <> ''),
  PRIMARY KEY(product_id, sort_order)
);

CREATE TABLE IF NOT EXISTS product_images (
  id BIGSERIAL PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  alt_text VARCHAR(240),
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_primary BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(product_id, url)
);

CREATE TABLE IF NOT EXISTS addresses (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title VARCHAR(60) NOT NULL,
  full_name VARCHAR(140) NOT NULL,
  phone VARCHAR(30) NOT NULL,
  district_id BIGINT NOT NULL REFERENCES districts(id) ON DELETE RESTRICT, -- il bilgisi ilçeden gelir (3NF)
  address_line TEXT NOT NULL,
  postal_code VARCHAR(20),
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS addresses_one_default_per_user
  ON addresses(user_id) WHERE is_default = TRUE;

CREATE TABLE IF NOT EXISTS carts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS cart_items (
  id BIGSERIAL PRIMARY KEY,
  cart_id UUID NOT NULL REFERENCES carts(id) ON DELETE CASCADE,
  variant_id BIGINT NOT NULL REFERENCES product_variants(id) ON DELETE CASCADE,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(cart_id, variant_id)
);

CREATE TABLE IF NOT EXISTS favorites (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY(user_id, product_id)
);

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  status order_status NOT NULL DEFAULT 'hazirlaniyor',
  subtotal NUMERIC(12,2) NOT NULL CHECK (subtotal >= 0),
  shipping_amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (shipping_amount >= 0),
  total NUMERIC(12,2) NOT NULL CHECK (total >= 0),
  payment_method VARCHAR(80) NOT NULL,
  payment_status VARCHAR(30) NOT NULL DEFAULT 'pending'
    CHECK (payment_status IN ('pending', 'paid', 'failed', 'refunded')),
  shipping_full_name VARCHAR(140) NOT NULL,
  shipping_phone VARCHAR(30),
  shipping_city VARCHAR(80),
  shipping_district VARCHAR(100),
  shipping_address TEXT NOT NULL,
  tracking_number VARCHAR(100),
  customer_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS order_items (
  id BIGSERIAL PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id TEXT REFERENCES products(id) ON DELETE SET NULL,
  variant_id BIGINT REFERENCES product_variants(id) ON DELETE SET NULL,
  sku VARCHAR(80) NOT NULL,
  product_name VARCHAR(180) NOT NULL,
  brand_name VARCHAR(120),
  color VARCHAR(80),
  image_url TEXT,
  unit_price NUMERIC(12,2) NOT NULL CHECK (unit_price >= 0),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  line_total NUMERIC(12,2) GENERATED ALWAYS AS (unit_price * quantity) STORED
);

CREATE TABLE IF NOT EXISTS payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  provider VARCHAR(40) NOT NULL,
  provider_payment_id TEXT,
  checkout_token TEXT,
  status VARCHAR(30) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'processing', 'paid', 'failed', 'refunded', 'cancelled')),
  amount NUMERIC(12,2) NOT NULL CHECK (amount >= 0),
  currency CHAR(3) NOT NULL DEFAULT 'TRY',
  idempotency_key VARCHAR(120) NOT NULL UNIQUE,
  failure_reason TEXT,
  provider_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS payments_provider_reference_uq
  ON payments(provider, provider_payment_id) WHERE provider_payment_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS payments_one_active_per_order_uq
  ON payments(order_id) WHERE status IN ('pending', 'processing');

CREATE TABLE IF NOT EXISTS payment_events (
  id BIGSERIAL PRIMARY KEY,
  payment_id UUID REFERENCES payments(id) ON DELETE SET NULL,
  provider VARCHAR(40) NOT NULL,
  event_key VARCHAR(180) NOT NULL,
  event_type VARCHAR(80) NOT NULL,
  signature_valid BOOLEAN NOT NULL DEFAULT FALSE,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  processed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(provider, event_key)
);

CREATE TABLE IF NOT EXISTS shipments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id TEXT NOT NULL UNIQUE REFERENCES orders(id) ON DELETE CASCADE,
  provider VARCHAR(40) NOT NULL DEFAULT 'yurtici',
  provider_shipment_id TEXT,
  tracking_number VARCHAR(120),
  tracking_url TEXT,
  status VARCHAR(40) NOT NULL DEFAULT 'preparing',
  last_event_at TIMESTAMPTZ,
  provider_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS shipment_events (
  id BIGSERIAL PRIMARY KEY,
  shipment_id UUID NOT NULL REFERENCES shipments(id) ON DELETE CASCADE,
  event_key VARCHAR(180) NOT NULL,
  status VARCHAR(60) NOT NULL,
  description TEXT,
  location VARCHAR(160),
  occurred_at TIMESTAMPTZ NOT NULL,
  raw_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(shipment_id, event_key)
);

CREATE TABLE IF NOT EXISTS uploads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  product_id TEXT REFERENCES products(id) ON DELETE CASCADE,
  order_id TEXT REFERENCES orders(id) ON DELETE SET NULL,
  kind VARCHAR(30) NOT NULL CHECK (kind IN ('product_image', 'prescription')),
  object_key TEXT NOT NULL UNIQUE,
  original_name VARCHAR(255) NOT NULL,
  content_type VARCHAR(100) NOT NULL,
  byte_size BIGINT CHECK (byte_size IS NULL OR byte_size >= 0),
  checksum_sha256 VARCHAR(64),
  status VARCHAR(20) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'ready', 'rejected', 'deleted')),
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS legal_consents (
  id BIGSERIAL PRIMARY KEY,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  order_id TEXT REFERENCES orders(id) ON DELETE SET NULL,
  consent_type VARCHAR(80) NOT NULL,
  document_version VARCHAR(40) NOT NULL,
  granted BOOLEAN NOT NULL,
  evidence JSONB NOT NULL DEFAULT '{}'::jsonb,
  ip_address INET,
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS notification_logs (
  id BIGSERIAL PRIMARY KEY,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  order_id TEXT REFERENCES orders(id) ON DELETE SET NULL,
  channel VARCHAR(20) NOT NULL CHECK (channel IN ('email', 'sms')),
  provider VARCHAR(40) NOT NULL,
  template_key VARCHAR(80) NOT NULL,
  recipient_masked VARCHAR(180) NOT NULL,
  status VARCHAR(30) NOT NULL,
  provider_message_id TEXT,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  sent_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS site_settings (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL,
  updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
INSERT INTO site_settings (key, value) VALUES ('sales_enabled', 'false'::jsonb)
  ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS implementation_phases (
  id VARCHAR(40) PRIMARY KEY,
  title VARCHAR(180) NOT NULL,
  owner_role VARCHAR(40) NOT NULL DEFAULT 'admin',
  status VARCHAR(30) NOT NULL DEFAULT 'planned'
    CHECK (status IN ('planned', 'in_progress', 'blocked', 'ready', 'verified')),
  acceptance JSONB NOT NULL DEFAULT '[]'::jsonb,
  last_report JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE implementation_phases ALTER COLUMN owner_role SET DEFAULT 'admin';
UPDATE implementation_phases SET owner_role = 'admin' WHERE owner_role = 'manager';

CREATE TABLE IF NOT EXISTS inventory_movements (
  id BIGSERIAL PRIMARY KEY,
  variant_id BIGINT NOT NULL REFERENCES product_variants(id) ON DELETE CASCADE,
  order_id TEXT REFERENCES orders(id) ON DELETE SET NULL,
  movement_type inventory_movement_type NOT NULL,
  quantity_delta INTEGER NOT NULL CHECK (quantity_delta <> 0),
  stock_after INTEGER NOT NULL CHECK (stock_after >= 0),
  note TEXT,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS reviews (
  id BIGSERIAL PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  rating SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
  title VARCHAR(180),
  body TEXT,
  is_approved BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(product_id, user_id)
);

CREATE TABLE IF NOT EXISTS contact_messages (
  id BIGSERIAL PRIMARY KEY,
  name VARCHAR(140) NOT NULL,
  email VARCHAR(254) NOT NULL,
  topic VARCHAR(100) NOT NULL,
  message TEXT NOT NULL,
  status VARCHAR(30) NOT NULL DEFAULT 'new'
    CHECK (status IN ('new', 'in_progress', 'closed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id BIGSERIAL PRIMARY KEY,
  actor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  action VARCHAR(120) NOT NULL,
  entity_type VARCHAR(80) NOT NULL,
  entity_id TEXT,
  before_data JSONB,
  after_data JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ---------------------------------------------------------------------
-- Önceki sürümle kurulmuş veritabanlarını normalleştirilmiş yapıya taşır.
-- Eski kolon varsa veri önce yeni yerine kopyalanır, kolon sonra silinir.
-- ---------------------------------------------------------------------
ALTER TABLE products ADD COLUMN IF NOT EXISTS frame_shape_id BIGINT REFERENCES frame_shapes(id) ON DELETE RESTRICT;
ALTER TABLE products ADD COLUMN IF NOT EXISTS bridge_length_mm NUMERIC(5,2)
  CHECK (bridge_length_mm IS NULL OR bridge_length_mm > 0);
ALTER TABLE products ADD COLUMN IF NOT EXISTS temple_length_mm NUMERIC(5,2)
  CHECK (temple_length_mm IS NULL OR temple_length_mm > 0);
ALTER TABLE products ADD COLUMN IF NOT EXISTS lens_width_mm NUMERIC(5,2)
  CHECK (lens_width_mm IS NULL OR lens_width_mm > 0);
ALTER TABLE product_variants ADD COLUMN IF NOT EXISTS frame_color_id BIGINT REFERENCES frame_colors(id) ON DELETE RESTRICT;
ALTER TABLE product_variants ADD COLUMN IF NOT EXISTS lens_color_id BIGINT REFERENCES lens_colors(id) ON DELETE SET NULL;
ALTER TABLE addresses ADD COLUMN IF NOT EXISTS district_id BIGINT REFERENCES districts(id) ON DELETE RESTRICT;

CREATE OR REPLACE FUNCTION pg_temp.has_column(p_table TEXT, p_column TEXT) RETURNS BOOLEAN AS $$
  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = p_table AND column_name = p_column
  );
$$ LANGUAGE sql;

-- products.shape -> frame_shapes
DO $$ BEGIN
  IF pg_temp.has_column('products', 'shape') THEN
    INSERT INTO frame_shapes (name, slug)
      SELECT DISTINCT p.shape, 'form-' || md5(p.shape) FROM products p
      WHERE NOT EXISTS (SELECT 1 FROM frame_shapes f WHERE f.name = p.shape);
    UPDATE products p SET frame_shape_id = f.id
      FROM frame_shapes f WHERE f.name = p.shape AND p.frame_shape_id IS DISTINCT FROM f.id;
    ALTER TABLE products DROP COLUMN shape;
    ALTER TABLE products ALTER COLUMN frame_shape_id SET NOT NULL;
    ALTER TABLE products DROP CONSTRAINT IF EXISTS products_frame_shape_id_fkey;
    ALTER TABLE products ADD CONSTRAINT products_frame_shape_id_fkey
      FOREIGN KEY (frame_shape_id) REFERENCES frame_shapes(id) ON DELETE RESTRICT;
  END IF;
END $$;

-- products.tags / products.highlights (JSONB) -> product_tags / product_highlights
DO $$ BEGIN
  IF pg_temp.has_column('products', 'tags') THEN
    INSERT INTO tags (name)
      SELECT DISTINCT LEFT(BTRIM(t.value), 60) FROM products p
      CROSS JOIN LATERAL jsonb_array_elements_text(
        CASE WHEN jsonb_typeof(p.tags) = 'array' THEN p.tags ELSE '[]'::jsonb END) AS t(value)
      WHERE BTRIM(t.value) <> ''
      ON CONFLICT (name) DO NOTHING;
    INSERT INTO product_tags (product_id, tag_id)
      SELECT DISTINCT p.id, g.id FROM products p
      CROSS JOIN LATERAL jsonb_array_elements_text(
        CASE WHEN jsonb_typeof(p.tags) = 'array' THEN p.tags ELSE '[]'::jsonb END) AS t(value)
      JOIN tags g ON g.name = LEFT(BTRIM(t.value), 60)
      ON CONFLICT DO NOTHING;
    ALTER TABLE products DROP COLUMN tags;
  END IF;
  IF pg_temp.has_column('products', 'highlights') THEN
    INSERT INTO product_highlights (product_id, sort_order, body)
      SELECT p.id, ROW_NUMBER() OVER (PARTITION BY p.id ORDER BY h.ord), LEFT(BTRIM(h.value), 240)
      FROM products p
      CROSS JOIN LATERAL jsonb_array_elements_text(
        CASE WHEN jsonb_typeof(p.highlights) = 'array' THEN p.highlights ELSE '[]'::jsonb END)
        WITH ORDINALITY AS h(value, ord)
      WHERE BTRIM(h.value) <> ''
      ON CONFLICT DO NOTHING;
    ALTER TABLE products DROP COLUMN highlights;
  END IF;
END $$;

-- product_variants.color -> frame_colors
DO $$ BEGIN
  IF pg_temp.has_column('product_variants', 'color') THEN
    INSERT INTO frame_colors (name)
      SELECT DISTINCT color FROM product_variants
      ON CONFLICT (name) DO NOTHING;
    UPDATE product_variants v SET frame_color_id = c.id
      FROM frame_colors c WHERE c.name = v.color AND v.frame_color_id IS DISTINCT FROM c.id;
    ALTER TABLE product_variants DROP COLUMN color; -- eski UNIQUE(product_id, color) da kalkar
    ALTER TABLE product_variants ALTER COLUMN frame_color_id SET NOT NULL;
    ALTER TABLE product_variants DROP CONSTRAINT IF EXISTS product_variants_frame_color_id_fkey;
    ALTER TABLE product_variants ADD CONSTRAINT product_variants_frame_color_id_fkey
      FOREIGN KEY (frame_color_id) REFERENCES frame_colors(id) ON DELETE RESTRICT;
    ALTER TABLE product_variants ADD CONSTRAINT product_variants_product_color_uq
      UNIQUE (product_id, frame_color_id);
  END IF;
END $$;

-- addresses.city / addresses.district -> provinces / districts
DO $$ BEGIN
  IF pg_temp.has_column('addresses', 'city') THEN
    INSERT INTO provinces (name)
      SELECT DISTINCT COALESCE(NULLIF(BTRIM(city), ''), 'Belirtilmemiş') FROM addresses
      ON CONFLICT (name) DO NOTHING;
    INSERT INTO districts (province_id, name)
      SELECT DISTINCT pr.id, COALESCE(NULLIF(BTRIM(a.district), ''), 'Merkez')
      FROM addresses a JOIN provinces pr ON pr.name = COALESCE(NULLIF(BTRIM(a.city), ''), 'Belirtilmemiş')
      ON CONFLICT (province_id, name) DO NOTHING;
    UPDATE addresses a SET district_id = d.id
      FROM provinces pr JOIN districts d ON d.province_id = pr.id
      WHERE pr.name = COALESCE(NULLIF(BTRIM(a.city), ''), 'Belirtilmemiş')
        AND d.name = COALESCE(NULLIF(BTRIM(a.district), ''), 'Merkez');
    ALTER TABLE addresses DROP COLUMN city, DROP COLUMN district;
    ALTER TABLE addresses ALTER COLUMN district_id SET NOT NULL;
    ALTER TABLE addresses DROP CONSTRAINT IF EXISTS addresses_district_id_fkey;
    ALTER TABLE addresses ADD CONSTRAINT addresses_district_id_fkey
      FOREIGN KEY (district_id) REFERENCES districts(id) ON DELETE RESTRICT;
  END IF;
END $$;

-- ---------------------------------------------------------------------
-- Tablolar arası / kolonlar arası iş kuralları
-- NOT VALID: kural yeni kayıtlarda hemen geçerlidir; eski kayıtlar ardından
-- doğrulanır, uymayan eski kayıt varsa kurulum durmaz, uyarı verilir.
-- ---------------------------------------------------------------------
DO $$
DECLARE rule RECORD;
BEGIN
  FOR rule IN SELECT * FROM (VALUES
    ('orders',    'orders_total_matches_ck',    'CHECK (total = subtotal + shipping_amount)'),
    ('campaigns', 'campaigns_date_range_ck',    'CHECK (starts_at IS NULL OR ends_at IS NULL OR ends_at > starts_at)'),
    ('payments',  'payments_paid_at_ck',        'CHECK (status <> ''paid'' OR paid_at IS NOT NULL)')
  ) AS r(tbl, name, def)
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = rule.name) THEN
      EXECUTE FORMAT('ALTER TABLE %I ADD CONSTRAINT %I %s NOT VALID', rule.tbl, rule.name, rule.def);
    END IF;
    BEGIN
      EXECUTE FORMAT('ALTER TABLE %I VALIDATE CONSTRAINT %I', rule.tbl, rule.name);
    EXCEPTION WHEN check_violation THEN
      RAISE WARNING '% kuralına uymayan eski kayıtlar var.', rule.name;
    END;
  END LOOP;
END $$;

-- Her ürünün en fazla bir varsayılan varyantı ve bir ana görseli olabilir.
UPDATE product_variants v SET is_default = FALSE
  WHERE is_default AND EXISTS (
    SELECT 1 FROM product_variants o WHERE o.product_id = v.product_id AND o.is_default AND o.id < v.id);
CREATE UNIQUE INDEX IF NOT EXISTS product_variants_one_default_uq
  ON product_variants(product_id) WHERE is_default;
UPDATE product_images i SET is_primary = FALSE
  WHERE is_primary AND EXISTS (
    SELECT 1 FROM product_images o WHERE o.product_id = i.product_id AND o.is_primary AND o.id < i.id);
CREATE UNIQUE INDEX IF NOT EXISTS product_images_one_primary_uq
  ON product_images(product_id) WHERE is_primary;

INSERT INTO implementation_phases (id, title, acceptance) VALUES
  ('payment', 'İyzico ödeme ve webhook', '["Sandbox ödeme başarılı","Tekrarlanan callback idempotent","Başarısız ödeme stok/sipariş durumunu korur"]'),
  ('shipping', 'Yurtiçi Kargo ve takip', '["Gönderi kaydı oluşur","Takip olayları görüntülenir","Manuel fallback çalışır"]'),
  ('notifications', 'E-posta ve SMS bildirimleri', '["Sipariş e-postası","Ödeme bildirimi","Kargo takip bildirimi"]'),
  ('uploads', 'Ürün görseli ve reçete yükleme', '["Dosya tipi ve boyut sınırı","Özel bucket","Süreli erişim bağlantısı"]'),
  ('legal', 'KVKK ve satış sözleşmeleri', '["Sürüm kayıtlı rıza","Reçete açık rızası","Hukuk danışmanı onayı"]'),
  ('face-analysis', 'Yüz şekli önerisi', '["Kamera açık izin","Sunucuya görüntü gönderilmez","Manuel fallback"]'),
  ('production', 'Production, SSL, güvenlik ve yedek', '["HTTPS","Gizli değer yönetimi","Yedekten dönüş testi"]'),
  ('acceptance', 'Mobil ve uçtan uca kabul testleri', '["Mobil görünüm","Ödeme akışı","Sipariş ve takip akışı"]')
ON CONFLICT (id) DO NOTHING;
