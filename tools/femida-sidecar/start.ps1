# Femida sidecar launcher: uvicorn on 127.0.0.1:4010.
# Heavy artifacts (venv, caches, logs) live under $env:FEMIDA_HOME.
# ASCII only (PowerShell 5.1 reads .ps1 as ANSI).
$ErrorActionPreference = 'Stop'

$workdir = $PSScriptRoot
if (-not $env:FEMIDA_HOME) {
    Write-Output 'FEMIDA_HOME is not set: point it at a directory outside the repo for venv, caches and logs.'
    exit 1
}
$base = $env:FEMIDA_HOME
$logDir = Join-Path $base 'logs'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $base 'tmp') | Out-Null

$env:UV_PROJECT_ENVIRONMENT = Join-Path $base 'venv'
$env:UV_CACHE_DIR = Join-Path $base 'uv-cache'
$env:UV_SYSTEM_CERTS = '1'
$env:HF_HOME = Join-Path $base 'hf-cache'
$env:TORCH_HOME = Join-Path $base 'hf-cache\torch'
$env:TEMP = Join-Path $base 'tmp'
$env:TMP = Join-Path $base 'tmp'
$env:PYTHONUTF8 = '1'
# The model must already be cached; the service runs without network.
$env:HF_HUB_OFFLINE = '1'
$env:TRANSFORMERS_OFFLINE = '1'
$env:TOKENIZERS_PARALLELISM = 'false'

$pidFile = Join-Path $logDir 'sidecar.pid'
if (Test-Path $pidFile) {
    $old = (Get-Content $pidFile -ErrorAction SilentlyContinue | Select-Object -First 1)
    if ($old -and (Get-Process -Id $old -ErrorAction SilentlyContinue)) {
        Write-Output "Already running with PID $old"
        exit 0
    }
}

$python = Join-Path $env:UV_PROJECT_ENVIRONMENT 'Scripts\python.exe'
if (-not (Test-Path $python)) {
    Write-Output "venv python not found: $python (run uv sync first)"
    exit 1
}

$proc = Start-Process -FilePath $python `
    -ArgumentList '-m', 'uvicorn', 'sidecar.main:app', '--host', '127.0.0.1', '--port', '4010' `
    -WorkingDirectory $workdir -WindowStyle Hidden -PassThru `
    -RedirectStandardOutput (Join-Path $logDir 'sidecar.log') `
    -RedirectStandardError (Join-Path $logDir 'sidecar.err.log')
$proc.Id | Out-File -Encoding ascii $pidFile
Write-Output "Started PID $($proc.Id) on 127.0.0.1:4010; log: $logDir\sidecar.log; stderr: $logDir\sidecar.err.log"
