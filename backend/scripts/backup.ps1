[CmdletBinding()]
param(
    [ValidateRange(1, 3650)]
    [int]$RetentionDays = 30,

    [string]$EnvFile,

    [switch]$VerifyOnly,

    [string]$BackupPath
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
if (-not (Test-Path -LiteralPath $BackupDirectory)) {
    New-Item -ItemType Directory -Path $BackupDirectory | Out-Null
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

function Assert-DumpFileUsable {
    param([Parameter(Mandatory)][string]$DumpPath)

    if (-not (Test-Path -LiteralPath $DumpPath -PathType Leaf) -or
        (Get-Item -LiteralPath $DumpPath).Length -eq 0) {
        throw "Yedek dosyası oluşturulamadı veya boş."
    }
}

function Assert-DumpReadable {
    param(
        [Parameter(Mandatory)][string]$DumpPath,
        [Parameter(Mandatory)][string]$ContainerPath
    )

    Assert-DumpFileUsable -DumpPath $DumpPath
    Write-Host "Yedek okunabilirliği doğrulanıyor (pg_restore --list): $DumpPath"
    & docker @ComposeArgs exec -T postgres pg_restore --list $ContainerPath
    if ($LASTEXITCODE -ne 0) {
        throw "Yedek dosyası pg_restore --list ile okunamadı (çıkış kodu: $LASTEXITCODE)."
    }
}

function Write-DumpChecksum {
    param([Parameter(Mandatory)][string]$DumpPath)

    $Hash = (Get-FileHash -LiteralPath $DumpPath -Algorithm SHA256).Hash.ToUpperInvariant()
    $FileName = [IO.Path]::GetFileName($DumpPath)
    $ChecksumPath = "$DumpPath.sha256"
    Set-Content -LiteralPath $ChecksumPath -Value "$Hash  $FileName" -Encoding ascii
    Write-Host "SHA256 sidecar yazıldı: $ChecksumPath"
}

function Assert-DumpChecksumIfPresent {
    param([Parameter(Mandatory)][string]$DumpPath)

    $ChecksumPath = "$DumpPath.sha256"
    if (-not (Test-Path -LiteralPath $ChecksumPath -PathType Leaf)) {
        Write-Host "SHA256 sidecar yok; atlanıyor: $ChecksumPath"
        return
    }

    $Line = ((Get-Content -LiteralPath $ChecksumPath -Raw) -split '\r?\n')[0]
    if ([string]::IsNullOrWhiteSpace($Line)) {
        throw "SHA256 sidecar boş: $ChecksumPath"
    }
    $Expected = (($Line.Trim() -split "\s+")[0]).ToUpperInvariant()
    $Actual = (Get-FileHash -LiteralPath $DumpPath -Algorithm SHA256).Hash.ToUpperInvariant()
    if ($Expected -cne $Actual) {
        throw "SHA256 uyuşmazlığı: $DumpPath"
    }
    Write-Host "SHA256 sidecar doğrulandı: $ChecksumPath"
}

if ($VerifyOnly) {
    if (-not $BackupPath) {
        $Latest = Get-ChildItem -LiteralPath $BackupDirectory -File -Filter "cevikoptik_*.dump" |
            Sort-Object LastWriteTime -Descending |
            Select-Object -First 1
        if (-not $Latest) {
            throw "Doğrulanacak yedek bulunamadı: $BackupDirectory"
        }
        $BackupPath = $Latest.FullName
    }
    if (-not (Test-Path -LiteralPath $BackupPath -PathType Leaf)) {
        throw "Yedek dosyası bulunamadı: $BackupPath"
    }

    $ResolvedBackup = (Resolve-Path -LiteralPath $BackupPath).Path
    $ResolvedBackupDirectory = (Resolve-Path -LiteralPath $BackupDirectory).Path
    $AllowedPrefix = $ResolvedBackupDirectory.TrimEnd("\", "/") + [IO.Path]::DirectorySeparatorChar
    if (-not $ResolvedBackup.StartsWith($AllowedPrefix, [StringComparison]::OrdinalIgnoreCase)) {
        throw "Doğrulama dosyası '$ResolvedBackupDirectory' dizini içinde olmalıdır."
    }

    $VerifyFileName = [IO.Path]::GetFileName($ResolvedBackup)
    $VerifyContainerPath = "/backups/$VerifyFileName"
    Assert-DumpReadable -DumpPath $ResolvedBackup -ContainerPath $VerifyContainerPath
    Assert-DumpChecksumIfPresent -DumpPath $ResolvedBackup
    Write-Host "Doğrulama tamamlandı: $ResolvedBackup"
    return
}

$Timestamp = Get-Date -Format "yyyyMMdd_HHmmss"
$FileName = "cevikoptik_${Timestamp}.dump"
$ContainerPath = "/backups/$FileName"
$OutputPath = Join-Path $BackupDirectory $FileName

Write-Host "PostgreSQL yedeği oluşturuluyor: $OutputPath"
& docker @ComposeArgs exec -T postgres pg_dump `
    --username $DatabaseUser `
    --dbname $DatabaseName `
    --format custom `
    --compress 9 `
    --file $ContainerPath

if ($LASTEXITCODE -ne 0) {
    throw "pg_dump başarısız oldu (çıkış kodu: $LASTEXITCODE)."
}
if (-not (Test-Path -LiteralPath $OutputPath -PathType Leaf) -or
    (Get-Item -LiteralPath $OutputPath).Length -eq 0) {
    throw "Yedek dosyası oluşturulamadı veya boş."
}

Assert-DumpReadable -DumpPath $OutputPath -ContainerPath $ContainerPath
Write-DumpChecksum -DumpPath $OutputPath

$Cutoff = (Get-Date).AddDays(-$RetentionDays)
$Expired = @(Get-ChildItem -LiteralPath $BackupDirectory -File -Filter "cevikoptik_*.dump" |
    Where-Object { $_.LastWriteTime -lt $Cutoff })
foreach ($ExpiredDump in $Expired) {
    $ExpiredChecksum = "$($ExpiredDump.FullName).sha256"
    if (Test-Path -LiteralPath $ExpiredChecksum -PathType Leaf) {
        Remove-Item -LiteralPath $ExpiredChecksum -Force
    }
}
$Expired | Remove-Item -Force

Write-Host "Yedek tamamlandı: $OutputPath"
Write-Host "Silinen süresi geçmiş yedek sayısı: $($Expired.Count)"
