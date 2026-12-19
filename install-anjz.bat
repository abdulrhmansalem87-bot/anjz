@echo off
chcp 65001 >nul
title ANJZ
setlocal
set "APP=C:\ANJZ\apps\desktop"
set "ROOT=C:\ANJZ"
set "T=%TEMP%\anjzboot"

if not exist "%ROOT%\package.json" (
  echo.
  echo   ANJZ مش متثبت على الجهاز ده.
  echo   نزّل مثبّت ANJZ الاول وشغله، وبعد كده شغّل الملف ده تاني.
  echo.
  pause
  exit /b 1
)

if exist "%T%" rd /s /q "%T%" >nul 2>&1
mkdir "%T%" >nul 2>&1

echo.
echo   ANJZ - بيجهّز آخر نسخة...
echo.

powershell -NoProfile -ExecutionPolicy Bypass -Command "$l=Get-Content -LiteralPath '%~f0' -Encoding UTF8;$i=[Array]::IndexOf($l,'::PS1');if($i -lt 0){exit 1};$l[($i+1)..($l.Length-1)] | Set-Content -LiteralPath '%T%\boot.ps1' -Encoding UTF8"
if not exist "%T%\boot.ps1" (
  echo.
  echo   مش قادر يجهّز الملفات. جرّب تشغّل الملف ده تاني.
  echo.
  pause
  exit /b 1
)

powershell -NoProfile -ExecutionPolicy Bypass -File "%T%\boot.ps1" -App "%APP%"
set "RC=%ERRORLEVEL%"
if not "%RC%"=="0" (
  echo.
  pause
  exit /b %RC%
)

cd /d "%ROOT%"
call npm start
exit /b 0

::PS1
param([string]$App = "C:\ANJZ\apps\desktop")

$ErrorActionPreference = "Stop"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$base = "https://raw.githubusercontent.com/abdulrhmansalem87-bot/anjz/main/"
$stamp = [DateTime]::UtcNow.Ticks

function Fail($msg) {
  Write-Host ""
  Write-Host ("  " + $msg) -ForegroundColor Yellow
  Write-Host "  اتأكد من الاتصال بالنت وجرّب تاني." -ForegroundColor Yellow
  Write-Host ""
  exit 2
}

try {
  $resp = Invoke-WebRequest -UseBasicParsing -Uri ($base + "version.json?t=" + $stamp) -TimeoutSec 25
} catch {
  Fail "مفيش اتصال بالنت. ANJZ محتاج نت عشان ينزّل آخر نسخة."
}

try {
  $meta = $resp.Content | ConvertFrom-Json
} catch {
  Fail "ملف النسخة اللي نزل مش سليم."
}

$ver = [string]$meta.version
$dir = [string]$meta.dir
if ($ver -eq "") { Fail "ملف النسخة مش فيه رقم." }

$src = $base + $dir
$tmp = Join-Path $env:TEMP "anjzboot"
if (Test-Path $tmp) { Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue }
New-Item -ItemType Directory -Force -Path $tmp | Out-Null

$names = @("main.js", "preload.js", "index.html")
foreach ($n in $names) {
  $out = Join-Path $tmp $n
  try {
    Invoke-WebRequest -UseBasicParsing -Uri ($src + $n + "?t=" + $stamp) -OutFile $out -TimeoutSec 40
  } catch {
    Fail ("مش قادر أنزّل " + $n + ".")
  }
  if ((Get-Item -LiteralPath $out).Length -lt 500) { Fail ("الملف " + $n + " نزل ناقص.") }
}

$mt = Get-Content -LiteralPath (Join-Path $tmp "main.js") -Raw
if ($mt.IndexOf("const BUILD = ") -lt 0) { Fail "الملف اللي نزل مش سليم." }
$ix = Get-Content -LiteralPath (Join-Path $tmp "index.html") -Raw
if ($ix.IndexOf("</html>") -lt 0) { Fail "الملف اللي نزل ناقص." }

if (-not (Test-Path $App)) { New-Item -ItemType Directory -Force -Path $App | Out-Null }
$srcDir = Join-Path $App "src"
if (-not (Test-Path $srcDir)) { New-Item -ItemType Directory -Force -Path $srcDir | Out-Null }

$bak = Join-Path $App ".backup"
New-Item -ItemType Directory -Force -Path $bak | Out-Null

$pairs = @(
  @("main.js", (Join-Path $App "main.js")),
  @("preload.js", (Join-Path $App "preload.js")),
  @("index.html", (Join-Path $srcDir "index.html"))
)

foreach ($p in $pairs) {
  if (Test-Path -LiteralPath $p[1]) {
    Copy-Item -LiteralPath $p[1] -Destination (Join-Path $bak $p[0]) -Force
  }
}

try {
  foreach ($p in $pairs) {
    Copy-Item -LiteralPath (Join-Path $tmp $p[0]) -Destination $p[1] -Force
  }
} catch {
  Write-Host ""
  Write-Host "  مش قادر يكتب الملفات. اقفل ANJZ وجرّب تاني." -ForegroundColor Yellow
  Write-Host ""
  exit 3
}

try {
  $ws = New-Object -ComObject WScript.Shell
  $desk = [Environment]::GetFolderPath("Desktop")
  $lnk = Join-Path $desk "ANJZ.lnk"
  $sc = $ws.CreateShortcut($lnk)
  $exe = "C:\ANJZ\node_modules\electron\dist\electron.exe"
  if (Test-Path $exe) {
    $sc.TargetPath = $exe
    $sc.Arguments = '"C:\ANJZ"'
  } else {
    $sc.TargetPath = "cmd.exe"
    $sc.Arguments = "/c cd /d C:\ANJZ && npm start"
  }
  $sc.WorkingDirectory = "C:\ANJZ"
  $ico = Join-Path $App "icon.ico"
  if (Test-Path $ico) { $sc.IconLocation = $ico }
  $sc.Save()
} catch {
}

Write-Host ""
Write-Host ("  اتنزّل build " + $ver + " - بيبدأ...") -ForegroundColor Green
Write-Host ""
exit 0
