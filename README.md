# Çevik Optik

HTML/CSS/JavaScript vitrin, Node.js/Express REST API ve PostgreSQL veritabanından oluşan gözlük e-ticaret uygulaması.

## Veritabanı kapsamı

PostgreSQL şeması şu alanları içerir:

- Kullanıcılar, roller ve iptal edilebilir JWT oturumları
- Kategoriler, markalar, kampanyalar ve ürünler
- İl/ilçe referansları ve normalleştirilmiş teslimat adresleri
- Çerçeve şekli, çerçeve rengi, cam rengi ve cam özellikleri
- Köprü, sap ve cam genişliği gibi optik ölçüler
- Renk bazlı ürün varyantları, stok ve stok hareketleri
- Ürün görselleri ve değerlendirmeler
- Kullanıcı adresleri, kalıcı sepet ve favoriler
- Siparişler, sipariş anındaki ürün kopyaları ve teslimat bilgileri
- İyzico ödeme, callback/webhook olayları, iadeler ve stok rezervasyonları
- Yurtiçi Kargo gönderileri ve takip olayları
- Reçete/ürün görseli için özel S3 yüklemeleri ve sürümlü hukuki rızalar
- Resend/Netgsm bildirim günlükleri ve müdür faz denetimi
- İletişim mesajları ve yönetici denetim kayıtları

Kupon sistemi bulunmaz. Ürünlerin kampanyalı fiyatları `price` ve `old_price` alanlarıyla yönetilir.

## Kurulum

Gerekenler:

- Node.js 20+
- Docker Desktop (veya yerel PostgreSQL 15+)

```powershell
copy .env.example .env
docker compose up -d postgres minio minio-init
npm install
npm run db:migrate
npm run db:seed
npm start
```

Site: http://127.0.0.1:5500  
API sağlık kontrolü: http://127.0.0.1:5500/api/health

Dosyayı klasörden açarsanız `frontend/index.html` kullanın. Tam site (sepet, giriş, API) için `npm start` ile `http://127.0.0.1:5500` açın.

## Klasörler

- `frontend/` — HTML, CSS, tarayıcı JavaScript
- `backend/` — API, veritabanı şeması, scriptler ve testler

İlk Docker kurulumu yalnızca tabloları (`schema.sql`) oluşturur. Fonksiyonlar, view'lar, indeksler ve
roller için `npm run db:migrate` gereklidir; komut güvenle tekrar çalıştırılabilir.

Daha önce kurulmuş bir veritabanını yeni yapıya geçirmeden önce yedek alın (geçiş, normalleştirilen eski kolonları kaldırır):

```powershell
docker exec cevikoptik-postgres pg_dump -U cevikoptik -d cevikoptikdb -Fc -f /tmp/yedek.dump
docker cp cevikoptik-postgres:/tmp/yedek.dump .\yedek.dump
npm run db:migrate
```

Raporlar ekranını doldurmak için isteğe bağlı kurgusal satış verisi: `npm run db:demo-sales`
(silmek için `npm run db:demo-sales -- --remove`).

Veritabanı dersi proje raporu ve ER diyagramı: `docs/VTYS-PROJE-RAPORU.md`, `docs/er-diyagrami.png`.

## Demo hesapları (yalnızca yerel `npm run db:seed`)

- Müşteri: `demo@cevikoptik.com` / `demo123`
- Yönetici: `admin@cevikoptik.com` / `admin123`

Bu şifreler tarayıcı kaynak kodunda yoktur. Production’da seed çalışmaz; yönetici için:

```powershell
npm run admin:create -- sizin@eposta.com EnAz12KarakterSifre "Ad Soyad"
```

## Yeni entegrasyonlar

- İyzico Checkout Form, imzalı webhook, idempotent callback ve yönetici iadesi
- Yurtiçi Kargo adapteri, periyodik takip senkronizasyonu ve takip ekranı
- Resend e-posta ve Netgsm işlem SMS'leri
- S3/MinIO üzerinde özel reçete ve ürün görseli yükleme; reçeteyi siparişe bağlama
- KVKK, gizlilik, çerez, mesafeli satış ve iade metinleri (MERSİS/vergi sicili işletmeden eklenir)
- Görüntüyü sunucuya göndermeyen, MediaPipe tabanlı yüz şekli önerisi
- Docker/Caddy production reçetesi, PostgreSQL yedekleme ve geri yükleme

Yerelde `.env` içindeki `*_MOCK=true` değerleri dış servislere gerçek istek
göndermez. Canlıya geçişte sağlayıcı sözleşmeleri ve anahtarları girilmeli,
mock değerleri kapatılmalı ve `docs/PRODUCTION.md` uygulanmalıdır. Production
modu eksik güvenlik/sağlayıcı ayarlarıyla başlamayı reddeder.

## Excel içe aktarma

Projede bulunan `cevikoptikdb.xlsx` incelendi. Dosya gerçek ürün kayıtları değil;
`tbUrun`, `tbKategori`, `tbMarka`, `tbMusteri`, `tbIl`, `tbIlçe`, `tbSiparis`,
`tbUsers` ve `tbUrunResim` için görsel tablo taslağı içerir. Bu nedenle dosyadan
aktarılabilecek seed kaydı yoktur. Taslaktaki ilişkiler ve eksik optik özellik
tabloları PostgreSQL şemasına eklenmiştir.

Excel dosyası ürün adı, SKU/ürün kodu ve fiyat sütunlarını içeriyorsa şu komutla aktarılır:

```powershell
npm run db:import-excel -- "C:\dosya\çevikoptikdb.xlsx"
```

Desteklenen başlık örnekleri:

- Ürün adı / ürün / model
- SKU / stok kodu / ürün kodu / barkod
- Marka, kategori, cinsiyet, form, renk
- Fiyat / satış fiyatı, eski fiyat
- Stok / adet, malzeme, ölçü, açıklama
- Görsel / resim / image / görsel URL

Import işlemi SKU üzerinden güncelleme yapar; aynı ürünü tekrar çoğaltmaz. Tanınmayan sayfalar okunur ancak ürün sütunları yoksa atlanır.

## Web–veritabanı eşitlemesi

`frontend/js/api.js` REST istemcisidir. `frontend/js/store.js`, sayfa açılırken PostgreSQL verisini tarayıcı önbelleğine alır. Arayüzde yapılan şu işlemler API’ye yazılır:

- Giriş, kayıt, çıkış ve profil güncelleme
- Sepet, favoriler ve adresler
- Sipariş oluşturma, ödeme stok rezervasyonu, tahsilat ve iade
- Admin ürün ekleme/düzenleme/silme
- Sipariş durumu, kullanıcı rolü ve kampanya güncelleme
- İletişim formu

Sipariş ve stok değişikliği tek PostgreSQL transaction içinde yapılır. Böylece stok düşüp sipariş oluşmaması gibi yarım işlemler engellenir.

## Önemli dosyalar

- `frontend/`: HTML, CSS ve tarayıcı JavaScript’i
- `backend/server.js`: Express giriş noktası
- `backend/database/schema.sql`: tablolar, ilişkiler, kısıtlar ve eski sürümden geçiş
- `backend/database/routines.sql`: fonksiyonlar, trigger’lar, stored procedure’ler
- `backend/database/views.sql`, `indexes.sql`, `security.sql`: view’lar, indeksler, roller ve yetkiler
- `backend/database/demo.sql`: sunum için örnek sorgular
- `backend/scripts/demo-sales.js`: kurgusal satış verisi
- `backend/scripts/migrate.js`: şema kurulumu
- `backend/scripts/seed.js`: mevcut katalog ve demo verileri
- `backend/scripts/import-excel.js`: Excel ürün içe aktarımı
- `backend/server/routes.js`: REST API
- `backend/server/integrations.js`: ödeme, kargo, yükleme, rıza ve admin API'leri
- `backend/server/services/`: İyzico, Yurtiçi, Resend/Netgsm ve S3 adapterleri
- `backend/server/auth.js`: JWT oturum doğrulama
- `backend/server/db.js`: PostgreSQL bağlantı havuzu ve transaction yardımcısı
