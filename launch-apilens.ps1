$ErrorActionPreference = 'Stop'

$AppDir = $PSScriptRoot
$Port = 4310
$Url = "http://127.0.0.1:$Port"
$HealthUrl = "$Url/api/health"
$ServerEntry = Join-Path $AppDir "packages\server\dist\index.js"

function Get-ApiLensHealth {
    try {
        $resp = Invoke-RestMethod -Uri $HealthUrl -Method Get -TimeoutSec 1 -ErrorAction Stop
        if ($null -ne $resp -and $resp.ok -eq $true) { return $resp }
        return $null
    } catch {
        return $null
    }
}

function Test-ServerIsStale($health) {
    if ($null -eq $health) { return $false }
    if ($null -eq $health.features -or -not ($health.features -contains 'terminals')) {
        return $true
    }
    if ($health.startedAt -and (Test-Path -LiteralPath $ServerEntry)) {
        try {
            $startedUtc = [DateTimeOffset]::Parse([string]$health.startedAt).UtcDateTime
            $builtUtc = (Get-Item -LiteralPath $ServerEntry).LastWriteTimeUtc
            if ($builtUtc -gt $startedUtc.AddSeconds(2)) { return $true }
        } catch {}
    }
    return $false
}

function Stop-ApiLensPort {
    $conns = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
    if ($conns) {
        $pids = $conns | Select-Object -ExpandProperty OwningProcess -Unique
        foreach ($procId in $pids) {
            if ($procId -and $procId -ne $PID) {
                Write-Host "[API-Lens] Dang dung server cu (PID=$procId)..." -ForegroundColor Yellow
                Stop-Process -Id $procId -Force -ErrorAction SilentlyContinue
            }
        }
        Start-Sleep -Milliseconds 600
    }
}

$health = Get-ApiLensHealth
if ($null -ne $health -and (Test-ServerIsStale $health)) {
    Write-Host "[API-Lens] Phat hien server cu tren cong $Port, dang khoi dong lai ban moi..." -ForegroundColor Yellow
    Stop-ApiLensPort
    $health = $null
}

if ($null -eq $health) {
    if (-not (Test-Path -LiteralPath $ServerEntry)) {
        Write-Host "[API-Lens] Khong tim thay server build tai: $ServerEntry" -ForegroundColor Red
        Write-Host "Hay chay 'npm run build' trong $AppDir truoc." -ForegroundColor Yellow
        Read-Host "Nhan Enter de dong"
        exit 1
    }

    if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
        Write-Host "[API-Lens] Khong tim thay Node.js trong PATH." -ForegroundColor Red
        Read-Host "Nhan Enter de dong"
        exit 1
    }

    Write-Host "[API-Lens] Dang khoi dong server tai $Url ..." -ForegroundColor Cyan
    Start-Process -FilePath "cmd.exe" `
        -ArgumentList "/k", "title API-Lens Server (:$Port) & node packages\server\dist\index.js" `
        -WorkingDirectory $AppDir

    $deadline = (Get-Date).AddSeconds(8)
    $ready = $false
    while ((Get-Date) -lt $deadline) {
        Start-Sleep -Milliseconds 250
        if ($null -ne (Get-ApiLensHealth)) {
            $ready = $true
            break
        }
    }

    if (-not $ready) {
        Write-Host "[API-Lens] Server chua phan hoi sau 8 giay. Hay kiem tra cua so log API-Lens Server." -ForegroundColor Yellow
    }
} else {
    Write-Host "[API-Lens] Server dang chay ban moi nhat tai $Url" -ForegroundColor Green
}

Start-Process $Url
