# Yerel production kurulumu

Bu reçete uygulamayı Node.js/Express, PostgreSQL 17 ve Caddy ile tek bir
Docker Compose projesi olarak çalıştırır. Uygulama container'ı `node`
kullanıcısıyla, salt okunur dosya sistemiyle ve düşürülmüş Linux
capability'leriyle çalışır. Yalnızca Caddy'nin 80/443 portları host'a açılır.

## Gereksinimler

- Docker Desktop ve Compose v2
- Gerçek bir alan adı kullanılacaksa sunucuya yönlendirilmiş A/AAAA kaydı
- Güvenlik duvarında açık TCP 80 ve TCP/UDP 443
- Harici, özel bir S3 bucket'ı

## 1. Production ortamını hazırlama

`copy .env.production.example .env.production` komutuyla production ortam
dosyasını oluşturun. Bu dosyayı kaynak kontrolüne
eklemeyin. Aşağıdaki değerlerin tamamı örnektir; gerçek domain, hesap ve
secret'larla değiştirin:

```dotenv
POSTGRES_DB=cevikoptikdb
POSTGRES_USER=cevikoptik
POSTGRES_PASSWORD=REPLACE_WITH_A_LONG_RANDOM_DATABASE_PASSWORD
DATABASE_URL=postgresql://cevikoptik:REPLACE_WITH_URL_ENCODED_DATABASE_PASSWORD@postgres:5432/cevikoptikdb
DB_SSL=false
DB_SSL_REJECT_UNAUTHORIZED=true

JWT_SECRET=REPLACE_WITH_AT_LEAST_32_RANDOM_CHARACTERS
JWT_EXPIRES_IN=7d
SITE_ADDRESS=optik.example.com
APP_BASE_URL=https://optik.example.com
ALLOW_INSECURE_LOCALHOST=false
ACME_EMAIL=admin@example.com

S3_REGION=eu-central-1
S3_ENDPOINT=
S3_ACCESS_KEY=REPLACE_WITH_S3_ACCESS_KEY
S3_SECRET_KEY=REPLACE_WITH_S3_SECRET_KEY
S3_BUCKET=replace-with-private-prescription-bucket
S3_FORCE_PATH_STYLE=false
S3_SERVER_SIDE_ENCRYPTION=AES256
S3_KMS_KEY_ID=
UPLOAD_MAX_BYTES=10485760

IYZICO_API_KEY=REPLACE_WITH_IYZICO_API_KEY
IYZICO_SECRET_KEY=REPLACE_WITH_IYZICO_SECRET_KEY
IYZICO_BASE_URL=https://api.iyzipay.com
YURTICI_API_URL=https://REPLACE_WITH_PROVIDER_ENDPOINT
YURTICI_USERNAME=REPLACE_WITH_USERNAME
YURTICI_PASSWORD=REPLACE_WITH_PASSWORD
YURTICI_CUSTOMER_CODE=REPLACE_WITH_CUSTOMER_CODE
RESEND_API_KEY=REPLACE_WITH_RESEND_API_KEY
EMAIL_FROM=Cevik Optik <siparis@optik.example.com>
NETGSM_USERCODE=REPLACE_WITH_NETGSM_USERCODE
NETGSM_PASSWORD=REPLACE_WITH_NETGSM_PASSWORD
NETGSM_HEADER=CEVIKOPTIK

KVKK_VERSION=2026-11
TERMS_VERSION=2026-11
DISTANCE_SALES_VERSION=2026-11
CATALOG_ONLY=true
CONTACT_INBOX=macevik@hotmail.com
```

Vitrin yayını (`CATALOG_ONLY=true`) satış entegrasyonu olmadan HTTPS ile açılabilir; satış kapalı kalır. Online satış için `CATALOG_ONLY=false` ve İyzico, kargo, e-posta, SMS, S3 anahtarları zorunludur. Production’da `npm run db:seed` çalışmaz; yönetici `npm run admin:create` ile oluşturulur.

`POSTGRES_PASSWORD` URL özel karakterleri içeriyorsa `DATABASE_URL` içindeki
parola URL-encode edilmelidir. İki değer çözüldüğünde aynı parolayı ifade
etmelidir. Secret üretmek için örneğin:

```powershell
[Convert]::ToBase64String([Security.Cryptography.RandomNumberGenerator]::GetBytes(48))
```

Yerel HTTP testi için `SITE_ADDRESS=http://localhost` ve
`APP_BASE_URL=http://localhost` ile yalnızca yerel testte
`ALLOW_INSECURE_LOCALHOST=true` kullanın. Gerçek bir domain yazıldığında Caddy,
DNS ve port erişimi uygunsa ACME sertifikasını otomatik alır ve yeniler.

## 2. Başlatma ve doğrulama

```powershell
New-Item -ItemType Directory -Force backups | Out-Null
docker compose --env-file .env.production -f docker-compose.production.yml config
docker compose --env-file .env.production -f docker-compose.production.yml up -d --build
docker compose --env-file .env.production -f docker-compose.production.yml ps
```

Uygulama başlarken veritabanı migrasyonu idempotent olarak çalıştırılır.
Sağlık kontrolü PostgreSQL bağlantısını da sınar:

```powershell
curl.exe https://optik.example.com/health
docker compose --env-file .env.production -f docker-compose.production.yml logs -f app caddy
```

Yerel HTTP kurulumunda sağlık adresi `http://localhost/health` olur.

Güncelleme:

```powershell
docker compose --env-file .env.production -f docker-compose.production.yml build --pull app
docker compose --env-file .env.production -f docker-compose.production.yml up -d
```

## PostgreSQL yedekleme

Yedek betiği PostgreSQL custom formatında, dahili sıkıştırmalı ve zaman damgalı
bir `backups/cevikoptik_YYYYMMDD_HHMMSS.dump` dosyası üretir. Varsayılan
retention 30 gündür:

```powershell
.\backend\scripts\backup.ps1
.\backend\scripts\backup.ps1 -RetentionDays 90
```

Windows Task Scheduler ile günlük çalıştırma örneği:

```text
Program: powershell.exe
Arguments: -NoProfile -ExecutionPolicy Bypass -File "C:\REPLACE_WITH_PROJECT_PATH\backend\scripts\backup.ps1" -RetentionDays 30
Start in: C:\REPLACE_WITH_PROJECT_PATH
```

Başarılı dump'tan sonra betik SHA256 sidecar (`.sha256`) yazar ve dump'ı
postgres container içinde `pg_restore --list` ile okunabilir kabul eder. Boş
veya eksik dosya başarı sayılmaz. Mevcut bir dump'ı yeniden doğrulamak için:

```powershell
.\backend\scripts\backup.ps1 -VerifyOnly
.\backend\scripts\backup.ps1 -VerifyOnly -BackupPath .\backups\cevikoptik_YYYYMMDD_HHMMSS.dump
```

Yedeklerin başarıyla geri yüklenebildiğini ayrı bir ortamda düzenli sınayın ve
`backups` dizininin şifreli, host dışı bir kopyasını da tutun. Docker volume tek
başına yedek değildir.

## PostgreSQL geri yükleme

Geri yükleme mevcut veritabanı nesnelerini değiştirir. Önce yeni bir yedek alın.
Betik yalnızca proje içindeki `backups` dizininden dosya kabul eder ve veritabanı
adını içeren büyük/küçük harfe duyarlı açık onay ister:

```powershell
.\backend\scripts\backup.ps1
.\backend\scripts\restore.ps1 `
  -BackupPath .\backups\cevikoptik_YYYYMMDD_HHMMSS.dump `
  -Confirmation "RESTORE cevikoptikdb" `
  -DryRun
.\backend\scripts\restore.ps1 `
  -BackupPath .\backups\cevikoptik_YYYYMMDD_HHMMSS.dump `
  -Confirmation "RESTORE cevikoptikdb"
```

`-DryRun` yol, onay ve (varsa) SHA256 sidecar kurallarını uygular; dump'ı
`pg_restore --list` ile listeler. Uygulamayı durdurmaz ve `--clean` geri
yükleme çalıştırmaz. Sidecar varsa hash uyuşmazlığında restore iptal edilir.

Betik yazmaları engellemek için uygulamayı durdurur, `pg_restore --clean` ile
geri yükler ve uygulamayı yeniden başlatır. İşlem sonrasında `/health` adresini,
uygulama loglarını ve kritik kayıt sayılarını kontrol edin.

## Operatör yedek/geri yükleme kontrol listesi

Canlı production verisine gerçek restore uygulamayın. Tatbikatı izole ortamda
yapın.

1. Yedekten önce kullanıcı, sipariş, ödeme ve rıza satır sayılarını kaydedin.
2. `backup.ps1` çalıştırın; dump sıfır bayt veya eksik olmamalıdır.
3. Oluşan SHA256 sidecar (`.sha256`) ve `pg_restore --list` doğrulamasını
   kontrol edin. Gerekirse `backup.ps1 -VerifyOnly` ile tekrarlayın.
4. Dump ve sidecar'ın şifreli, host dışı bir kopyasını alın. Docker volume tek
   başına yedek değildir.
5. Geri yüklemeden önce `restore.ps1 -DryRun` ile yol, onay ve dump listesini
   sınayın.
6. Asıl restore'u izole bir tatbikat ortamında yapın; ardından `/health` ve
   kritik kayıt sayılarını başlangıç değerleriyle karşılaştırın.
7. Reçete dosyaları S3'tedir; PostgreSQL dump içeriğinde yoktur. S3
   versioning/harici yedek ayrı doğrulanır.

## Reçete dosyaları ve S3

Reçete görselleri/PDF'leri S3'te tutulur; PostgreSQL dump dosyalarına dahil
değildir. Veritabanı yalnızca ilgili S3 object key'lerini içerir. Bu nedenle
PostgreSQL ve S3 için birbirinden bağımsız ama aynı RPO/RTO hedeflerine sahip
koruma politikaları gereklidir.

S3 bucket'ı için:

1. Public access'i tamamen kapatın ve uygulama IAM kimliğine yalnızca gerekli
   bucket/prefix izinlerini verin.
2. Bucket Versioning'i etkinleştirin. Yanlış silme veya üzerine yazmada eski
   sürümün kurtarılabilir olduğunu periyodik olarak test edin.
3. Varsayılan sunucu tarafı şifrelemeyi SSE-S3 (`AES256`) veya KMS ile açın.
   KMS kullanılırsa `S3_SERVER_SIDE_ENCRYPTION=aws:kms` ve
   `S3_KMS_KEY_ID=REPLACE_WITH_KMS_KEY_ARN` ayarlayın.
4. Lifecycle kuralında tamamlanmamış multipart upload'ları 7 gün sonra iptal
   edin; noncurrent sürümleri kurumun KVKK/hukuki saklama politikasına göre
   örneğin 90 gün sonra daha ucuz sınıfa taşıyıp 365 gün sonra silin.
5. Current reçete nesnelerini hukuki saklama süresi kesinleşmeden expire
   etmeyin. Versioning, ayrı hesap/bölge yedeğinin yerini tutmaz; gerekiyorsa
   Cross-Region Replication veya Object Lock kullanın.

Uygulamanın kullandığı bucket adına lifecycle/versioning uygulandığını ve
uygulama kimliğinin bucket yönetimi yapamadığını ayrıca doğrulayın.

## Operasyon komutları

```powershell
# Durum
docker compose --env-file .env.production -f docker-compose.production.yml ps

# Loglar
docker compose --env-file .env.production -f docker-compose.production.yml logs --since 30m

# Kontrollü kapatma
docker compose --env-file .env.production -f docker-compose.production.yml down
```

`down -v` PostgreSQL ve Caddy volume'larını siler; production ortamında
kullanmayın.
