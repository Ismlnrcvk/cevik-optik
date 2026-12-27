[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [string]$BackupPath,

    [Parameter(Mandatory)]
    [string]$Confirmation,

    [string]$EnvFile,

    [switch]$DryRun
)

$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

$ProjectRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$ComposeFile = Join-Path $ProjectRoot "docker-compose.production.yml"
$BackupDirectory = Join-Path $ProjectRoot "backups"

if (-not $EnvFile) {
    $EnvFile = Join-Path $ProjectRoot ".env.production"
}
if (-not (Test-Path -LiteralPath $EnvFile -PathType Leaf)) {
    throw "Ortam dosyası bulunamadı: $EnvFile"
}
if (-not (Test-Path -LiteralPath $BackupPath -PathType Leaf)) {
    throw "Yedek dosyası bulunamadı: $BackupPath"
}

$ResolvedBackup = (Resolve-Path -LiteralPath $BackupPath).Path
$ResolvedBackupDirectory = (Resolve-Path -LiteralPath $BackupDirectory).Path
$AllowedPrefix = $ResolvedBackupDirectory.TrimEnd("\", "/") + [IO.Path]::DirectorySeparatorChar
if (-not $ResolvedBackup.StartsWith($AllowedPrefix, [StringComparison]::OrdinalIgnoreCase)) {
    throw "Geri yükleme dosyası '$ResolvedBackupDirectory' dizini içinde olmalıdır."
}

$ComposeArgs = @(
    "compose",
    "--env-file", $EnvFile,
    "-f", $ComposeFile
)
$DatabaseName = [string](& docker @ComposeArgs exec -T postgres printenv POSTGRES_DB)
if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($DatabaseName)) {
    throw "Çalışan PostgreSQL container'ından POSTGRES_DB okunamadı."
}
$DatabaseUser = [string](& docker @ComposeArgs exec -T postgres printenv POSTGRES_USER)
if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($DatabaseUser)) {
    throw "Çalışan PostgreSQL container'ından POSTGRES_USER okunamadı."
}
$DatabaseName = $DatabaseName.Trim()
$DatabaseUser = $DatabaseUser.Trim()

$ExpectedConfirmation = "RESTORE $DatabaseName"
if ($Confirmation -cne $ExpectedConfirmation) {
    throw "Güvenlik onayı eşleşmedi. Devam etmek için -Confirmation `"$ExpectedConfirmation`" kullanın."
}

if ((Get-Item -LiteralPath $ResolvedBackup).Length -eq 0) {
    throw "Yedek dosyası boş; geri yükleme iptal edildi: $ResolvedBackup"
}

$ChecksumPath = "$ResolvedBackup.sha256"
if (Test-Path -LiteralPath $ChecksumPath -PathType Leaf) {
    $Line = ((Get-Content -LiteralPath $ChecksumPath -Raw) -split '\r?\n')[0]
    if ([string]::IsNullOrWhiteSpace($Line)) {
        throw "SHA256 sidecar boş: $ChecksumPath"
    }
    $ExpectedHash = (($Line.Trim() -split "\s+")[0]).ToUpperInvariant()
    $ActualHash = (Get-FileHash -LiteralPath $ResolvedBackup -Algorithm SHA256).Hash.ToUpperInvariant()
    if ($ExpectedHash -cne $ActualHash) {
        throw "SHA256 uyuşmazlığı; geri yükleme iptal edildi: $ResolvedBackup"
    }
    Write-Host "SHA256 sidecar doğrulandı: $ChecksumPath"
}
else {
    Write-Warning "SHA256 sidecar bulunamadı; bütünlük kontrolü atlandı: $ChecksumPath"
}

$ContainerPath = "/backups/$([IO.Path]::GetFileName($ResolvedBackup))"

if ($DryRun) {
    Write-Host "Dry-run: dump listeleniyor; --clean geri yükleme ve uygulama durdurma yapılmayacak."
    & docker @ComposeArgs exec -T postgres pg_restore --list $ContainerPath
    if ($LASTEXITCODE -ne 0) {
        throw "pg_restore --list başarısız oldu (çıkış kodu: $LASTEXITCODE)."
    }
    Write-Host "Dry-run tamamlandı. Yol, onay ve dump okunabilirliği geçerli: $ResolvedBackup"
    return
}

Write-Warning "Bu işlem '$DatabaseName' veritabanındaki mevcut nesneleri yedek içeriğiyle değiştirecek."
Write-Host "Uygulama durduruluyor..."
& docker @ComposeArgs stop app
if ($LASTEXITCODE -ne 0) {
    throw "Uygulama container'ı durdurulamadı."
}

try {
    & docker @ComposeArgs exec -T postgres pg_restore `
        --username $DatabaseUser `
        --dbname $DatabaseName `
        --clean `
        --if-exists `
        --no-owner `
        --no-privileges `
        --exit-on-error `
        $ContainerPath

    if ($LASTEXITCODE -ne 0) {
        throw "pg_restore başarısız oldu (çıkış kodu: $LASTEXITCODE)."
    }

    Write-Host "Geri yükleme tamamlandı: $ResolvedBackup"
    Write-Host "Sonraki adımlar: /health adresini, uygulama loglarını ve kritik kayıt sayılarını (kullanıcı, sipariş, ödeme, rıza) kontrol edin. Reçete dosyaları S3'tedir; bu dump'ta yoktur."
}
finally {
    Write-Host "Uygulama yeniden başlatılıyor..."
    & docker @ComposeArgs up -d app
}
