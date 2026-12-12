$ErrorActionPreference = "Stop"

$websiteRoot = $PSScriptRoot
$frontendRoot = Join-Path $websiteRoot "frontend"
$frontendBuild = Join-Path $frontendRoot "build.ps1"
$frontendDist = Join-Path $frontendRoot "dist"
$publicDist = Join-Path $websiteRoot "dist"

$shellCommand = if (Get-Command pwsh -ErrorAction SilentlyContinue) { "pwsh" } else { "powershell" }
& $shellCommand -NoProfile -ExecutionPolicy Bypass -File $frontendBuild -PublicBuild
New-Item -ItemType Directory -Force -Path $publicDist | Out-Null
Copy-Item -Path (Join-Path $frontendDist "*.html") -Destination $publicDist -Force
Copy-Item -LiteralPath (Join-Path $frontendDist "styles.css") -Destination (Join-Path $publicDist "styles.css") -Force
Copy-Item -LiteralPath (Join-Path $frontendDist "app.js") -Destination (Join-Path $publicDist "app.js") -Force
Copy-Item -LiteralPath (Join-Path $frontendDist "assistant.js") -Destination (Join-Path $publicDist "assistant.js") -Force
Copy-Item -LiteralPath (Join-Path $frontendDist "agent.js") -Destination (Join-Path $publicDist "agent.js") -Force
Copy-Item -LiteralPath (Join-Path $frontendDist "modelling.html") -Destination (Join-Path $publicDist "modelling.html") -Force
Copy-Item -LiteralPath (Join-Path $frontendDist "modelling.js") -Destination (Join-Path $publicDist "modelling.js") -Force
Copy-Item -LiteralPath (Join-Path $frontendDist "favicon.svg") -Destination (Join-Path $publicDist "favicon.svg") -Force
Copy-Item -LiteralPath (Join-Path $frontendDist "robots.txt") -Destination (Join-Path $publicDist "robots.txt") -Force
Copy-Item -LiteralPath (Join-Path $frontendDist "sitemap.xml") -Destination (Join-Path $publicDist "sitemap.xml") -Force
Set-Content -LiteralPath (Join-Path $publicDist "CNAME") -Value "www.tshivhaivhaiintelligence.co.za" -Encoding ascii
New-Item -ItemType Directory -Force -Path (Join-Path $publicDist "assets") | Out-Null
Copy-Item -LiteralPath (Join-Path $frontendDist "assets\logo.png") -Destination (Join-Path $publicDist "assets\logo.png") -Force
Copy-Item -LiteralPath (Join-Path $frontendDist "assets\founder-portrait.jpg") -Destination (Join-Path $publicDist "assets\founder-portrait.jpg") -Force
New-Item -ItemType Directory -Force -Path (Join-Path $publicDist "data") | Out-Null
Copy-Item -LiteralPath (Join-Path $frontendDist "data\public-building-footprints.geojson") -Destination (Join-Path $publicDist "data\public-building-footprints.geojson") -Force
New-Item -ItemType Directory -Force -Path (Join-Path $publicDist "testing sample") | Out-Null
Get-ChildItem -LiteralPath (Join-Path $frontendDist "testing sample") -Force | Copy-Item -Destination (Join-Path $publicDist "testing sample") -Recurse -Force
New-Item -ItemType Directory -Force -Path (Join-Path $publicDist "documents") | Out-Null
Copy-Item -LiteralPath (Join-Path $frontendDist "documents\tshivhaivhai-intelligence-bbbee-certificate.pdf") -Destination (Join-Path $publicDist "documents\tshivhaivhai-intelligence-bbbee-certificate.pdf") -Force

Write-Output "Public Site build prepared at $publicDist"
