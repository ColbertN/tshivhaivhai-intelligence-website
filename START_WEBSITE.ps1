$ErrorActionPreference = "Stop"

$websiteRoot = $PSScriptRoot
$workspaceRoot = Split-Path -Parent $websiteRoot
$solarProjectRoot = Join-Path $workspaceRoot "projects\01_Solar_Intelligence"
$apiScript = Join-Path $solarProjectRoot "backend\src\server.py"
$apiPort = 4100
$python = (Get-Command python -ErrorAction Stop).Source

if (-not (Test-Path -LiteralPath $apiScript)) {
  throw "Solar Intelligence API script was not found at $apiScript"
}

$apiListener = Get-NetTCPConnection -LocalPort $apiPort -State Listen -ErrorAction SilentlyContinue
if ($apiListener) {
  # Recycle only our Python API process so source changes are picked up when
  # this one-click launcher is used. Do not touch an unrelated service.
  $apiProcessIds = @($apiListener | Select-Object -ExpandProperty OwningProcess -Unique)
  foreach ($apiProcessId in $apiProcessIds) {
    $apiProcessInfo = Get-CimInstance Win32_Process -Filter "ProcessId = $apiProcessId" -ErrorAction SilentlyContinue
    if ($apiProcessInfo.CommandLine -match "server\.py") {
      Write-Host "Restarting the Solar Intelligence API on port $apiPort..."
      Stop-Process -Id $apiProcessId -Force -ErrorAction SilentlyContinue
    }
  }
  Start-Sleep -Milliseconds 300
  $apiListener = Get-NetTCPConnection -LocalPort $apiPort -State Listen -ErrorAction SilentlyContinue
}

if ($apiListener) {
  Write-Host "A different service is already using port $apiPort. Reusing it."
}
else {
  Write-Host "Starting the Solar Intelligence API on port $apiPort..."
  $apiArguments = @("`"$apiScript`"", "--port", [string]$apiPort)
  Start-Process -FilePath $python `
    -ArgumentList $apiArguments `
    -WorkingDirectory $solarProjectRoot `
    -WindowStyle Hidden

  $apiReady = $false
  for ($attempt = 1; $attempt -le 20; $attempt++) {
    Start-Sleep -Milliseconds 250
    if (Get-NetTCPConnection -LocalPort $apiPort -State Listen -ErrorAction SilentlyContinue) {
      $apiReady = $true
      break
    }
  }

  if (-not $apiReady) {
    throw "The Solar Intelligence API did not start on port $apiPort."
  }
  Write-Host "Solar Intelligence API is ready at http://127.0.0.1:$apiPort"
}

$frontendRoot = Join-Path $websiteRoot "frontend"
Write-Host "Building the latest front end..."
& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $frontendRoot "build.ps1")

$serverProcess = $null
$selectedPort = $null

for ($candidatePort = 5500; $candidatePort -le 5510; $candidatePort++) {
  $listener = Get-NetTCPConnection -LocalPort $candidatePort -State Listen -ErrorAction SilentlyContinue
  if ($listener) {
    if ($candidatePort -eq 5500) {
      $selectedPort = $candidatePort
      Write-Host "A website server is already listening on port $candidatePort. Reusing it."
      break
    }
    continue
  }

  $serverArguments = @(
    "-m",
    "http.server",
    [string]$candidatePort,
    "--bind",
    "127.0.0.1",
    "--directory",
    "`"$websiteRoot`""
  )

  $serverProcess = Start-Process -FilePath $python -ArgumentList $serverArguments -WorkingDirectory $websiteRoot -WindowStyle Hidden -PassThru
  Start-Sleep -Milliseconds 1200

  if (-not $serverProcess.HasExited) {
    $selectedPort = $candidatePort
    break
  }
}

if ($null -eq $selectedPort) {
  throw "The website server could not start on ports 5500-5510. Check whether another program is blocking these ports."
}

$siteUrl = "http://127.0.0.1:$selectedPort/frontend/dist/index.html"
Start-Process $siteUrl
Write-Host "Website opened at $siteUrl"
Write-Host "Press Ctrl+C to stop the local website server."

if ($null -ne $serverProcess) {
  try {
    Wait-Process -Id $serverProcess.Id
  }
  finally {
    if (-not $serverProcess.HasExited) {
      Stop-Process -Id $serverProcess.Id -Force
    }
  }
}
