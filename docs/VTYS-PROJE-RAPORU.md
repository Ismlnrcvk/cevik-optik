# Veritabanı Yönetim Sistemleri Projesi: Çevik Optik

Gözlük satış sitesi. Veritabanı PostgreSQL, sunucu Node.js/Express, ön yüz HTML/CSS/JavaScript.

SQL dosyaları `backend/database/` klasöründedir ve `npm run db:migrate` ile şu sırada, tek transaction içinde uygulanır: `schema.sql`, `routines.sql`, `views.sql`, `indexes.sql`, `security.sql`. Sunumda gösterilecek hazır sorgular `demo.sql` dosyasındadır.

## İster karşılıkları

| İster | İstenen | Projede | Yer |
|---|---|---|---|
| Varlık | en az 6 | 37 tablo | `schema.sql` |
| Normalizasyon ve ER modeli | uygun model | 3NF, bilinçli istisnalar aşağıda | `docs/er-diyagrami.png` |
| Anahtar ve bütünlük | uygun strateji | 37 birincil, 45 yabancı anahtar | `schema.sql` |
| Kısıt | en az 3 türde 5 adet | 38 CHECK, 25 UNIQUE; ayrıca NOT NULL, DEFAULT, kısmi UNIQUE indeksler | `schema.sql` |
| Performans | stratejiler | bileşik, kısmi, kapsayan, GIN indeksler; materialized view | `indexes.sql`, `views.sql` |
| Stored procedure | en az 2 | 6 | `routines.sql`, `views.sql` |
| View | en az 5 | 10 view, 1 materialized view | `views.sql` |
| Kullanıcı tanımlı fonksiyon | en az 2 | 8 (trigger fonksiyonları hariç) | `routines.sql`, `indexes.sql` |
| Yetki ve maskeleme | uygun işlemler | 3 rol, kolon bazlı yetki, maskeli view'lar | `security.sql` |
| Ön yüz | tasarım | mağaza ve yönetim paneli | `frontend/` |

## 1. Varlık ilişki modeli

Çizim: `er-diyagrami.png` (baskı için `er-diyagrami.svg`). Diyagram veritabanından üretilmiştir ve satışla ilgili 30 tabloyu gösterir. Kalan 7 tablo destek amaçlıdır: yüklemeler, hukuki rızalar, bildirim günlüğü, iletişim mesajları, denetim kaydı, site ayarları ve proje aşamaları.

- **Katalog:** ürün, varyant (renk ve stok), marka, kategori, kampanya, çerçeve şekli ve rengi, cam rengi ve özelliği, etiket, görsel
- **Müşteri:** kullanıcı, adres, il, ilçe, sepet, favori, oturum
- **Sipariş:** sipariş, sipariş kalemi, ödeme, kargo, stok hareketi

Çoka çok ilişkiler ara tablolarla kurulur: `product_tags`, `product_lens_features`, `favorites`, `cart_items`.

## 2. Normalizasyon

| Kural | Önceki sorun | Çözüm |
|---|---|---|
| 1NF | Etiketler ve öne çıkan özellikler ürün satırında JSON dizisiydi | `tags`, `product_tags`, `product_highlights` |
| 3NF | Çerçeve şekli hem metin hem `frame_shape_id` olarak tutuluyordu | Metin kaldırıldı, tek kaynak `frame_shapes` |
| 3NF | Varyant rengi hem metin hem `frame_color_id` idi | Tek kaynak `frame_colors` |
| 3NF | Adreste il ve ilçe metindi; il zaten ilçeye bağlıdır | Yalnızca `district_id`; il, `districts` üzerinden gelir |
| Tekrar | "52-18-145" metni, cam/köprü/sap kolonlarını tekrar ediyordu | `normalize_product_size` trigger'ı metni kolonlara ayırır |

**Bilinçli istisnalar**

- `order_items` ürün adını, SKU'yu ve fiyatı, `orders` teslimat adresini kopyalar. Ürünün fiyatı sonradan değişse de sipariş, satış anındaki değeri göstermelidir.
- `products.rating` ve `review_count` hazır özet değerlerdir. Vitrin her ürün için yorumları yeniden saymaz.
- `line_total`, `GENERATED ALWAYS` kolondur; PostgreSQL hesapladığı için tutarsız olamaz.

## 3. Veri bütünlüğü

**Yabancı anahtarlarda silme davranışı**

- `CASCADE`: üst kayıt olmadan anlamsız olanlar (sipariş silinirse kalemleri, ürün silinirse görselleri)
- `RESTRICT`: kullanımda olan tanımlar (ürünü olan kategori veya renk silinemez)
- `SET NULL`: geçmişi korunması gerekenler (kullanıcı silinse de sipariş kalır)

**Kısıt örnekleri**

| Tür | Örnek |
|---|---|
| CHECK | `price >= 0`; `old_price >= price`; `reserved_quantity <= stock_quantity` |
| CHECK | `total = subtotal + shipping_amount`; ödenmiş kayıtta `paid_at` dolu olmalı |
| UNIQUE | SKU, `(product_id, frame_color_id)`, ödeme `idempotency_key` |
| Kısmi UNIQUE | kullanıcı başına bir varsayılan adres, ürün başına bir ana görsel, sipariş başına bir aktif ödeme |
| NOT NULL, DEFAULT, ENUM | zorunlu alanlar; `order_status`, `user_role` |

**Trigger'lar:** ölçü ayrıştırma, `updated_at` güncelleme ve iptal edilmiş siparişin yeniden açılmasını engelleme (stok zaten iade edilmiştir).

## 4. Stored procedure'ler

| Procedure | Görevi | Çağıran |
|---|---|---|
| `place_order` | Sepeti siparişe çevirir: adres, reçete, stok kilidi, tutar, kalemler, stok | Siparişi tamamla |
| `cancel_order` | Siparişi iptal eder, stoğu veya rezervasyonu geri verir | Yönetim, Siparişler |
| `record_stock_movement` | Stok değişimini ve hareket kaydını birlikte yazar | İlk iki procedure |
| `release_expired_reservations` | 30 dakikada ödenmeyen kart siparişinin stoğunu bırakır | Zamanlanmış iş |
| `set_product_attributes` | Ürün etiket ve özelliklerini eşitler | Ürün kaydetme |
| `refresh_sales_summary` | Satış özetini yeniler | Zamanlanmış iş, Raporlar |

`place_order` satırları `FOR UPDATE` ile kilitler. Son ürünü iki müşteri aynı anda alırsa biri başarılı olur, diğeri "yeterli stok yok" cevabı alır.

## 5. Fonksiyonlar

| Fonksiyon | Görevi |
|---|---|
| `calculate_shipping_fee` | 2.500 TL altına 89 TL kargo |
| `is_valid_sale` | Hangi siparişin ciroya girdiğinin tek tanımı |
| `resolve_district` | İl ve ilçe adından ilçe anahtarı |
| `mask_email`, `mask_phone`, `mask_name` | Kişisel veri maskeleme |
| `top_selling_products` | Tarih aralığında çok satanlar (tablo döndürür) |
| `search_products` | Yazım hatasına dayanıklı ürün arama |

## 6. View'lar

| View | İçerik |
|---|---|
| `product_catalog` | Vitrin: ürün, marka, şekil, renkler, stok, görseller |
| `v_cart_details` | Sepet kalemleri |
| `v_address_details` | Adres, ilçe ve il |
| `v_order_summary` | Sipariş, son ödeme ve reçete |
| `v_low_stock` | Satılabilir adedi 5 ve altındaki varyantlar |
| `v_brand_sales`, `v_category_sales` | Marka ve kategori satışları |
| `v_monthly_sales` | Aylık ciro ve önceki aya göre değişim (`LAG`) |
| `v_customers_masked`, `v_orders_masked` | Maskeli müşteri ve sipariş |
| `mv_daily_sales` | Günlük satış özeti (materialized) |

## 7. Sorgu performansı

200.000 sipariş ve 400.000 kalemlik deneme verisinde `EXPLAIN ANALYZE` ile ölçülmüştür (PostgreSQL 16, geliştirme ortamı). Süreler bilgisayara göre değişir, oranlar yol göstericidir.

| Sorgu | Strateji | Önce | Sonra |
|---|---|---|---|
| Müşterinin siparişleri | Bileşik indeks `(user_id, created_at DESC)` | 8,3 ms | 0,25 ms |
| Süresi dolan kart siparişleri | Kısmi indeks (yalnızca bekleyenler) | 12 ms | 0,08 ms |
| Aylık ciro, canlı hesap | Kapsayan indeks (`INCLUDE`) | 380 ms | 274 ms |
| Aylık ciro, rapor | Materialized view | 274 ms | 0,6 ms |

Diğer önlemler:

- PostgreSQL yabancı anahtarlara kendiliğinden indeks açmaz; JOIN'de kullanılanlar indekslendi.
- Ürün araması tam metin (GIN) ve trigram indekslerini kullanır.
- Başka bir indeksin kapsadığı veya seçiciliği düşük indeksler kaldırıldı. Her indeks yazmayı yavaşlatır.
- Uygulama bağlantı havuzu kullanır. Satış özeti `CONCURRENTLY` yenilendiği için okuma beklemez.

## 8. Yetkilendirme ve maskeleme

| Rol | Görebildiği | Yapamadığı |
|---|---|---|
| `cevik_app` (site) | Uygulama tabloları | Tablo değiştirme, kullanıcı veya sipariş silme, denetim kaydını değiştirme |
| `cevik_destek` | Maskeli müşteri ve sipariş; mesajların konu ve metni | Açık e-posta, telefon veya adres görme |
| `cevik_rapor` | Satış özetleri | Müşteri, sipariş veya kullanıcı tablosunu okuma |

- Sunucu her bağlantıda `cevik_app` rolüne geçer. Yönetim panelindeki satış raporları `cevik_rapor`, maskeli müşteri listesi `cevik_destek` rolüyle okunur.
- Yönetim panelinde müşteri e-posta ve telefonları maskelidir. "Bilgiyi göster" düğmesi açık hali getirir ve `audit_logs` tablosuna kayıt düşer.
- Şifreler bcrypt özeti olarak saklanır. Uygulama tarafında ayrıca müşteri ve yönetici rolleri vardır.
- Kişiye özel hesap: `CREATE ROLE ali LOGIN PASSWORD '...' IN ROLE cevik_rapor;`

**Sınır:** Sunucu, veritabanı sahibi hesabıyla bağlanıp rolünü daraltır. Canlı kullanımda yalnızca `cevik_app` üyesi olan ayrı bir giriş hesabı daha güvenlidir.

## 9. Ön yüz

Mağaza: ana sayfa, filtreli ürün listesi, ürün detayı, arama, yüz şekli önerisi, sepet ve ödeme, sipariş takibi, profil. Yönetim: özet, raporlar, ürün, marka, sipariş, kullanıcı, kampanya, satış ayarı.

## Sunum sırası

1. `npm run db:demo-sales` ile raporları doldurun (kurgusal veri; `-- --remove` ile silinir).
2. Yönetici olarak girip **Satış** sekmesinden satışı açın. Kapalıyken site fiyat ve sepeti göstermez.
3. Müşteri hesabıyla "Kapıda ödeme" seçerek sipariş verin: `place_order` çalışır.
4. Yönetimde siparişi iptal edin, stoğun geri geldiğini gösterin: `cancel_order`.
5. **Raporlar** ve **Kullanıcılar** sekmelerinde view'ları ve maskelemeyi gösterin.
6. `demo.sql` bölümlerini Adminer'da (http://127.0.0.1:8082) çalıştırın.
