# Production Kabul Testleri

Bu belge Çevik Optik'in production öncesi manuel, entegrasyon ve operasyonel
kabul kapısıdır. Senaryo sonuçları `Geçti / Kaldı / Bloke` olarak; tarih,
ortam, build/commit, test eden kişi ve kanıt bağlantısıyla kaydedilmelidir.
`P0` veya `P1` hata varken yayın yapılmaz.

## Ortam ve test verisi

- Production ile aynı yapılandırmada, HTTPS kullanan izole bir staging ortamı.
- PostgreSQL ve private, versioning/şifreleme açık S3 uyumlu bucket.
- İyzico **sandbox**, Yurtiçi Kargo test/mock hesabı, Resend test alan adı ve
  Netgsm test alıcısı. Gerçek müşteriye bildirim gönderilmez.
- Müşteri, ikinci müşteri ve admin hesapları; stoklu/stoksuz ürün,
  geçerli/geçersiz reçete dosyaları ve başarısız ödeme kartı.
- Tarayıcı matrisi: güncel Chrome, Edge, Firefox ve Safari; en az bir gerçek
  iOS ve Android cihaz.
- Her testten sonra sipariş, stok rezervasyonu/hareketi, ödeme olayı, rıza,
  bildirim ve erişim logları kontrol edilir. Loglarda parola, JWT, API anahtarı,
  tam T.C. kimlik numarası, reçete içeriği veya imzalı S3 URL'si bulunmamalıdır.

## Görünüm ve mobil kullanılabilirlik

**UI-01 — P0 — Responsive matris**

1. Ana sayfa, ürün listesi/detayı, auth, sepet, sipariş, profil, ödeme sonucu,
   yüz analizi ve yasal sayfaları sırasıyla 360×800, 390×844, 768×1024 ve
   1440×900 viewport'ta açın.
2. Her boyutta yatay kaydırma olmadığını; başlık, fiyat, görsel, form alanı,
   hata metni ve birincil CTA'nın kesilmediğini doğrulayın.
3. 360/390'da mobil menüyü açıp klavye ve dokunmayla gezin; 768 ve desktop'ta
   gridlerin anlamlı kolonlara geçtiğini doğrulayın.

**Beklenen:** İçerik yeniden akar, sabit elemanlar alanları örtmez, dokunma
hedefleri en az 44×44 px'tir; zoom kapatılmaz ve odak görünürdür.

**UI-02 — P1 — Sepet ve formlar**

1. Her viewport'ta uzun ürün adı, iki satırlı adres, validasyon hatası ve boş
   durum oluşturun.
2. Ekran klavyesi açıkken giriş/kayıt, adres ve ödeme CTA'larına ilerleyin.
3. %200 tarayıcı zoom ve büyük yazı ayarında tekrar deneyin.

**Beklenen:** Miktar kontrolleri, toplam ve rıza kutuları okunabilir; hata
mesajı ilgili alana bağlıdır, odak sırası mantıklıdır ve veri kaybolmaz.

## Auth ve yetkilendirme

**AUTH-01 — P0 — Kayıt, giriş ve çıkış**

1. KVKK/gizlilik veya kullanım koşulu işaretlenmeden kayıt deneyin.
2. Geçerli bilgilerle kaydolun; aynı e-postayı büyük/küçük harf farkıyla
   yeniden kullanın. Hatalı parola ile giriş deneyip sonra doğru parola kullanın.
3. Çıkış yapın ve eski JWT ile korumalı `/api/bootstrap` isteği gönderin.

**Beklenen:** Zorunlu kabuller olmadan kayıt olmaz; e-posta tekildir; parola
hash olarak saklanır; çıkış oturumu revoke eder ve eski token `401` alır.
Yanıtlar hesap varlığını gereksiz ayrıntıyla ifşa etmez.

**AUTH-02 — P0 — Rol ve nesne erişimi**

1. Müşteri token'ıyla admin ödeme/kargo uçlarına erişin.
2. Birinci müşteriyle ikinci müşterinin sipariş, kargo ve reçete kimliğini
   kullanın. Admin token'ıyla izin verilen yönetim işlerini; müşteri token'ıyla
   aynı uçların reddedildiğini sınayın.
3. Eksik, bozuk, süresi dolmuş ve revoke edilmiş token deneyin.

**Beklenen:** Rol ihlali `403`, kimliği gizlenmesi gereken yabancı nesne `404`,
geçersiz oturum `401` döner; başka kullanıcı verisi hiçbir yanıtta yer almaz.

## Sepet, sipariş ve stok

**CART-01 — P0 — Kalıcı sepet**

1. Stoklu varyantı ekleyin, miktarı artırın, sayfayı yenileyin ve başka
   tarayıcıda aynı hesapla açın.
2. Ürünü silin; negatif, sıfır, ondalık ve stok üstü miktar gönderin.
3. Fiyatı istemci isteğinde değiştirerek sepeti/siparişi kaydetmeyi deneyin.

**Beklenen:** Sepet kullanıcıya bağlı kalır; geçersiz miktarlar reddedilir;
fiyat, indirim, kargo ve toplam yalnızca sunucu kataloğundan hesaplanır.

**CART-02 — P0 — Eşzamanlı sipariş ve stok**

1. Son stoklu aynı varyantı iki ayrı müşteriyle aynı anda sipariş edin.
2. Ödemelerden birini başarı, diğerini başarısız/timeout yapın; başarısız
   ödemeyi tekrar başlatın.
3. Sipariş, `reserved_quantity`, `stock_quantity` ve hareketleri karşılaştırın.

**Beklenen:** Transaction ve satır kilidi oversell'i engeller; başarılı ödeme
stoktan tam bir kez düşer; başarısız ödeme rezervasyonu bırakır; toplamlar
sipariş anı kopyasıyla değişmez.

## İyzico sandbox, callback ve webhook

**PAY-01 — P0 — Sandbox ödeme**

1. `PAYMENT_MOCK=false` ve sandbox URL/anahtarlarıyla sipariş oluşturun.
2. Aynı `Idempotency-Key` ile initialize isteğini iki kez gönderin.
3. Sandbox başarılı kartıyla ödeyin; dönüş URL'si ve ödeme sorgusunu kontrol
   edin. Ardından reddedilen kart ve kullanıcı iptali senaryolarını çalıştırın.

**Beklenen:** İlk istek `201`, tekrar aynı `paymentId` ile güvenli yanıt verir;
tek aktif ödeme vardır; callback token'ı kayıtla eşleşir; başarıda `paid`,
başarısızlıkta `failed` oluşur ve hassas kart/T.C. verisi saklanmaz.

**PAY-02 — P0 — İdempotent ve imzalı webhook**

1. Geçerli sandbox webhook payload'unu aynı `iyziReferenceCode` ile seri ve
   paralel olarak en az üç kez gönderin.
2. İmzayı, token'ı ve payment/conversation kimliğini ayrı ayrı bozun.
3. Callback önce/webhook sonra ve webhook önce/callback sonra sıralarını deneyin.

**Beklenen:** Geçersiz imza `401` alır. `(provider,event_key)` tekildir; olay
ve stok hareketi bir kez işlenir, tekrar `200 duplicate` olur. Sıra değişimi
nihai ödeme/sipariş durumunu bozmaz ve stok ikinci kez düşmez.

**PAY-03 — P1 — İade**

1. Ödenmiş siparişi admin ile iade edin ve aynı isteği tekrar gönderin.
2. Ödenmemiş siparişi müşteri ve admin ile iade etmeyi deneyin.

**Beklenen:** Yalnızca admin ve ödenmiş işlem iade edilir; tekrar idempotenttir;
stok bir kez geri gelir ve sipariş/ödeme durumu tutarlıdır.

## Kargo takibi ve bildirimler

**SHIP-01 — P0 — Gönderi oluşturma/takip**

1. Ödenmiş sipariş için admin ile gönderi oluşturun; aynı işlemi tekrarlayın.
2. Sağlayıcıdan aynı ve yeni takip olaylarını getirip iki kez refresh edin.
3. Sipariş sahibi, başka müşteri ve anonim kullanıcıyla takip isteği yapın.

**Beklenen:** Sipariş başına tek gönderi ve olay anahtarı başına tek olay
oluşur; takip numarası siparişe yazılır; yalnız sahibi/yönetici görür; olaylar
en yeniden eskiye anlamlı tarih, konum ve durumla döner.

**NOTIFY-01 — P1 — E-posta ve SMS**

1. Sipariş alındı, ödeme alındı ve kargoya verildi olaylarını test alıcılarında
   tetikleyin. Telefonu olmayan hesapla tekrarlayın.
2. Resend'i, sonra Netgsm'i ayrı ayrı timeout/5xx durumuna alın.
3. Ticari ileti rızası olmayan kullanıcıya operasyonel ve pazarlama mesajlarını
   ayırt ederek deneyin.

**Beklenen:** Şablon, sipariş no ve güvenli takip bağlantısı doğrudur; telefon
yoksa SMS kontrollü atlanır. Bir kanal hatası diğerini/siparişi geri almaz;
`notification_logs` alıcıyı maskeler ve `sent/mocked/failed` kaydeder.
Pazarlama iletişimi açık rıza olmadan gönderilmez.

## Reçete yükleme güvenliği

**UPLOAD-01 — P0 — İzin, tür ve boyut**

1. Anonim, rızasız müşteri ve rızalı müşteriyle presign isteği yapın.
2. JPEG, PNG ve PDF'nin geçerli örneklerini; SVG/HTML/EXE, çift uzantı,
   boş dosya ve limit üstü dosyayı deneyin.
3. Beyan edilen MIME ile magic bytes'ı farklı dosya yükleyip complete çağırın.

**Beklenen:** Auth ve ayrı sağlık verisi açık rızası zorunludur; yalnız izinli
MIME/boyut kabul edilir. İmza uyuşmazlığı `422`, nesne silme ve `rejected`
durumu üretir. Object key kullanıcıya ayrılmış rastgele UUID içerir.

**UPLOAD-02 — P0 — Gizlilik ve yaşam döngüsü**

1. Reçete kimliğini sahibi, ikinci müşteri, admin ve anonim kullanıcıyla
   `/content` ve `/access` uçlarında deneyin.
2. Erişim URL'sini 60 saniye sonra ve silme sonrası yeniden kullanın.
3. Presigned PUT'u beş dakika sonra ve farklı Content-Type ile kullanın.

**Beklenen:** Reçete public `/content` üzerinden açılmaz; sahibi/yetkili yönetici
yalnız kısa ömürlü indirme URL'si alır; diğerleri içerik veya metadata görmez.
Silinen/süresi dolan URL çalışmaz; production bucket public değildir ve server
side encryption zorunludur.

## KVKK ve yüz kamerası privacy

**KVKK-01 — P0 — Ayrı, sürümlü ve kanıtlı rıza**

1. Kayıt privacy/terms, sipariş distance-sales, reçete sağlık verisi ve ticari
   ileti seçimlerini ayrı ayrı verin/reddedin.
2. Rıza belgesi sürümünü değiştirip yeniden onay akışını sınayın.
3. Checkbox değerini istemci tarafında değiştirerek API'ye eksik/uygunsuz tür
   ve sürüm gönderin.

**Beklenen:** Amaçlar paketlenmez; zorunlu sözleşme kabulleri ile isteğe bağlı
ticari ileti ayrıdır. Sunucu izinli tür ve belge sürümünü doğrular; granted,
source/evidence, zaman, IP ve user-agent denetim kaydı oluşturur. Sağlık verisi
rızası olmadan reçete presign edilmez.

**FACE-01 — P0 — Kamera izni ve cihazda işleme**

1. Yüz analizi sayfasını ağ kaydı açıkken açın; kullanıcı tıklamadan bekleyin.
2. Kamerayı başlatın, izin vermeyin; sonra izin verip analizi tamamlayın.
3. Durdur'a basın, sekmeyi arka plana alın, sayfadan çıkın ve hata oluşturun.
4. Kamera desteklenmeyen/HTTP ortamında manuel yüz şekli seçimini deneyin.

**Beklenen:** `getUserMedia` yalnız açık kullanıcı eylemiyle ve `audio:false`
ile çağrılır. Video frame, landmark veya oranlar API/S3/localStorage/cookie'ye
gitmez; ağda yalnız model/WASM indirmeleri görülür. Tamamlama, stop, pagehide,
visibility ve hata yollarında tüm track'ler durur, geçici örnekler silinir.
İzin reddi hizmeti kilitlemez; manuel alternatif çalışır ve sonuç biyometrik
kimlik/sağlık teşhisi olarak sunulmaz.

## Backup ve restore

**DR-01 — P0 — PostgreSQL yedeği**

1. Bilinen kullanıcı/sipariş/ödeme/rıza kayıt sayılarını alın ve
   `backup.ps1` çalıştırın.
2. Custom-format dump'ın sıfırdan büyük, zaman damgalı olduğunu; yanında
   SHA256 sidecar (`.sha256`) oluştuğunu ve `pg_restore --list` ile
   okunabilir olduğunu doğrulayın. Retention sınırını test dosyalarıyla
   sınayın.
3. Yedeği ve checksum sidecar'ı şifreli, host dışı konuma kopyalayın.

**Beklenen:** Hata kodu/boş dosya başarı sayılmaz; checksum sidecar dump ile
eşleşir; yalnız süre aşmış `cevikoptik_*.dump` dosyaları (ve varsa eşleşen
sidecar'ları) silinir; secret dump adına/loga yazılmaz.

**DR-02 — P0 — İzole geri yükleme tatbikatı**

1. Restore'u backups dışındaki dosya ve yanlış/büyük-küçük harfi farklı
   `RESTORE <db>` onayıyla deneyin. `-DryRun` ile dump listesini, yol, onay
   ve (varsa) checksum sidecar kurallarını gerçek `--clean` restore veya
   uygulama durdurma olmadan doğrulayın.
2. Doğru onayla ayrı ortamda restore edin; sidecar varsa SHA256 eşleşmesini,
   işlem sırasında uygulama yazmalarının durduğunu ve finally yolunda yeniden
   başladığını doğrulayın.
3. Health, tablo/migration durumu, kritik kayıt sayıları, auth, sipariş ve ödeme
   ilişkilerini başlangıç değerleriyle karşılaştırın.

**Beklenen:** Yol kaçışı, yanlış onay ve checksum uyuşmazlığı restore'dan önce
reddedilir; `--clean --if-exists --no-owner --no-privileges --exit-on-error`
kullanılır; veri tutarlı ve uygulama sağlıklıdır. Ölçülen RPO/RTO iş hedefini
karşılar.

**DR-03 — P0 — Reçete/S3 kurtarma**

1. PostgreSQL ile aynı kurtarma noktasına ait S3 inventory/version listesini
   alın; örnek reçeteyi silin ve version/replica yedeğinden kurtarın.
2. Restore edilmiş DB'deki object key'lerle bucket nesnelerini çapraz kontrol
   edin; eksik ve yetim nesneleri raporlayın.
3. Kurtarılan reçeteye sahip/yabancı kullanıcı erişimini yeniden sınayın.

**Beklenen:** DB dump'ın reçete içeriğini kapsamadığı açıkça doğrulanır; S3
versioning/şifreli harici yedek ayrı restore edilir; referans bütünlüğü ve erişim
kontrolü korunur. Tatbikat kanıtı, RPO/RTO ve düzeltici aksiyonlar kaydedilir.

## Yayın kararı

- Tüm P0/P1 senaryoları geçti; bloke senaryo için risk sahibi ve yazılı karar var.
- Sandbox/test verisi temizlendi; production mock'ları kapalı ve HTTPS zorunlu.
- İzleme/uyarılar ödeme webhook hatası, bildirim başarısızlığı, upload reddi,
  backup yaşı ve restore tatbikatı için tanımlı.
- KVKK metinlerindeki placeholder'lar hukuk/veri sorumlusu tarafından
  tamamlandı; saklama-imha ve açık rıza süreçleri onaylandı.
