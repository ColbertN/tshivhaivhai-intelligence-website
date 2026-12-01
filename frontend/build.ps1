$ErrorActionPreference = "Stop"

$sourceDirectory = Join-Path $PSScriptRoot "src"
$publicDirectory = Join-Path $PSScriptRoot "public"
$distDirectory = Join-Path $PSScriptRoot "dist"
$distAssetsDirectory = Join-Path $distDirectory "assets"

New-Item -ItemType Directory -Force -Path $distDirectory, $distAssetsDirectory | Out-Null

$html = Get-Content -LiteralPath (Join-Path $sourceDirectory "index.html") -Raw
$html = $html.Replace("../public/favicon.svg", "favicon.svg")
$html = $html.Replace("../public/assets/logo.png", "assets/logo.png")
Set-Content -LiteralPath (Join-Path $distDirectory "index.html") -Value $html -Encoding utf8

Copy-Item -LiteralPath (Join-Path $sourceDirectory "styles.css") -Destination (Join-Path $distDirectory "styles.css") -Force
Copy-Item -LiteralPath (Join-Path $sourceDirectory "app.js") -Destination (Join-Path $distDirectory "app.js") -Force
Copy-Item -LiteralPath (Join-Path $publicDirectory "favicon.svg") -Destination (Join-Path $distDirectory "favicon.svg") -Force
Copy-Item -LiteralPath (Join-Path $publicDirectory "assets\logo.png") -Destination (Join-Path $distAssetsDirectory "logo.png") -Force

Write-Output "Front end built to $distDirectory"
