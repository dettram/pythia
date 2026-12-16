param(
  [Parameter(Mandatory = $true)][string]$Src,
  [Parameter(Mandatory = $true)][string]$Dst,
  [int]$Height = 0,   # обрезать сверху до этой высины; 0 — без обрезки
  [int]$Quality = 92,
  [double]$Scale = 1  # масштабирование (для растров во вложениях хранилища)
)
# Обрезает/масштабирует изображение и сохраняет JPEG заданного качества.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$img = [System.Drawing.Image]::FromFile($Src)
$cropH = if ($Height -gt 0) { [Math]::Min($Height, $img.Height) } else { $img.Height }
$srcRect = New-Object System.Drawing.Rectangle 0, 0, $img.Width, $cropH
$w = [int][Math]::Round($img.Width * $Scale)
$h = [int][Math]::Round($cropH * $Scale)
$bmp = New-Object System.Drawing.Bitmap $w, $h
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
$g.DrawImage($img, (New-Object System.Drawing.Rectangle 0, 0, $w, $h), $srcRect, [System.Drawing.GraphicsUnit]::Pixel)
$g.Dispose()
$img.Dispose()

$codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' } | Select-Object -First 1
$params = New-Object System.Drawing.Imaging.EncoderParameters 1
$params.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter -ArgumentList ([System.Drawing.Imaging.Encoder]::Quality), ([long]$Quality)
$bmp.Save($Dst, $codec, $params)
$bmp.Dispose()
Write-Output ("{0} {1}x{2} {3} bytes" -f (Split-Path $Dst -Leaf), $w, $h, (Get-Item $Dst).Length)
