$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$web = Join-Path $root 'web'
if (!(Test-Path $web)) { New-Item -ItemType Directory -Path $web | Out-Null }

$files = @('index.html','order.html','track.html','admin.html','driver.html','style.css','app.js','15.jpg')
foreach ($f in $files) {
  Copy-Item -Path (Join-Path $root $f) -Destination (Join-Path $web $f) -Force
}

if (Test-Path (Join-Path $root 'assets')) {
  Copy-Item -Path (Join-Path $root 'assets') -Destination (Join-Path $web 'assets') -Recurse -Force
}

Write-Host 'mobile web assets prepared in /web'
