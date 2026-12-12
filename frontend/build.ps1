param(
  [switch]$PublicBuild
)

$ErrorActionPreference = "Stop"

$sourceDirectory = Join-Path $PSScriptRoot "src"
$publicDirectory = Join-Path $PSScriptRoot "public"
$testingSampleSource = Join-Path (Split-Path -Parent $PSScriptRoot) "testing sample"
$distDirectory = Join-Path $PSScriptRoot "dist"
$distAssetsDirectory = Join-Path $distDirectory "assets"
$distDataDirectory = Join-Path $distDirectory "data"
$distTestingSampleDirectory = Join-Path $distDirectory "testing sample"

New-Item -ItemType Directory -Force -Path $distDirectory, $distAssetsDirectory, $distDataDirectory, $distTestingSampleDirectory | Out-Null

Get-ChildItem -LiteralPath $sourceDirectory -Filter "*.html" -File | ForEach-Object {
  $html = Get-Content -LiteralPath $_.FullName -Raw
  $html = $html.Replace("../public/favicon.svg", "favicon.svg")
  $html = $html.Replace("../public/assets/", "assets/")
  $html = $html.Replace("../public/documents/", "documents/")
  Set-Content -LiteralPath (Join-Path $distDirectory $_.Name) -Value $html -Encoding utf8
}

Copy-Item -LiteralPath (Join-Path $sourceDirectory "styles.css") -Destination (Join-Path $distDirectory "styles.css") -Force
Copy-Item -LiteralPath (Join-Path $sourceDirectory "app.js") -Destination (Join-Path $distDirectory "app.js") -Force
Copy-Item -LiteralPath (Join-Path $sourceDirectory "assistant.js") -Destination (Join-Path $distDirectory "assistant.js") -Force
if (Test-Path -LiteralPath (Join-Path $sourceDirectory "agent.js")) {
  Copy-Item -LiteralPath (Join-Path $sourceDirectory "agent.js") -Destination (Join-Path $distDirectory "agent.js") -Force
}
Copy-Item -LiteralPath (Join-Path $sourceDirectory "data\public-building-footprints.geojson") -Destination (Join-Path $distDataDirectory "public-building-footprints.geojson") -Force
if (Test-Path -LiteralPath $testingSampleSource) {
  Get-ChildItem -LiteralPath $testingSampleSource -Force | Copy-Item -Destination $distTestingSampleDirectory -Recurse -Force
}
if (Test-Path -LiteralPath (Join-Path $sourceDirectory "modelling.js")) {
  Copy-Item -LiteralPath (Join-Path $sourceDirectory "modelling.js") -Destination (Join-Path $distDirectory "modelling.js") -Force
}
Copy-Item -LiteralPath (Join-Path $publicDirectory "favicon.svg") -Destination (Join-Path $distDirectory "favicon.svg") -Force
Copy-Item -LiteralPath (Join-Path $publicDirectory "robots.txt") -Destination (Join-Path $distDirectory "robots.txt") -Force
Copy-Item -LiteralPath (Join-Path $publicDirectory "sitemap.xml") -Destination (Join-Path $distDirectory "sitemap.xml") -Force
Copy-Item -LiteralPath (Join-Path $publicDirectory "assets\logo.png") -Destination (Join-Path $distAssetsDirectory "logo.png") -Force
Copy-Item -LiteralPath (Join-Path $publicDirectory "assets\founder-portrait.jpg") -Destination (Join-Path $distAssetsDirectory "founder-portrait.jpg") -Force
New-Item -ItemType Directory -Force -Path (Join-Path $distDirectory "documents") | Out-Null
Copy-Item -LiteralPath (Join-Path $publicDirectory "documents\tshivhaivhai-intelligence-bbbee-certificate.pdf") -Destination (Join-Path $distDirectory "documents\tshivhaivhai-intelligence-bbbee-certificate.pdf") -Force

Write-Output "Front end built to $distDirectory"
