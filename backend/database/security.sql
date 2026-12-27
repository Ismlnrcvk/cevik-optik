-- =====================================================================
-- Çevik Optik — 5/5: Roller, yetkiler ve maskeleme erişimi
--
--   cevik_app      Web uygulaması. Tablo sahibi değildir: şema değiştiremez,
--                  kullanıcı/sipariş silemez, denetim kaydını değiştiremez.
--   cevik_destek   Müşteri destek. Müşteri ve siparişleri yalnızca maskeli görür;
--                  iletişim mesajının durumunu günceller, e-postayı göremez.
--   cevik_rapor    Raporlama. Yalnızca toplulaştırılmış satış view'ları; kişisel veri yok.
--
-- Roller NOLOGIN gruptur. Kişiye hesap açmak için:
--   CREATE ROLE ali LOGIN PASSWORD '...' IN ROLE cevik_rapor;
-- =====================================================================

DO $$
DECLARE role_name TEXT;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['cevik_app', 'cevik_destek', 'cevik_rapor']
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE FORMAT('CREATE ROLE %I NOLOGIN', role_name);
    END IF;
    -- Uygulama bağlantısı SET ROLE ile bu rollere geçebilsin.
    IF NOT pg_has_role(CURRENT_USER, role_name, 'MEMBER') THEN
      EXECUTE FORMAT('GRANT %I TO CURRENT_USER', role_name);
    END IF;
    -- Temiz başlangıç: önceki kurulumdan kalan fazla yetki varsa kalkar.
    EXECUTE FORMAT('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM %I', role_name);
    EXECUTE FORMAT('REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM %I', role_name);
    EXECUTE FORMAT('GRANT USAGE ON SCHEMA public TO %I', role_name);
  END LOOP;
END $$;

REVOKE CREATE ON SCHEMA public FROM PUBLIC;

-- Fonksiyon ve procedure'ler varsayılan olarak herkese açıktır; bizimkileri kapat.
DO $$
DECLARE routine RECORD;
BEGIN
  FOR routine IN
    SELECT p.oid::regprocedure AS signature,
           CASE p.prokind WHEN 'p' THEN 'PROCEDURE' ELSE 'FUNCTION' END AS kind
    FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e') -- eklentiler hariç
  LOOP
    EXECUTE FORMAT('REVOKE ALL ON %s %s FROM PUBLIC', routine.kind, routine.signature);
    EXECUTE FORMAT('GRANT EXECUTE ON %s %s TO cevik_app', routine.kind, routine.signature);
  END LOOP;
END $$;

-- ---------------------------------------------------------------------
-- cevik_app: okuma + yazma; DELETE yalnızca gerçekten silinen satırlarda
-- ---------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO cevik_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO cevik_app;
GRANT DELETE ON cart_items, favorites, addresses,
  product_images, product_tags, product_highlights, product_lens_features TO cevik_app;
-- Defter niteliğindeki kayıtlar yalnızca eklenir, sonradan değiştirilemez.
REVOKE UPDATE ON audit_logs, inventory_movements, legal_consents, order_items FROM cevik_app;

-- ---------------------------------------------------------------------
-- cevik_destek: maskeli view'lar + kolon bazlı yetki
-- ---------------------------------------------------------------------
GRANT SELECT ON v_customers_masked, v_orders_masked, product_catalog, v_low_stock TO cevik_destek;
GRANT SELECT (id, topic, message, status, created_at), UPDATE (status) ON contact_messages TO cevik_destek;

-- ---------------------------------------------------------------------
-- cevik_rapor: yalnızca kişisel veri içermeyen satış raporları
-- ---------------------------------------------------------------------
GRANT SELECT ON mv_daily_sales, v_monthly_sales, v_brand_sales, v_category_sales, v_low_stock TO cevik_rapor;

GRANT EXECUTE ON FUNCTION top_selling_products(DATE, DATE, INTEGER) TO cevik_rapor;

-- View içindeki fonksiyonlar, sorguyu çalıştıran rolün yetkisiyle çağrılır.
GRANT EXECUTE ON FUNCTION mask_name(TEXT), mask_email(TEXT), mask_phone(TEXT) TO cevik_destek;
GRANT EXECUTE ON FUNCTION is_valid_sale(order_status, TEXT, TEXT) TO cevik_destek, cevik_rapor;
