param(
  [string]$Out = 'brand\screens\home-porcelain.png',
  [int]$Width = 1360,
  [int]$Height = 1100,
  [switch]$Dark,
  [string]$Tab = '',
  [string]$Url = 'http://localhost:5173/',
  # Узкий экран: страница вкладывается в рамку этого размера (у headless Edge окно не уже ~500 px).
  [int]$FrameWidth = 0,
  [int]$FrameHeight = 0,
  # Виртуальное время до снимка, мс: разные значения дают разные фазы анимаций.
  [int]$Budget = 15000
)
# Снимок приложения headless Edge — не зависит от видимого окна. Тема «Графит» — флагом -Dark,
# экран — параметром -Tab (stories, weather, wiki, monitor): вкладка читается из адреса (#tab).
$ErrorActionPreference = 'Stop'
if ($Tab -ne '') { $Url = $Url.TrimEnd('/') + '/#' + $Tab }
$edge = 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
if (-not (Test-Path $edge)) { $edge = 'C:\Program Files\Microsoft\Edge\Application\msedge.exe' }
$root = Split-Path -Parent $PSScriptRoot
if ([System.IO.Path]::IsPathRooted($Out)) { $target = $Out } else { $target = Join-Path $root $Out }
New-Item -ItemType Directory -Force -Path (Split-Path $target) | Out-Null
if (Test-Path $target) { Remove-Item $target }

$shootUrl = $Url
if ($FrameWidth -gt 0) {
  $frameHeight = $FrameHeight
  if ($frameHeight -le 0) { $frameHeight = $Height }
  $wrapper = [System.IO.Path]::ChangeExtension($target, '.html')
  $html = '<!doctype html><html><body style="margin:0;background:#888"><iframe src="' + $Url + '" style="width:' + $FrameWidth + 'px;height:' + $frameHeight + 'px;border:0;display:block"></iframe></body></html>'
  [System.IO.File]::WriteAllText($wrapper, $html, (New-Object System.Text.UTF8Encoding($false)))
  $shootUrl = 'file:///' + ($wrapper -replace '\\', '/')
}

$flags = @('--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1', "--virtual-time-budget=$Budget")
if ($Dark) { $flags = @('--force-dark-mode') + $flags }
$flags += @("--window-size=$Width,$Height", "--screenshot=$target", $shootUrl)

$previous = $ErrorActionPreference
$ErrorActionPreference = 'SilentlyContinue'
& $edge @flags 2>&1 | Out-Null
$ErrorActionPreference = $previous
if (-not (Test-Path $target)) { throw 'shot failed' }
Write-Output ("{0} {1}x{2} {3} bytes" -f $Out, $Width, $Height, (Get-Item $target).Length)
