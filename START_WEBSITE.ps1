$ErrorActionPreference = "Stop"

$websiteRoot = $PSScriptRoot
$frontendRoot = Join-Path $websiteRoot "frontend"
$distIndex = Join-Path $frontendRoot "dist\index.html"

if (-not (Test-Path -LiteralPath $distIndex)) {
  Write-Host "Building the front end..."
  & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $frontendRoot "build.ps1")
}

$python = (Get-Command python -ErrorAction Stop).Source
$siteUrl = "http://127.0.0.1:5500/frontend/dist/index.html"
$probe = [System.Net.Sockets.TcpClient]::new()
$serverAlreadyRunning = $false
try {
  $probe.Connect("127.0.0.1", 5500)
  $serverAlreadyRunning = $true
}
catch {
  $serverAlreadyRunning = $false
}
finally {
  $probe.Dispose()
}

if ($serverAlreadyRunning) {
  Start-Process $siteUrl
  Write-Host "The website server is already running. The page has been opened at $siteUrl"
  exit 0
}

$serverArguments = @(
  "-m",
  "http.server",
  "5500",
  "--bind",
  "127.0.0.1",
  "--directory",
  $websiteRoot
)

$serverProcess = Start-Process -FilePath $python -ArgumentList $serverArguments -WorkingDirectory $websiteRoot -WindowStyle Hidden -PassThru
Start-Sleep -Milliseconds 800

if ($serverProcess.HasExited) {
  throw "The website server could not start. Port 5500 may already be in use."
}

Start-Process $siteUrl
Write-Host "Website opened at $siteUrl"
Write-Host "Press Ctrl+C to stop the local website server."

try {
  Wait-Process -Id $serverProcess.Id
}
finally {
  if (-not $serverProcess.HasExited) {
    Stop-Process -Id $serverProcess.Id -Force
  }
}
