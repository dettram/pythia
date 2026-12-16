# Femida sidecar stopper: kills the PID from the pid file (fallback: port 4010 owner).
$ErrorActionPreference = 'SilentlyContinue'

$logDir = if ($env:FEMIDA_HOME) { Join-Path $env:FEMIDA_HOME 'logs' } else { $null }
$pidFile = if ($logDir) { Join-Path $logDir 'sidecar.pid' } else { $null }
$stopped = $false

if ($pidFile -and (Test-Path $pidFile)) {
    $procId = Get-Content $pidFile | Select-Object -First 1
    if ($procId -and (Get-Process -Id $procId)) {
        # /T kills the whole process tree (the venv python.exe is a launcher
        # whose child is the real uvicorn process).
        taskkill /PID $procId /T /F | Out-Null
        $stopped = $true
    }
    Remove-Item $pidFile -Force
}

if (-not $stopped) {
    $conn = Get-NetTCPConnection -LocalPort 4010 -State Listen | Select-Object -First 1
    if ($conn) {
        taskkill /PID $conn.OwningProcess /T /F | Out-Null
        $stopped = $true
    }
}

if ($stopped) { Write-Output 'Stopped.' } else { Write-Output 'Not running.' }
