param(
    [string]$OutPath = (Join-Path $PSScriptRoot 'agy-dart-hook.exe')
)

$ErrorActionPreference = 'Stop'

function Find-MSVC {
    $clInPath = Get-Command cl.exe -ErrorAction SilentlyContinue
    if ($clInPath) {
        $binDir = Split-Path -Parent $clInPath.Source
        return (Split-Path -Parent (Split-Path -Parent (Split-Path -Parent $binDir)))
    }
    $roots = @(
        'D:\qwen\tools\msvc\VC\Tools\MSVC',
        'C:\Program Files\Microsoft Visual Studio\2022\BuildTools\VC\Tools\MSVC',
        'C:\Program Files\Microsoft Visual Studio\2022\Community\VC\Tools\MSVC',
        'C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Tools\MSVC'
    )
    foreach ($r in $roots) {
        if (Test-Path $r) {
            $vers = Get-ChildItem $r -Directory | Sort-Object Name -Descending
            foreach ($v in $vers) {
                $cl = Join-Path $v.FullName 'bin\Hostx64\x64\cl.exe'
                if (Test-Path $cl) { return $v.FullName }
            }
        }
    }
    throw "MSVC cl.exe not found; install Visual Studio Build Tools or set PATH."
}

function Find-WinSDK {
    $roots = @(
        'D:\Program Files\Windows Kits\10',
        'C:\Program Files (x86)\Windows Kits\10'
    )
    foreach ($r in $roots) {
        $inc = Join-Path $r 'Include'
        if (Test-Path $inc) {
            $vers = Get-ChildItem $inc -Directory | Where-Object { $_.Name -match '^10\.0\.' } | Sort-Object Name -Descending
            foreach ($v in $vers) {
                if ((Test-Path (Join-Path $v.FullName 'ucrt\stdio.h')) -and
                    (Test-Path (Join-Path $r "Lib\$($v.Name)\um\x64\kernel32.lib"))) {
                    return @{ Root = $r; Version = $v.Name }
                }
            }
        }
    }
    throw "Windows 10/11 SDK not found."
}

$msvcRoot = Find-MSVC
$sdk = Find-WinSDK
$sdkRoot = $sdk.Root
$sdkVer = $sdk.Version

$env:PATH    = "$msvcRoot\bin\Hostx64\x64;$env:PATH"
$env:INCLUDE = "$msvcRoot\include;$sdkRoot\Include\$sdkVer\ucrt;$sdkRoot\Include\$sdkVer\um;$sdkRoot\Include\$sdkVer\shared"
$env:LIB     = "$msvcRoot\lib\x64;$sdkRoot\Lib\$sdkVer\ucrt\x64;$sdkRoot\Lib\$sdkVer\um\x64"

$outDir = Split-Path -Parent $OutPath
if ($outDir -and -not (Test-Path $outDir)) {
    New-Item -ItemType Directory -Force $outDir | Out-Null
}

$src = @(
    (Join-Path $PSScriptRoot 'main.c'),
    (Join-Path $PSScriptRoot 'hook_json.c')
)
$objDir = Join-Path ([System.IO.Path]::GetTempPath()) "agy-dart-hook-$PID"
New-Item -ItemType Directory -Force -Path $objDir | Out-Null
try {
    & cl.exe /nologo /O2 /MT /W4 /WX /utf-8 "/Fo:$objDir\" "/Fe:$OutPath" @src kernel32.lib
    if ($LASTEXITCODE -ne 0) {
        throw "cl.exe failed with exit code $LASTEXITCODE"
    }
} finally {
    Remove-Item $objDir -Recurse -Force -ErrorAction SilentlyContinue
}

$info = Get-Item $OutPath
Write-Host "Built $($info.FullName) ($($info.Length) bytes)"
