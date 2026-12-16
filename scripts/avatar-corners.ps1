# Аватар организации theta-oracle (знак у имени репозитория): уголки плитки за пределами скругления — прозрачные.
# Снимок headless Edge кладёт белый фон; кольцо знака (#F8FAFD) — не чистый
# белый, поэтому MakeTransparent трогает только фон.
param(
  [string]$Path = 'brand\logo\pythia-repo-avatar.png'
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$full = if ([System.IO.Path]::IsPathRooted($Path)) { $Path } else { Join-Path (Split-Path -Parent $PSScriptRoot) $Path }
$source = [System.Drawing.Image]::FromFile($full)
$out = New-Object System.Drawing.Bitmap $source.Width, $source.Height
$graphics = [System.Drawing.Graphics]::FromImage($out)
$graphics.DrawImage($source, 0, 0, $source.Width, $source.Height)
$graphics.Dispose()
$source.Dispose()
$out.MakeTransparent([System.Drawing.Color]::White)
$out.Save($full, [System.Drawing.Imaging.ImageFormat]::Png)
$corner = $out.GetPixel(2, 2)
$out.Dispose()
Write-Output ("{0}: уголок A={1} (0 значит прозрачный)" -f (Split-Path $full -Leaf), $corner.A)
