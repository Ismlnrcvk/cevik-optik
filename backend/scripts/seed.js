const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "..", "..", ".env") });
process.env.DB_APP_ROLE = "none"; // yönetim scripti veritabanı sahibi olarak çalışır

const fs = require("fs");
const vm = require("vm");
const bcrypt = require("bcryptjs");
const { pool, transaction } = require("../server/db");

function loadData() {
  const source = fs.readFileSync(path.join(__dirname, "..", "..", "frontend", "js", "data.js"), "utf8");
  const sandbox = { window: {} };
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox);
  return sandbox.window.CevikData;
}

function slugify(value) {
  return String(value).toLocaleLowerCase("tr-TR")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/ı/g, "i").replace(/ş/g, "s").replace(/ğ/g, "g")
    .replace(/ü/g, "u").replace(/ö/g, "o").replace(/ç/g, "c")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

const DEMO_USERS = {
  admin: { email: "admin@cevikoptik.com", password: process.env.DEMO_ADMIN_PASSWORD || "admin123" },
  customer: { email: "demo@cevikoptik.com", password: process.env.DEMO_CUSTOMER_PASSWORD || "demo123" }
};

async function seedUsers(client) {
  const adminHash = await bcrypt.hash(DEMO_USERS.admin.password, 12);
  const customerHash = await bcrypt.hash(DEMO_USERS.customer.password, 12);
  await client.query("DELETE FROM users WHERE id = 'u-manager'");
  await client.query(
    `INSERT INTO users (id,name,email,password_hash,phone,role,created_at)
     VALUES
       ('u-admin','Çevik Yönetici',$1,$2,'0532 000 00 01','admin','2025-11-02'),
       ('u-demo','Ayşe Demir',$3,$4,'0533 111 22 33','customer','2026-03-14')
     ON CONFLICT (id) DO UPDATE SET
       name=EXCLUDED.name,email=EXCLUDED.email,password_hash=EXCLUDED.password_hash,
       phone=EXCLUDED.phone,role=EXCLUDED.role`,
    [DEMO_USERS.admin.email, adminHash, DEMO_USERS.customer.email, customerHash]
  );
  await client.query(
    "INSERT INTO carts (user_id) VALUES ('u-admin'),('u-demo') ON CONFLICT (user_id) DO NOTHING"
  );
  await client.query(
    `INSERT INTO site_settings (key, value, updated_by, updated_at)
     VALUES ('sales_enabled', 'false'::jsonb, 'u-admin', NOW())
     ON CONFLICT (key) DO NOTHING`
  );
  await client.query(
    `INSERT INTO addresses
     (id,user_id,title,full_name,phone,district_id,address_line,is_default)
     VALUES ('a-1','u-demo','Ev','Ayşe Demir','0533 111 22 33',
             resolve_district('İstanbul','Şişli'),'Teşvikiye Mah. Palmiye Sok. No:8 D:4',TRUE)
     ON CONFLICT (id) DO UPDATE SET
       title=EXCLUDED.title,full_name=EXCLUDED.full_name,phone=EXCLUDED.phone,
       district_id=EXCLUDED.district_id,address_line=EXCLUDED.address_line,
       is_default=EXCLUDED.is_default`
  );
}

async function seedCatalog(client, data) {
  for (let index = 0; index < data.categories.length; index++) {
    const category = data.categories[index];
    await client.query(
      `INSERT INTO categories (id,name,slug,description,icon,sort_order)
       VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (id) DO UPDATE SET
         name=EXCLUDED.name,slug=EXCLUDED.slug,description=EXCLUDED.description,
         icon=EXCLUDED.icon,sort_order=EXCLUDED.sort_order,is_active=TRUE`,
      [category.id, category.name, slugify(category.name), category.blurb, category.icon, index]
    );
  }

  for (const brand of data.brands) {
    await client.query(
      `INSERT INTO brands (name,slug) VALUES ($1,$2)
       ON CONFLICT (name) DO UPDATE SET slug=EXCLUDED.slug,is_active=TRUE`,
      [brand, slugify(brand)]
    );
  }
  await client.query(
    `UPDATE brands SET is_active = FALSE, updated_at = NOW()
     WHERE NOT (name = ANY($1::text[]))`,
    [data.brands]
  );

  await client.query("DELETE FROM campaigns WHERE id = 'nisantasi'");
  for (const campaign of data.campaigns) {
    await client.query(
      `INSERT INTO campaigns (id,badge,title,subtitle,cta,href,tone,discount_percent)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (id) DO UPDATE SET
         badge=EXCLUDED.badge,title=EXCLUDED.title,subtitle=EXCLUDED.subtitle,
         cta=EXCLUDED.cta,href=EXCLUDED.href,tone=EXCLUDED.tone,
         discount_percent=EXCLUDED.discount_percent,is_active=TRUE`,
      [
        campaign.id, campaign.badge, campaign.title, campaign.subtitle,
        campaign.cta, campaign.href, campaign.tone, campaign.discount || 0
      ]
    );
  }

  for (const item of data.products) {
    const brand = await client.query("SELECT id FROM brands WHERE name = $1", [item.brand]);
    const shape = await client.query(
      `INSERT INTO frame_shapes (name,slug) VALUES ($1,$2)
       ON CONFLICT (name) DO UPDATE SET slug=EXCLUDED.slug RETURNING id`,
      [item.shape, slugify(item.shape)]
    );
    await client.query(
      `INSERT INTO products
       (id,sku,name,slug,brand_id,category_id,campaign_id,gender,frame_shape_id,material,frame_size,
        description,price,old_price,rating,review_count,featured)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
       ON CONFLICT (id) DO UPDATE SET
        sku=EXCLUDED.sku,name=EXCLUDED.name,slug=EXCLUDED.slug,brand_id=EXCLUDED.brand_id,
        category_id=EXCLUDED.category_id,campaign_id=EXCLUDED.campaign_id,gender=EXCLUDED.gender,
        frame_shape_id=EXCLUDED.frame_shape_id,material=EXCLUDED.material,frame_size=EXCLUDED.frame_size,
        lens_width_mm=EXCLUDED.lens_width_mm,bridge_length_mm=EXCLUDED.bridge_length_mm,
        temple_length_mm=EXCLUDED.temple_length_mm,
        description=EXCLUDED.description,price=EXCLUDED.price,old_price=EXCLUDED.old_price,
        rating=EXCLUDED.rating,review_count=EXCLUDED.review_count,featured=EXCLUDED.featured,
        is_active=TRUE`,
      [
        item.id, item.sku, item.name, slugify(`${item.name}-${item.id}`), brand.rows[0].id,
        item.category, item.campaign, item.gender, shape.rows[0].id, item.material, item.size,
        item.description, item.price, item.oldPrice, item.rating, item.reviews, item.featured
      ]
    );
    await client.query("CALL set_product_attributes($1,$2::text[],$3::text[])",
      [item.id, item.tags || [], item.highlights || []]);
    await client.query("DELETE FROM product_lens_features WHERE product_id=$1", [item.id]);
    const featureNames = [...new Set(
      (item.highlights || []).filter((value) => /uv|polarize|mavi|anti-refle|degrade/i.test(value))
    )];
    for (const featureName of featureNames) {
      const feature = await client.query(
        `INSERT INTO lens_features (name) VALUES ($1)
         ON CONFLICT (name) DO UPDATE SET name=EXCLUDED.name RETURNING id`,
        [featureName]
      );
      await client.query(
        "INSERT INTO product_lens_features (product_id,lens_feature_id) VALUES ($1,$2)",
        [item.id, feature.rows[0].id]
      );
    }
    const lensColorName = item.category !== "gunes"
      ? "Şeffaf"
      : /degrade/i.test([item.description, ...(item.highlights || [])].join(" "))
        ? "Degrade"
        : /kahve/i.test(item.description || "") ? "Kahve" : "Füme";
    const lensColor = await client.query(
      `INSERT INTO lens_colors (name) VALUES ($1)
       ON CONFLICT (name) DO UPDATE SET name=EXCLUDED.name RETURNING id`,
      [lensColorName]
    );

    const colors = item.colors?.length ? item.colors : [item.color || "Standart"];
    let remaining = item.stock;
    await client.query("UPDATE product_variants SET is_default=FALSE WHERE product_id=$1", [item.id]);
    for (let index = 0; index < colors.length; index++) {
      const slots = colors.length - index;
      const stock = Math.ceil(remaining / slots);
      remaining -= stock;
      const frameColor = await client.query(
        `INSERT INTO frame_colors (name) VALUES ($1)
         ON CONFLICT (name) DO UPDATE SET name=EXCLUDED.name RETURNING id`,
        [colors[index]]
      );
      const variant = await client.query(
        `INSERT INTO product_variants
         (product_id,frame_color_id,lens_color_id,stock_quantity,is_default)
         VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (product_id,frame_color_id) DO UPDATE SET
           lens_color_id=EXCLUDED.lens_color_id,
           stock_quantity=EXCLUDED.stock_quantity,
           is_default=EXCLUDED.is_default,is_active=TRUE
         RETURNING id`,
        [item.id, frameColor.rows[0].id, lensColor.rows[0].id, stock, index === 0]
      );
      if (stock > 0) {
        await client.query(
          `INSERT INTO inventory_movements
           (variant_id,movement_type,quantity_delta,stock_after,note)
           SELECT $1,'seed',$2,$2,'Başlangıç kataloğu'
           WHERE NOT EXISTS (
             SELECT 1 FROM inventory_movements WHERE variant_id=$1 AND movement_type='seed'
           )`,
          [variant.rows[0].id, stock]
        );
      }
    }

    const images = [...new Set([item.image, ...(item.gallery || [])].filter(Boolean))];
    await client.query("DELETE FROM product_images WHERE product_id = $1", [item.id]);
    for (let index = 0; index < images.length; index++) {
      await client.query(
        `INSERT INTO product_images (product_id,url,alt_text,sort_order,is_primary)
         VALUES ($1,$2,$3,$4,$5)`,
        [item.id, images[index], item.name, index, index === 0]
      );
    }
  }

  await client.query(
    `DELETE FROM brands
     WHERE is_active = FALSE
       AND id NOT IN (SELECT brand_id FROM products WHERE brand_id IS NOT NULL)`
  );
}

async function seedOrders(client, data) {
  const byte = data.products.find((item) => item.id === "lu-30");
  const dune = data.products.find((item) => item.id === "so-21");
  const orders = [
    {
      id: "CVK-24081", product: byte, color: "Şeffaf", status: "teslim",
      payment: "Kart", createdAt: "2026-07-12T14:20:00+03:00"
    },
    {
      id: "CVK-25190", product: dune, color: "Altın", status: "kargo",
      payment: "Kapıda ödeme", createdAt: "2026-08-28T11:05:00+03:00"
    }
  ];
  for (const order of orders) {
    const variant = await client.query(
      `SELECT v.id FROM product_variants v JOIN frame_colors c ON c.id=v.frame_color_id
       WHERE v.product_id=$1 AND c.name=$2`,
      [order.product.id, order.color]
    );
    await client.query(
      `INSERT INTO orders
       (id,user_id,status,subtotal,shipping_amount,total,payment_method,payment_status,
        shipping_full_name,shipping_phone,shipping_city,shipping_district,shipping_address,created_at)
       VALUES ($1,'u-demo',$2,$3,0,$3,$4,'paid','Ayşe Demir','0533 111 22 33',
               'İstanbul','Şişli','Ayşe Demir, Teşvikiye Mah. Palmiye Sok. No:8 D:4, Şişli / İstanbul',$5)
       ON CONFLICT (id) DO NOTHING`,
      [order.id, order.status, order.product.price, order.payment, order.createdAt]
    );
    await client.query(
      `INSERT INTO order_items
       (order_id,product_id,variant_id,sku,product_name,brand_name,color,image_url,unit_price,quantity)
       SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,1
       WHERE NOT EXISTS (SELECT 1 FROM order_items WHERE order_id=$1 AND product_id=$2)`,
      [
        order.id, order.product.id, variant.rows[0]?.id || null, order.product.sku,
        order.product.name, order.product.brand, order.color, order.product.image, order.product.price
      ]
    );
  }
}

async function main() {
  if (process.env.NODE_ENV === "production" && process.env.ALLOW_PRODUCTION_SEED !== "true") {
    console.error("Production ortamında seed kapalı. Yönetici için: npm run admin:create -- eposta şifre");
    process.exitCode = 1;
    return;
  }
  const data = loadData();
  await transaction(async (client) => {
    await seedUsers(client);
    await seedCatalog(client, data);
    await seedOrders(client, data);
    await client.query("CALL refresh_sales_summary()");
  });
  console.log(`${data.products.length} ürün, ${data.categories.length} kategori, ${data.brands.length} marka ve demo hesaplar eklendi.`);
}

main()
  .catch((error) => {
    console.error("Seed başarısız:", error);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
