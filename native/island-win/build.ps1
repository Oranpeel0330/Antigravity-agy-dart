[CmdletBinding()]
param(
  [string]$OutDir = "",
  [ValidateSet("Release", "Debug")]
  [string]$Config = "Release",
  [switch]$RunTests,
  [switch]$SkipTests,
  [switch]$RunTestsOnly
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$repoDir = Resolve-Path (Join-Path $scriptDir "..\..")
$srcDir = Join-Path $scriptDir "src"
$testsDir = Join-Path $scriptDir "tests"

if ([string]::IsNullOrWhiteSpace($OutDir)) {
  $OutDir = Join-Path $scriptDir "dist"
}
if (-not [System.IO.Path]::IsPathRooted($OutDir)) {
  $OutDir = Join-Path (Get-Location).Path $OutDir
}

function Find-VcVars64 {
  $vswhereCandidates = @(
    (Join-Path ${env:ProgramFiles(x86)} "Microsoft Visual Studio\Installer\vswhere.exe"),
    (Join-Path $env:ProgramFiles "Microsoft Visual Studio\Installer\vswhere.exe")
  )
  $vswhere = $null
  foreach ($cand in $vswhereCandidates) {
    if ($cand -and (Test-Path $cand)) {
      $vswhere = $cand
      break
    }
  }
  if (-not $vswhere) {
    $cmd = Get-Command "vswhere.exe" -ErrorAction SilentlyContinue
    if ($cmd) { $vswhere = $cmd.Source }
  }
  if ($vswhere) {
    $installPath = & $vswhere -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath 2>$null
    if ($installPath) {
      $installPath = ($installPath | Select-Object -First 1).Trim()
      $vcVars = Join-Path $installPath "VC\Auxiliary\Build\vcvars64.bat"
      if (Test-Path $vcVars) { return $vcVars }
    }
  }
  $fallbackRoots = @(
    "C:\Program Files\Microsoft Visual Studio\2022\Enterprise",
    "C:\Program Files\Microsoft Visual Studio\2022\Professional",
    "C:\Program Files\Microsoft Visual Studio\2022\Community",
    "C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools",
    "C:\Program Files\Microsoft Visual Studio\2022\BuildTools"
  )
  foreach ($root in $fallbackRoots) {
    $vcVars = Join-Path $root "VC\Auxiliary\Build\vcvars64.bat"
    if (Test-Path $vcVars) { return $vcVars }
  }
  return $null
}

function Import-VcVarsEnvironment([string]$vcVarsPath) {
  $cmdLine = "`"$vcVarsPath`" >nul && set"
  $lines = & cmd.exe /d /s /c $cmdLine 2>&1
  if ($LASTEXITCODE -ne 0) {
    throw "vcvars64.bat failed with exit code $LASTEXITCODE"
  }
  foreach ($line in $lines) {
    $s = [string]$line
    $eq = $s.IndexOf('=')
    if ($eq -gt 0) {
      $k = $s.Substring(0, $eq)
      $v = $s.Substring($eq + 1)
      [System.Environment]::SetEnvironmentVariable($k, $v, "Process")
    }
  }
}

$vcVarsPath = Find-VcVars64
if (-not $vcVarsPath) {
  Write-Error "Visual Studio 2022 C++ x64 toolset (vcvars64.bat) not found. Install BuildTools with Microsoft.VisualStudio.Component.VC.Tools.x86.x64."
  exit 1
}

Write-Host "[island-build] Loading MSVC x64 environment from $vcVarsPath"
Import-VcVarsEnvironment $vcVarsPath

$sdkDir = $env:WindowsSdkDir
$sdkVer = $env:WindowsSDKVersion
if ([string]::IsNullOrWhiteSpace($sdkDir) -or -not (Test-Path $sdkDir)) {
  Write-Error "Windows 10/11 SDK not found (`$env:WindowsSdkDir is empty). Install via elevated PowerShell: & 'C:\Program Files (x86)\Microsoft Visual Studio\Installer\setup.exe' modify --installPath 'C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools' --add Microsoft.VisualStudio.Component.Windows11SDK.22621 --passive --norestart"
  exit 1
}

foreach ($tool in @("cl.exe", "link.exe", "rc.exe", "dumpbin.exe")) {
  if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) {
    Write-Error "Required build tool '$tool' not found on PATH after vcvars64.bat. Verify Windows 11 SDK + MSVC installation."
    exit 1
  }
}

$includeDirs = @($env:INCLUDE -split ';' | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })
foreach ($hdr in @("d2d1.h", "dwrite.h", "wincodec.h", "winhttp.h")) {
  $found = $false
  foreach ($d in $includeDirs) {
    if (Test-Path (Join-Path $d $hdr)) {
      $found = $true
      break
    }
  }
  if (-not $found) {
    Write-Error "Required Windows SDK header '$hdr' not found in INCLUDE. Install Microsoft.VisualStudio.Component.Windows11SDK.22621."
    exit 1
  }
}

Write-Host "[island-build] SDK ready: $sdkDir ($sdkVer)"

# Read version from agy-dart/package.json
$pkgJsonPath = Join-Path $repoDir "package.json"
$verMajor = 1; $verMinor = 21; $verPatch = 0; $verBuild = 0
if (Test-Path $pkgJsonPath) {
  $pkg = Get-Content -Raw -Encoding UTF8 $pkgJsonPath | ConvertFrom-Json
  if ($pkg -and $pkg.version -match '^(\d+)\.(\d+)\.(\d+)') {
    $verMajor = [int]$Matches[1]
    $verMinor = [int]$Matches[2]
    $verPatch = [int]$Matches[3]
  }
}
$verStr = "$verMajor.$verMinor.$verPatch.$verBuild"

# Decode forbidden commercial/system font names (open-source-font.md compliance gate)
function Get-ForbiddenFontTerms {
  $encoded = @(
    "TWljcm9zb2Z0IFlhSGVp", "TWljcm9zb2Z0IFlhSGVpIFVJ", "5b6u6L2v6ZuF6buR",
    "UGluZ0ZhbmcgU0M=", "SGlyYWdpbm8gU2FucyBHQg==", "U1RTb25n", "U1RaaG9uZ3Nvbmc=",
    "U29uZ3RpIFND", "U2ltU3Vu", "U2ltSGVp", "RmFuZ1Nvbmc=", "S2FpVGk=", "RGVuZ1hpYW4=",
    "5Y2O5paH", "5pa55q2j", "5rGJ5Luq",
    "QmFobnNjaHJpZnQ=", "Q29uc29sYXM=", "U2Vnb2UgVUk=", "QXJpYWw=", "SGVsdmV0aWNh",
    "SGVsdmV0aWNhIE5ldWU=", "VGltZXMgTmV3IFJvbWFu", "Q2FtYnJpYQ==", "R2VvcmdpYQ==",
    "RElOIEFsdGVybmF0ZQ==", "U0YgUHJv", "U0YgTW9ubw==", "TWVubG8=", "TW9uYWNv",
    "bXN5aC50dGM=", "bXN5aGJkLnR0Yw==", "c2ltc3VuLnR0Yw==", "U1RTT05HLlRURg==",
    "YXJpYWwudHRm", "YmFobnNjaHJpZnQudHRm", "Y29uc29sYWIudHRm"
  )
  $terms = New-Object System.Collections.Generic.List[string]
  foreach ($b64 in $encoded) {
    $terms.Add([System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($b64)))
  }
  return $terms.ToArray()
}

function Assert-NoForbiddenFontsInSources([string]$dir) {
  $terms = Get-ForbiddenFontTerms
  $files = Get-ChildItem -Path $dir -Recurse -File
  $violations = New-Object System.Collections.Generic.List[string]
  foreach ($f in $files) {
    $txt = Get-Content -Raw -Encoding UTF8 $f.FullName
    foreach ($term in $terms) {
      if ($txt.IndexOf($term, [System.StringComparison]::OrdinalIgnoreCase) -ge 0) {
        $violations.Add("$($f.Name): matched forbidden font token")
      }
    }
  }
  if ($violations.Count -gt 0) {
    Write-Error ("Forbidden font compliance failure in src/: " + ($violations -join "; "))
    exit 1
  }
  Write-Host "[island-build] Source font compliance check: PASS (Source Han Sans CN only)"
}

function Assert-NoForbiddenFontsInBinary([string]$exeFile) {
  $terms = Get-ForbiddenFontTerms
  $bytes = [System.IO.File]::ReadAllBytes($exeFile)
  $utf8Text = [System.Text.Encoding]::UTF8.GetString($bytes)
  $utf16Text = [System.Text.Encoding]::Unicode.GetString($bytes)
  foreach ($term in $terms) {
    if ($utf8Text.IndexOf($term, [System.StringComparison]::OrdinalIgnoreCase) -ge 0 -or
        $utf16Text.IndexOf($term, [System.StringComparison]::OrdinalIgnoreCase) -ge 0) {
      Write-Error "Forbidden font compliance failure in binary: $exeFile contains disallowed font string."
      exit 1
    }
  }
  if ($utf16Text.IndexOf("Source Han Sans CN", [System.StringComparison]::Ordinal) -lt 0) {
    Write-Error "Expected 'Source Han Sans CN' wide string not found in compiled binary $exeFile."
    exit 1
  }
  Write-Host "[island-build] Binary font compliance check: PASS"
}

function Assert-ZeroCrtDependencies([string]$exeFile) {
  $out = & dumpbin.exe /nologo /dependents $exeFile 2>&1
  if ($LASTEXITCODE -ne 0) {
    Write-Error "dumpbin /dependents failed on $exeFile"
    exit 1
  }
  $dlls = New-Object System.Collections.Generic.List[string]
  foreach ($line in $out) {
    $s = ([string]$line).Trim()
    if ($s -match '^[A-Za-z0-9_.\-]+\.dll$') {
      $dlls.Add($s.ToLowerInvariant())
    }
  }
  if ($dlls.Count -eq 0) {
    Write-Error "dumpbin returned zero DLL dependents for $exeFile"
    exit 1
  }
  $forbiddenPatterns = @('^vcruntime', '^msvcp', '^ucrtbase', '^api-ms-win-crt-', '^concrt', '^vccorlib', '^mfc')
  $allowedSystemDlls = @(
    "kernel32.dll", "user32.dll", "gdi32.dll", "d2d1.dll", "dwrite.dll",
    "windowscodecs.dll", "winhttp.dll", "ole32.dll", "shell32.dll",
    "dwmapi.dll", "comctl32.dll", "advapi32.dll", "ntdll.dll", "shlwapi.dll"
  )
  foreach ($dll in $dlls) {
    foreach ($pat in $forbiddenPatterns) {
      if ($dll -match $pat) {
        Write-Error "Static /MT violation: $exeFile imports forbidden CRT DLL '$dll'"
        exit 1
      }
    }
    if ($allowedSystemDlls -notcontains $dll) {
      Write-Error "Unexpected DLL dependency in ${exeFile}: '$dll' (not in Windows 10/11 system allowlist)"
      exit 1
    }
  }
  Write-Host ("[island-build] DLL dependents (" + $dlls.Count + "): " + ($dlls -join ", "))
}

# Pre-compile source font check
Assert-NoForbiddenFontsInSources $srcDir

$tmpBuildRoot = Join-Path ([System.IO.Path]::GetTempPath()) ("agy-dart-island-build-" + [Guid]::NewGuid().ToString("N"))
$appObjDir = Join-Path $tmpBuildRoot "app"
$testObjDir = Join-Path $tmpBuildRoot "test"
New-Item -ItemType Directory -Force -Path $appObjDir | Out-Null
New-Item -ItemType Directory -Force -Path $testObjDir | Out-Null

try {
  # 1. Build & Run C++ unit tests
  if (-not $SkipTests) {
    Write-Host "[island-build] Building C++ unit tests..."
    $testSources = @(
      (Join-Path $srcDir "config.cpp"),
      (Join-Path $srcDir "json.cpp"),
      (Join-Path $srcDir "themes.cpp"),
      (Join-Path $srcDir "spring.cpp"),
      (Join-Path $srcDir "state.cpp"),
      (Join-Path $srcDir "net_client.cpp"),
      (Join-Path $srcDir "renderer.cpp"),
      (Join-Path $testsDir "unit_tests.cpp")
    )
    $testCflags = @(
      "/nologo", "/std:c++20", "/O2", "/MT", "/W4", "/WX", "/utf-8", "/EHsc",
      "/DNDEBUG", "/DUNICODE", "/D_UNICODE", "/DWIN32_LEAN_AND_MEAN", "/DNOMINMAX", "/D_WIN32_WINNT=0x0A00",
      "/Gy", "/Gw", "/GS", "/guard:cf", "/I$srcDir", "/Fo$testObjDir\", "/c"
    )
    & cl.exe @testCflags @testSources
    if ($LASTEXITCODE -ne 0) {
      Write-Error "cl.exe failed compiling unit tests (exit $LASTEXITCODE)"
      exit $LASTEXITCODE
    }
    $testObjs = Get-ChildItem -Path $testObjDir -Filter "*.obj" | ForEach-Object { $_.FullName }
    $testExe = Join-Path $testObjDir "island_unit_tests.exe"
    & link.exe /NOLOGO /SUBSYSTEM:CONSOLE /OPT:REF /OPT:ICF /DYNAMICBASE /NXCOMPAT /HIGHENTROPYVA /GUARD:CF "/OUT:$testExe" @testObjs kernel32.lib user32.lib gdi32.lib d2d1.lib dwrite.lib windowscodecs.lib winhttp.lib ole32.lib
    if ($LASTEXITCODE -ne 0) {
      Write-Error "link.exe failed linking unit tests (exit $LASTEXITCODE)"
      exit $LASTEXITCODE
    }
    Write-Host "[island-build] Running C++ unit tests..."
    & $testExe
    if ($LASTEXITCODE -ne 0) {
      Write-Error "C++ unit tests failed (exit $LASTEXITCODE)"
      exit $LASTEXITCODE
    }
  }

  if ($RunTestsOnly) {
    Write-Host "[island-build] -RunTestsOnly completed cleanly."
    exit 0
  }

  # 2. Compile VS_VERSION_INFO resource (no RT_MANIFEST inside .rc)
  $rcPath = Join-Path $srcDir "resource.rc"
  $resPath = Join-Path $appObjDir "resource.res"
  Write-Host "[island-build] Compiling resource.rc (v$verStr)..."
  & rc.exe /nologo "/DVER_MAJOR=$verMajor" "/DVER_MINOR=$verMinor" "/DVER_PATCH=$verPatch" "/DVER_BUILD=$verBuild" "/fo$resPath" $rcPath
  if ($LASTEXITCODE -ne 0) {
    Write-Error "rc.exe failed (exit $LASTEXITCODE)"
    exit $LASTEXITCODE
  }

  # 3. Compile main WinExe
  New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
  $exePath = Join-Path $OutDir "agy-dart-island-win-x64.exe"
  $manifestPath = Join-Path $srcDir "app.manifest"

  $appSources = @(
    (Join-Path $srcDir "config.cpp"),
    (Join-Path $srcDir "json.cpp"),
    (Join-Path $srcDir "themes.cpp"),
    (Join-Path $srcDir "spring.cpp"),
    (Join-Path $srcDir "state.cpp"),
    (Join-Path $srcDir "net_client.cpp"),
    (Join-Path $srcDir "renderer.cpp"),
    (Join-Path $srcDir "win32_host.cpp"),
    (Join-Path $srcDir "main.cpp")
  )

  if ($Config -eq "Release") {
    $appCflags = @(
      "/nologo", "/std:c++20", "/O2", "/MT", "/W4", "/WX", "/utf-8", "/EHsc",
      "/DNDEBUG", "/DUNICODE", "/D_UNICODE", "/DWIN32_LEAN_AND_MEAN", "/DNOMINMAX", "/D_WIN32_WINNT=0x0A00",
      "/GL", "/Gy", "/Gw", "/GS", "/guard:cf", "/I$srcDir", "/Fo$appObjDir\", "/c"
    )
  } else {
    $appCflags = @(
      "/nologo", "/std:c++20", "/Od", "/Zi", "/MTd", "/W4", "/WX", "/utf-8", "/EHsc",
      "/D_DEBUG", "/DUNICODE", "/D_UNICODE", "/DWIN32_LEAN_AND_MEAN", "/DNOMINMAX", "/D_WIN32_WINNT=0x0A00",
      "/GS", "/guard:cf", "/I$srcDir", "/Fo$appObjDir\", "/Fd$appObjDir\vc.pdb", "/c"
    )
  }

  Write-Host "[island-build] Compiling agy-dart-island-win-x64.exe ($Config)..."
  & cl.exe @appCflags @appSources
  if ($LASTEXITCODE -ne 0) {
    Write-Error "cl.exe failed compiling main exe (exit $LASTEXITCODE)"
    exit $LASTEXITCODE
  }

  $appObjs = Get-ChildItem -Path $appObjDir -Filter "*.obj" | ForEach-Object { $_.FullName }
  $sysLibs = @(
    "kernel32.lib", "user32.lib", "gdi32.lib", "d2d1.lib", "dwrite.lib",
    "windowscodecs.lib", "winhttp.lib", "ole32.lib"
  )

  if ($Config -eq "Release") {
    $linkFlags = @(
      "/NOLOGO", "/SUBSYSTEM:WINDOWS", "/LTCG", "/OPT:REF", "/OPT:ICF",
      "/DYNAMICBASE", "/NXCOMPAT", "/HIGHENTROPYVA", "/GUARD:CF",
      "/MANIFEST:EMBED", "/MANIFESTINPUT:$manifestPath", "/OUT:$exePath"
    )
  } else {
    $linkFlags = @(
      "/NOLOGO", "/SUBSYSTEM:WINDOWS", "/DEBUG",
      "/DYNAMICBASE", "/NXCOMPAT", "/HIGHENTROPYVA", "/GUARD:CF",
      "/MANIFEST:EMBED", "/MANIFESTINPUT:$manifestPath", "/OUT:$exePath"
    )
  }

  Write-Host "[island-build] Linking $exePath..."
  & link.exe @linkFlags @appObjs $resPath @sysLibs
  if ($LASTEXITCODE -ne 0) {
    Write-Error "link.exe failed (exit $LASTEXITCODE)"
    exit $LASTEXITCODE
  }

  # 4. Post-build verification gates
  $fi = Get-Item $exePath
  $sizeBytes = $fi.Length
  $sizeKb = [Math]::Round($sizeBytes / 1024.0, 1)
  $sha256 = (Get-FileHash -Algorithm SHA256 $exePath).Hash.ToLowerInvariant()
  Write-Host "[island-build] Built: $exePath ($sizeKb KB / $sizeBytes bytes, sha256=$sha256)"

  Assert-ZeroCrtDependencies $exePath
  Assert-NoForbiddenFontsInBinary $exePath

  if ($Config -eq "Release" -and $sizeBytes -gt 1048576) {
    Write-Error "Binary size gate failed: $sizeBytes bytes exceeds 1.0 MB (1048576 bytes) limit."
    exit 1
  }
  Write-Host "[island-build] Size gate: PASS ($sizeKb KB <= 1024 KB)"
  Write-Host "[island-build] ALL GATES PASSED."
} finally {
  if (Test-Path $tmpBuildRoot) {
    Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $tmpBuildRoot
  }
}
