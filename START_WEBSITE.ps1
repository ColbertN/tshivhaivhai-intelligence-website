param(
  [switch]$Modelling
)

$ErrorActionPreference = "Stop"

$websiteRoot = $PSScriptRoot
$workspaceRoot = Split-Path -Parent $websiteRoot
$solarProjectRoot = Join-Path $workspaceRoot "projects\01_Solar_Intelligence"
$apiScript = Join-Path $solarProjectRoot "backend\src\server.py"
$apiPort = 4100
$modelingApiScript = Join-Path $websiteRoot "services\modeling-api\modeling_api.py"
$modelingApiPort = 4200
$assistantApiScript = Join-Path $websiteRoot "services\assistant-api\app.py"
$assistantApiPort = 4300
$python = (Get-Command python -ErrorAction Stop).Source

$envFile = Join-Path $websiteRoot ".env"
if (Test-Path -LiteralPath $envFile) {
  foreach ($line in Get-Content -LiteralPath $envFile) {
    $trimmedLine = $line.Trim()
    if ([string]::IsNullOrWhiteSpace($trimmedLine) -or $trimmedLine.StartsWith("#")) { continue }
    if ($trimmedLine -match '^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$') {
      $variableName = $matches[1]
      $variableValue = $matches[2].Trim()
      if ($variableValue.Length -ge 2 -and (($variableValue.StartsWith('"') -and $variableValue.EndsWith('"')) -or ($variableValue.StartsWith("'") -and $variableValue.EndsWith("'")))) {
        $variableValue = $variableValue.Substring(1, $variableValue.Length - 2)
      }
      if ([string]::IsNullOrWhiteSpace([Environment]::GetEnvironmentVariable($variableName, "Process"))) {
        Set-Item -Path ("Env:{0}" -f $variableName) -Value $variableValue
      }
    }
  }
  Write-Host "Loaded local assistant settings from .env"
}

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

if (-not (Test-Path -LiteralPath $modelingApiScript)) {
  throw "Local modelling API script was not found at $modelingApiScript"
}

if (-not (Test-Path -LiteralPath $assistantApiScript)) {
  throw "Local assistant gateway was not found at $assistantApiScript"
}

if ($env:LLM_PROVIDER -in @("ollama", "transformers", "lmstudio", "llamacpp")) {
  Write-Host "Assistant provider: $($env:LLM_PROVIDER). Make sure its local model runtime is installed and running."
}
elseif ([string]::IsNullOrWhiteSpace($env:HF_TOKEN) -and [string]::IsNullOrWhiteSpace($env:LLM_API_KEY)) {
  Write-Host "No hosted assistant key is configured. The assistant will use the offline evidence preview."
}

$modelingListener = Get-NetTCPConnection -LocalPort $modelingApiPort -State Listen -ErrorAction SilentlyContinue
if ($modelingListener) {
  $modelingProcessIds = @($modelingListener | Select-Object -ExpandProperty OwningProcess -Unique)
  foreach ($modelingProcessId in $modelingProcessIds) {
    $modelingProcessInfo = Get-CimInstance Win32_Process -Filter "ProcessId = $modelingProcessId" -ErrorAction SilentlyContinue
    if ($modelingProcessInfo.CommandLine -match "modeling_api\.py") {
      Write-Host "Restarting the local modelling API on port $modelingApiPort..."
      Stop-Process -Id $modelingProcessId -Force -ErrorAction SilentlyContinue
    }
  }
  Start-Sleep -Milliseconds 300
  $modelingListener = Get-NetTCPConnection -LocalPort $modelingApiPort -State Listen -ErrorAction SilentlyContinue
}

if ($modelingListener) {
  Write-Host "A different service is already using port $modelingApiPort. Reusing it."
}
else {
  Write-Host "Starting the local modelling API on port $modelingApiPort..."
  $modelingArguments = @("`"$modelingApiScript`"", "--port", [string]$modelingApiPort)
  Start-Process -FilePath $python `
    -ArgumentList $modelingArguments `
    -WorkingDirectory (Split-Path -Parent $modelingApiScript) `
    -WindowStyle Hidden

  $modelingReady = $false
  for ($attempt = 1; $attempt -le 20; $attempt++) {
    Start-Sleep -Milliseconds 250
    if (Get-NetTCPConnection -LocalPort $modelingApiPort -State Listen -ErrorAction SilentlyContinue) {
      $modelingReady = $true
      break
    }
  }
  if (-not $modelingReady) {
    throw "The local modelling API did not start on port $modelingApiPort."
  }
  Write-Host "Local modelling API is ready at http://127.0.0.1:$modelingApiPort"
}

$assistantListener = Get-NetTCPConnection -LocalPort $assistantApiPort -State Listen -ErrorAction SilentlyContinue
if ($assistantListener) {
  $assistantProcessIds = @($assistantListener | Select-Object -ExpandProperty OwningProcess -Unique)
  foreach ($assistantProcessId in $assistantProcessIds) {
    $assistantProcessInfo = Get-CimInstance Win32_Process -Filter "ProcessId = $assistantProcessId" -ErrorAction SilentlyContinue
    if ($assistantProcessInfo.CommandLine -match "assistant-api.*app\.py") {
      Write-Host "Restarting the local assistant gateway on port $assistantApiPort..."
      Stop-Process -Id $assistantProcessId -Force -ErrorAction SilentlyContinue
    }
  }
  Start-Sleep -Milliseconds 300
  $assistantListener = Get-NetTCPConnection -LocalPort $assistantApiPort -State Listen -ErrorAction SilentlyContinue
}

if ($assistantListener) {
  Write-Host "A different service is already using port $assistantApiPort. Reusing it."
}
else {
  Write-Host "Starting the local open-weight assistant gateway on port $assistantApiPort..."
  $assistantArguments = @("`"$assistantApiScript`"", "--port", [string]$assistantApiPort)
  Start-Process -FilePath $python -ArgumentList $assistantArguments -WorkingDirectory (Split-Path -Parent $assistantApiScript) -WindowStyle Hidden
  $assistantReady = $false
  for ($attempt = 1; $attempt -le 20; $attempt++) {
    Start-Sleep -Milliseconds 250
    if (Get-NetTCPConnection -LocalPort $assistantApiPort -State Listen -ErrorAction SilentlyContinue) {
      $assistantReady = $true
      break
    }
  }
  if (-not $assistantReady) { throw "The local assistant gateway did not start on port $assistantApiPort." }
  Write-Host "Local assistant gateway is ready at http://127.0.0.1:$assistantApiPort"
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

$sitePage = if ($Modelling) { "modelling.html" } else { "index.html" }
$siteUrl = "http://127.0.0.1:$selectedPort/frontend/dist/$sitePage"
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
