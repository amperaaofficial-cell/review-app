param([switch]$Lan, [switch]$LocalDatabase)

$ErrorActionPreference = 'Stop'
$projectRoot = $PSScriptRoot
$backendDir = Join-Path $projectRoot 'backend'
$frontendDir = Join-Path $projectRoot 'frontend'
$pythonPath = Join-Path $backendDir '.venv\Scripts\python.exe'
$cracoPath = Join-Path $frontendDir 'node_modules\@craco\craco\dist\bin\craco.js'

if (!(Test-Path -LiteralPath $pythonPath) -or !(Test-Path -LiteralPath $cracoPath)) {
    throw 'Install dependencies first. See docs/LOCAL_SETUP.md.'
}
$nodePath = (Get-Command node -ErrorAction Stop).Source
$listenHost = if ($Lan) { '0.0.0.0' } else { '127.0.0.1' }

function Test-LocalUrl([string]$Url) {
    try {
        $response = Invoke-WebRequest -UseBasicParsing -Uri $Url -TimeoutSec 3
        return $response.StatusCode -eq 200
    } catch {
        return $false
    }
}

$backendLogs = Join-Path $backendDir '.cache\logs'
$frontendLogs = Join-Path $frontendDir '.cache\logs'
New-Item -ItemType Directory -Force -Path $backendLogs, $frontendLogs | Out-Null

if (!(Test-LocalUrl 'http://localhost:8001/api/health')) {
    $savedMongoUrl, $savedCookieSecure = $env:MONGO_URL, $env:AUTH_COOKIE_SECURE
    try {
        if ($LocalDatabase) { $env:MONGO_URL = 'mongodb://127.0.0.1:27017' }
        if ($Lan) { $env:AUTH_COOKIE_SECURE = 'false' }
        $backendProcess = Start-Process -FilePath $pythonPath -WorkingDirectory $backendDir `
            -ArgumentList '-m', 'uvicorn', 'server:app', '--host', $listenHost, '--port', '8001' `
            -WindowStyle Hidden -PassThru `
            -RedirectStandardOutput (Join-Path $backendLogs 'backend.out.log') `
            -RedirectStandardError (Join-Path $backendLogs 'backend.err.log')
        $backendProcess.Id | Set-Content (Join-Path $backendLogs 'backend.pid')
        Write-Host "Starting backend (PID $($backendProcess.Id))..."
    } finally {
        $env:MONGO_URL, $env:AUTH_COOKIE_SECURE = $savedMongoUrl, $savedCookieSecure
    }
}

if (!(Test-LocalUrl 'http://localhost:3000')) {
    $savedBrowser, $savedHost, $savedPort = $env:BROWSER, $env:HOST, $env:PORT
    try {
        $env:BROWSER = 'none'
        $env:HOST = $listenHost
        $env:PORT = '3000'
        $frontendProcess = Start-Process -FilePath $nodePath -WorkingDirectory $frontendDir `
            -ArgumentList 'node_modules/@craco/craco/dist/bin/craco.js', 'start' `
            -WindowStyle Hidden -PassThru `
            -RedirectStandardOutput (Join-Path $frontendLogs 'frontend.out.log') `
            -RedirectStandardError (Join-Path $frontendLogs 'frontend.err.log')
        $frontendProcess.Id | Set-Content (Join-Path $frontendLogs 'frontend.pid')
        Write-Host "Starting frontend (PID $($frontendProcess.Id))..."
    } finally {
        $env:BROWSER, $env:HOST, $env:PORT = $savedBrowser, $savedHost, $savedPort
    }
}

$deadline = (Get-Date).AddSeconds(120)
do {
    $backendReady = Test-LocalUrl 'http://localhost:8001/api/health'
    $frontendReady = Test-LocalUrl 'http://localhost:3000'
    if ($backendReady -and $frontendReady) {
        Write-Host 'App:      http://localhost:3000'
        Write-Host 'API docs: http://localhost:8001/docs'
        Write-Host 'Servers are running in the background. Logs: backend/.cache/logs and frontend/.cache/logs.'
        return
    }
    Start-Sleep -Seconds 2
} while ((Get-Date) -lt $deadline)

throw 'Startup is not ready yet. Check backend/.cache/logs and frontend/.cache/logs for details.'
