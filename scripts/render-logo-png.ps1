$ErrorActionPreference = 'Stop'
$edge = 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
if (-not (Test-Path $edge)) { $edge = 'C:\Program Files\Microsoft\Edge\Application\msedge.exe' }
$root = Split-Path -Parent $PSScriptRoot
$logoDir = Join-Path $root 'brand\logo'
$webDir = Join-Path $root 'apps\web\public\brand'
$tmpDir = Join-Path $root 'brand\logo\.render'
New-Item -ItemType Directory -Force -Path $tmpDir | Out-Null
Add-Type -AssemblyName System.Drawing

function Render($svgName, $outName, $size) {
  # Вектор растеризуется в запрошенном размере (viewBox не меняется) — без ресэмплинга.
  # Размер берём из атрибутов корневого <svg>; окно меньше 500 px Edge ужимает, поэтому
  # мелкие растры получаем через Shrink.
  $svg = Get-Content -LiteralPath (Join-Path $logoDir $svgName) -Raw -Encoding UTF8
  $head = $svg.Substring(0, $svg.IndexOf('>'))
  $w = [int][regex]::Match($head, 'width="(\d+)"').Groups[1].Value
  $h = [int][regex]::Match($head, 'height="(\d+)"').Groups[1].Value
  if ($w -le 0 -or $h -le 0) { throw "no size in $svgName" }
  $sw = [int]$size
  $sh = [int]($size * $h / $w)
  $scaled = [regex]::Replace($head, "width=`"$w`" height=`"$h`"", "width=`"$sw`" height=`"$sh`"", 1) + $svg.Substring($svg.IndexOf('>'))
  $temp = Join-Path $tmpDir ($outName + '.svg')
  [System.IO.File]::WriteAllText($temp, $scaled, (New-Object System.Text.UTF8Encoding($false)))
  $out = Join-Path $logoDir $outName
  if (Test-Path $out) { Remove-Item $out }
  $url = 'file:///' + ($temp -replace '\\', '/')
  $previous = $ErrorActionPreference
  $ErrorActionPreference = 'SilentlyContinue'
  & $edge --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=1 --default-background-color=00000000 "--window-size=$sw,$sh" "--screenshot=$out" $url 2>&1 | Out-Null
  $ErrorActionPreference = $previous
  $exists = Test-Path $out
  Write-Output "$outName -> exists=$exists bytes=$(if ($exists) { (Get-Item $out).Length } else { 0 })"
}

function Shrink($fromName, $outName, $size) {
  # Мелкий растр — из четырёхкратного: качественное сжатие даёт ровные края.
  $src = [System.Drawing.Image]::FromFile((Join-Path $logoDir $fromName))
  $bmp = New-Object System.Drawing.Bitmap $size, $size
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
  $g.Clear([System.Drawing.Color]::Transparent)
  $g.DrawImage($src, (New-Object System.Drawing.Rectangle 0, 0, $size, $size))
  $g.Dispose()
  $src.Dispose()
  $out = Join-Path $logoDir $outName
  $bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
  Write-Output "$outName -> $size px"
}

# Экранные растры с прозрачным фоном; ширина в px.
Render 'pythia-mark.svg' 'pythia-mark@4x.png' 400
Render 'pythia-mark-nodes.svg' 'pythia-mark-nodes@4x.png' 400
Render 'pythia-wordmark.svg' 'pythia-wordmark@4x.png' 1840
Render 'pythia-wordmark-light.svg' 'pythia-wordmark-light@4x.png' 1840
Render 'pythia-logo.svg' 'pythia-logo@2x.png' 1308
Render 'pythia-logo-light.svg' 'pythia-logo-light@2x.png' 1308
Render 'pythia-app-icon.svg' 'pythia-app-icon.png' 512
Render 'pythia-app-icon.svg' '.icon-720.png' 720
Render 'pythia-app-icon.svg' '.icon-256.png' 256
Shrink '.icon-720.png' 'apple-touch-icon.png' 180
Shrink '.icon-256.png' 'favicon-64.png' 64
Shrink '.icon-720.png' 'pythia-app-icon-192.png' 192

Remove-Item $tmpDir -Recurse -Force
Remove-Item (Join-Path $logoDir '.icon-*.png')
Copy-Item (Join-Path $logoDir 'favicon-64.png') (Join-Path $webDir 'favicon-64.png') -Force
Copy-Item (Join-Path $logoDir 'apple-touch-icon.png') (Join-Path $webDir 'apple-touch-icon.png') -Force
Copy-Item (Join-Path $logoDir 'pythia-app-icon.png') (Join-Path $webDir 'pythia-app-icon-512.png') -Force
Copy-Item (Join-Path $logoDir 'pythia-app-icon-192.png') (Join-Path $webDir 'pythia-app-icon-192.png') -Force
