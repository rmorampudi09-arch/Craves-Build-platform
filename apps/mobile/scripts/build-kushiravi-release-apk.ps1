param(
  [switch]$SkipNpmCi,
  [switch]$PhoneOnly,
  [switch]$Bundle
)

$ErrorActionPreference = "Stop"

$scriptRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$mobileRoot = Split-Path -Parent $scriptRoot
$androidRoot = Join-Path $mobileRoot "android"
$appRoot = Join-Path $androidRoot "app"
$envFile = Join-Path $mobileRoot ".env"
$envExample = Join-Path $mobileRoot ".env.example"
$keystore = Join-Path $appRoot "debug.keystore"
$releaseDir = Join-Path $appRoot "build\outputs\apk\release"
$unsignedApk = Join-Path $releaseDir "app-release-unsigned.apk"
$alignedApk = Join-Path $releaseDir "app-release-aligned.apk"
$signedApk = Join-Path $releaseDir "app-release-signed.apk"

if (-not (Test-Path $envFile)) {
  Copy-Item -LiteralPath $envExample -Destination $envFile
}

if (-not $env:JAVA_HOME) {
  $defaultJdk = "C:\Program Files\Eclipse Adoptium\jdk-21.0.12.101-hotspot"
  if (Test-Path $defaultJdk) {
    $env:JAVA_HOME = $defaultJdk
  }
}

if (-not $env:JAVA_HOME) {
  throw "JAVA_HOME is not set. Install or select JDK 21 before building."
}

$env:ANDROID_HOME = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { Join-Path $env:LOCALAPPDATA "Android\Sdk" }
$env:ANDROID_SDK_ROOT = $env:ANDROID_HOME
$env:NODE_ENV = "production"
$env:Path = "$env:JAVA_HOME\bin;$env:ANDROID_HOME\platform-tools;$env:Path"

if ($Bundle) {
  if ($PhoneOnly) {
    throw "-PhoneOnly is for test APKs. A Play bundle needs every phone CPU type."
  }
  if (-not $env:CRAVES_ANDROID_KEYSTORE_PATH) { $env:CRAVES_ANDROID_KEYSTORE_PATH = "C:\craves-keys\craves-upload.jks" }
  if (-not $env:CRAVES_ANDROID_KEY_ALIAS) { $env:CRAVES_ANDROID_KEY_ALIAS = "craves-upload" }
  if (-not (Test-Path -LiteralPath $env:CRAVES_ANDROID_KEYSTORE_PATH)) {
    throw "Upload keystore not found: $env:CRAVES_ANDROID_KEYSTORE_PATH"
  }
  if (-not $env:CRAVES_ANDROID_KEYSTORE_PASSWORD) {
    # Prompt so the password never lands in shell history. PKCS12 keys share the store password.
    $securePassword = Read-Host "Upload keystore password" -AsSecureString
    $env:CRAVES_ANDROID_KEYSTORE_PASSWORD = [Net.NetworkCredential]::new("", $securePassword).Password
  }
  if (-not $env:CRAVES_ANDROID_KEY_PASSWORD) { $env:CRAVES_ANDROID_KEY_PASSWORD = $env:CRAVES_ANDROID_KEYSTORE_PASSWORD }
} else {
  # Test APKs are debug-signed below. A release key in the env would make Gradle skip app-release-unsigned.apk.
  Remove-Item Env:CRAVES_ANDROID_* -ErrorAction SilentlyContinue
}

if (-not $SkipNpmCi) {
  Push-Location $mobileRoot
  try {
    npm ci
  } finally {
    Pop-Location
  }
}

Push-Location $androidRoot
try {
  $gradleTask = if ($Bundle) { "bundleRelease" } else { "assembleRelease" }
  $gradleArgs = @($gradleTask, "--no-daemon")
  if ($PhoneOnly) {
    $gradleArgs += "-PreactNativeArchitectures=arm64-v8a"
  }
  .\gradlew.bat @gradleArgs
  if ($LASTEXITCODE -ne 0) {
    throw "Android release build failed with exit code $LASTEXITCODE. Refusing to sign an older APK."
  }
} finally {
  Pop-Location
  Remove-Item Env:CRAVES_ANDROID_KEYSTORE_PASSWORD, Env:CRAVES_ANDROID_KEY_PASSWORD -ErrorAction SilentlyContinue
}

if ($Bundle) {
  $aab = Join-Path $appRoot "build\outputs\bundle\release\app-release.aab"
  $certificate = (& keytool -printcert -jarfile $aab) -join "`n"
  if ($certificate -notmatch "Owner:" -or $certificate -match "CN=Android Debug") {
    throw "app-release.aab is not signed with the upload key:`n$certificate"
  }
  Write-Host $certificate
  Write-Host "Play bundle ready: $aab"
  return
}

$buildToolsRoot = Join-Path $env:ANDROID_HOME "build-tools"
$buildTools = Get-ChildItem -LiteralPath $buildToolsRoot -Directory |
  Sort-Object {[version]$_.Name} -Descending |
  Select-Object -First 1

if (-not $buildTools) {
  throw "Android build-tools were not found under $buildToolsRoot."
}

$zipalign = Join-Path $buildTools.FullName "zipalign.exe"
$apksigner = Join-Path $buildTools.FullName "apksigner.bat"

& $zipalign -f -p 4 $unsignedApk $alignedApk
& $apksigner sign `
  --ks $keystore `
  --ks-pass pass:android `
  --key-pass pass:android `
  --ks-key-alias androiddebugkey `
  --out $signedApk `
  $alignedApk
& $apksigner verify --verbose --print-certs $signedApk

Write-Host "Signed APK ready: $signedApk"
