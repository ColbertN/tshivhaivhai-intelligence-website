$ErrorActionPreference = "Stop"

$websiteRoot = $PSScriptRoot
$frontendRoot = Join-Path $websiteRoot "frontend"
$frontendBuild = Join-Path $frontendRoot "build.ps1"
$frontendDist = Join-Path $frontendRoot "dist"
$publicDist = Join-Path $websiteRoot "dist"

& powershell -NoProfile -ExecutionPolicy Bypass -File $frontendBuild
New-Item -ItemType Directory -Force -Path $publicDist | Out-Null
Copy-Item -LiteralPath (Join-Path $frontendDist "index.html") -Destination (Join-Path $publicDist "index.html") -Force
Copy-Item -LiteralPath (Join-Path $frontendDist "styles.css") -Destination (Join-Path $publicDist "styles.css") -Force
Copy-Item -LiteralPath (Join-Path $frontendDist "app.js") -Destination (Join-Path $publicDist "app.js") -Force
Copy-Item -LiteralPath (Join-Path $frontendDist "favicon.svg") -Destination (Join-Path $publicDist "favicon.svg") -Force
New-Item -ItemType Directory -Force -Path (Join-Path $publicDist "assets") | Out-Null
Copy-Item -LiteralPath (Join-Path $frontendDist "assets\logo.png") -Destination (Join-Path $publicDist "assets\logo.png") -Force

Write-Output "Public Site build prepared at $publicDist"
