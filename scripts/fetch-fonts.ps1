$ErrorActionPreference = 'Stop'
$outDir = Join-Path (Split-Path -Parent $PSScriptRoot) 'apps\web\public\fonts'
New-Item -ItemType Directory -Force -Path $outDir | Out-Null

$ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36'
$cssUrl = 'https://fonts.googleapis.com/css2?family=Golos+Text:wght@400..900&display=swap'
$css = (Invoke-WebRequest -Uri $cssUrl -UserAgent $ua -UseBasicParsing).Content
[System.IO.File]::WriteAllText((Join-Path $outDir 'golos-text.css'), $css, (New-Object System.Text.UTF8Encoding($false)))

$blocks = [regex]::Matches($css, '/\*\s*(?<subset>[\w-]+)\s*\*/\s*@font-face\s*\{(?<body>.*?)\}', 'Singleline')
foreach ($block in $blocks) {
  $subset = $block.Groups['subset'].Value
  $body = $block.Groups['body'].Value
  $url = [regex]::Match($body, 'url\((?<u>[^)]+)\)').Groups['u'].Value.Trim("'", '"')
  if (-not $url) { continue }
  $file = "golos-text-$subset.woff2"
  Invoke-WebRequest -Uri $url -OutFile (Join-Path $outDir $file) -UseBasicParsing
  Write-Output "$file $((Get-Item (Join-Path $outDir $file)).Length) bytes"
}

$license = (Invoke-WebRequest -Uri 'https://raw.githubusercontent.com/google/fonts/main/ofl/golostext/OFL.txt' -UseBasicParsing).Content
[System.IO.File]::WriteAllText((Join-Path $outDir 'OFL.txt'), $license, (New-Object System.Text.UTF8Encoding($false)))
Write-Output "license chars=$($license.Length)"
