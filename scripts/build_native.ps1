$ErrorActionPreference = "Stop"

$RepoRoot = Split-Path -Parent $PSScriptRoot
$RustDir = Join-Path $RepoRoot "native\rust_core"
$BinDir = Join-Path $RepoRoot "native\bin"
$OutExe = Join-Path $BinDir "next_moves_core.exe"

$MingwBin = "C:\msys64\mingw64\bin"
if (Test-Path $MingwBin) {
    $env:PATH = "$MingwBin;$env:PATH"
    $GccExe = Join-Path $MingwBin "gcc.exe"
    $ArExe = Join-Path $MingwBin "ar.exe"
    if (Test-Path $GccExe) { $env:CC = $GccExe }
    if (Test-Path $ArExe) { $env:AR = $ArExe }
}

$ToolchainArgs = @()
$Toolchains = & rustup toolchain list 2>$null
if ($Toolchains -match "stable-x86_64-pc-windows-gnu") {
    $ToolchainArgs = @("+stable-x86_64-pc-windows-gnu")
}

Push-Location $RustDir
try {
    Write-Host "[next_moves_core] Running cargo test..."
    & cargo @ToolchainArgs test
    if ($LASTEXITCODE -ne 0) {
        throw "cargo test failed with exit code $LASTEXITCODE"
    }

    Write-Host "[next_moves_core] Building release binary..."
    & cargo @ToolchainArgs build --release
    if ($LASTEXITCODE -ne 0) {
        throw "cargo build --release failed with exit code $LASTEXITCODE"
    }
}
finally {
    Pop-Location
}

$BuiltExe = Join-Path $RustDir "target\release\next_moves_core.exe"
if (-not (Test-Path $BuiltExe)) {
    throw "Expected compiled binary not found at $BuiltExe"
}

if (-not (Test-Path $BinDir)) {
    New-Item -ItemType Directory -Path $BinDir -Force | Out-Null
}
Copy-Item -Path $BuiltExe -Destination $OutExe -Force

Write-Host "[next_moves_core] Verifying $OutExe --help..."
& $OutExe --help
if ($LASTEXITCODE -ne 0) {
    throw "Binary verification failed with exit code $LASTEXITCODE"
}

$Info = Get-Item $OutExe
Write-Host "[next_moves_core] Built $($Info.FullName) ($($Info.Length) bytes)"

$LauncherSrc = Join-Path $RepoRoot "native\launcher\launch.c"
$LauncherOut = Join-Path $BinDir "launch.exe"
$LauncherRes = Join-Path $RepoRoot "native\launcher\launch_res.o"
if ((Test-Path $LauncherSrc) -and (Test-Path $GccExe)) {
    Write-Host "[launch.exe] Compiling native Windows GUI launcher..."
    if (Test-Path $LauncherRes) {
        & $GccExe -O2 -Wall -Wextra -mwindows -s $LauncherSrc $LauncherRes -o $LauncherOut -lgdi32 -lshell32 -lws2_32
    } else {
        & $GccExe -O2 -Wall -Wextra -mwindows -s $LauncherSrc -o $LauncherOut -lgdi32 -lshell32 -lws2_32
    }
    if ($LASTEXITCODE -ne 0) {
        throw "gcc failed compiling launch.c with exit code $LASTEXITCODE"
    }
    $LInfo = Get-Item $LauncherOut
    Write-Host "[launch.exe] Built $($LInfo.FullName) ($($LInfo.Length) bytes)"
}
