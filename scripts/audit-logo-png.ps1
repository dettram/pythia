$ErrorActionPreference = 'Stop'
# Пиксельный аудит растров знака: размер холста и габарит непрозрачной области (±1 px).
# Ловит растры, испорченные при рендере: не тот масштаб, обрезанные края, «ужатое» окно Edge.
Add-Type -AssemblyName System.Drawing
$logoDir = Join-Path (Split-Path -Parent $PSScriptRoot) 'brand\logo'

# файл → ширина, высота, x0, x1, y0, y1 (габарит непрозрачного, по геометрии генератора)
$expected = @{
  'pythia-mark@4x.png'           = @(400, 400, 20, 379, 20, 379)
  'pythia-mark-nodes@4x.png'     = @(400, 400, 24, 375, 24, 375)
  'pythia-wordmark@4x.png'       = @(1840, 400, 0, 1838, 0, 399)
  'pythia-wordmark-light@4x.png' = @(1840, 400, 0, 1838, 0, 399)
  'pythia-logo@2x.png'           = @(1308, 300, 15, 1306, 15, 284)
  'pythia-logo-light@2x.png'     = @(1308, 300, 15, 1306, 15, 284)
  'pythia-app-icon.png'          = @(512, 512, 0, 511, 0, 511)
  'apple-touch-icon.png'         = @(180, 180, 0, 179, 0, 179)
  'favicon-64.png'               = @(64, 64, 0, 63, 0, 63)
}

$failed = 0
foreach ($name in $expected.Keys | Sort-Object) {
  $path = Join-Path $logoDir $name
  if (-not (Test-Path $path)) { Write-Output "FAIL $name : missing"; $failed++; continue }
  $bmp = New-Object System.Drawing.Bitmap $path
  $minX = $bmp.Width; $minY = $bmp.Height; $maxX = -1; $maxY = -1
  for ($y = 0; $y -lt $bmp.Height; $y++) {
    for ($x = 0; $x -lt $bmp.Width; $x++) {
      if ($bmp.GetPixel($x, $y).A -gt 8) {
        if ($x -lt $minX) { $minX = $x }; if ($x -gt $maxX) { $maxX = $x }
        if ($y -lt $minY) { $minY = $y }; if ($y -gt $maxY) { $maxY = $y }
      }
    }
  }
  $got = @($bmp.Width, $bmp.Height, $minX, $maxX, $minY, $maxY)
  $bmp.Dispose()
  $want = $expected[$name]
  $ok = $true
  for ($i = 0; $i -lt 6; $i++) { if ([Math]::Abs($got[$i] - $want[$i]) -gt 1) { $ok = $false } }
  if ($ok) { Write-Output ("ok   {0}: {1}x{2}, ink x {3}-{4}, y {5}-{6}" -f $name, $got[0], $got[1], $got[2], $got[3], $got[4], $got[5]) }
  else { Write-Output ("FAIL {0}: got {1}, want {2}" -f $name, ($got -join ','), ($want -join ',')); $failed++ }
}
if ($failed -gt 0) { exit 1 }
Write-Output 'PNG AUDIT OK'
