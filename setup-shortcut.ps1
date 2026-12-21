$ErrorActionPreference = 'Stop'

$AppDir = $PSScriptRoot
$TargetCmd = Join-Path $AppDir "launch-apilens.cmd"
$IconPath = Join-Path $AppDir "assets\apilens.ico"
$Desktop = [Environment]::GetFolderPath('Desktop')
$ShortcutPath = Join-Path $Desktop "API-Lens.lnk"

if (-not (Test-Path -LiteralPath $TargetCmd)) {
    Write-Host "[API-Lens] Khong tim thay file khoi chay: $TargetCmd" -ForegroundColor Red
    exit 1
}

$WshShell = New-Object -ComObject WScript.Shell
$Shortcut = $WshShell.CreateShortcut($ShortcutPath)
$Shortcut.TargetPath = $TargetCmd
$Shortcut.WorkingDirectory = $AppDir
if (Test-Path -LiteralPath $IconPath) {
    $Shortcut.IconLocation = $IconPath
}
$Shortcut.Description = "API-Lens - Visual AI-Native API Workbench"
$Shortcut.Save()

Write-Host "[API-Lens] Da tao shortcut tai: $ShortcutPath"
