[CmdletBinding()]
param(
  [string]$OutDir = "",
  [switch]$SkipTests
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
if ([string]::IsNullOrWhiteSpace($OutDir)) {
  $OutDir = Join-Path $scriptDir "dist"
}
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

Push-Location $scriptDir
try {
  if (-not $SkipTests) {
    $env:CGO_ENABLED = "0"
    go test -count=1 ./...
    if ($LASTEXITCODE -ne 0) { throw "go test failed" }
  }
  $env:CGO_ENABLED = "0"
  $exe = Join-Path $OutDir "agy-fast.exe"
  go build -trimpath -ldflags "-s -w" -o $exe ./cmd/agy-fast
  if ($LASTEXITCODE -ne 0) { throw "go build failed" }
  $sizeMB = [Math]::Round((Get-Item $exe).Length / 1MB, 2)
  Write-Host "[agy-fast] Built $exe ($sizeMB MB)"
} finally {
  Pop-Location
}
