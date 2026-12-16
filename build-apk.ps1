# Marginalia - one-click Android APK builder for Windows
# Downloads (only if missing) a private JDK 21 + the Android command-line SDK into
# %LOCALAPPDATA%\MarginaliaBuild, builds the APK, and puts Marginalia.apk on your Desktop.
# Nothing is installed system-wide; delete %LOCALAPPDATA%\MarginaliaBuild afterwards if you like.

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$Root    = Split-Path -Parent $MyInvocation.MyCommand.Path
$Work    = Join-Path $env:LOCALAPPDATA 'MarginaliaBuild'
$JdkDir  = Join-Path $Work 'jdk-21'
$Android = Join-Path $Root 'android'

# Official sources
$JdkUrl        = 'https://api.adoptium.net/v3/binary/latest/21/ga/windows/x64/jdk/hotspot/normal/eclipse'
$CmdToolsZip   = 'commandlinetools-win-15859902_latest.zip'
$CmdToolsUrl   = "https://dl.google.com/android/repository/$CmdToolsZip"
$CmdToolsSha   = '90ae805d20434428bffcb699c290860f19bb5f66a67e6b330067e3de801fb04a'

function Step($msg) { Write-Host ''; Write-Host "==> $msg" -ForegroundColor Cyan }
function Ok($msg)   { Write-Host "    $msg" -ForegroundColor Green }
function Download($url, $out) {
  if (Test-Path $out) { Ok "Already downloaded: $(Split-Path -Leaf $out)"; return }
  Write-Host "    Downloading $url"
  & curl.exe -L --fail --retry 5 --retry-delay 3 -C - -o "$out.part" $url
  if ($LASTEXITCODE -ne 0) { throw "Download failed ($LASTEXITCODE): $url  - check your internet connection and run BUILD-APK.bat again (it resumes)." }
  Move-Item -Force "$out.part" $out
}
function Unzip($zip, $dest) {
  New-Item -ItemType Directory -Force $dest | Out-Null
  & tar.exe -xf $zip -C $dest
  if ($LASTEXITCODE -ne 0) { Expand-Archive -Force $zip $dest }
}

try {
  Write-Host 'Marginalia APK builder' -ForegroundColor White
  if (-not (Test-Path (Join-Path $Android 'gradlew.bat'))) { throw "Can't find the android folder next to this script." }
  New-Item -ItemType Directory -Force $Work | Out-Null

  # ---------------------------------------------------------------- 1. Java 21
  Step 'Java (JDK 21)'
  $java = $null
  if ($env:JAVA_HOME -and (Test-Path (Join-Path $env:JAVA_HOME 'bin\java.exe'))) {
    $v = (& (Join-Path $env:JAVA_HOME 'bin\java.exe') -version 2>&1 | Out-String)
    if ($v -match 'version "(\d+)') { if ([int]$Matches[1] -ge 21) { $java = $env:JAVA_HOME } }
  }
  if (-not $java -and (Test-Path (Join-Path $JdkDir 'bin\java.exe'))) { $java = $JdkDir }
  if (-not $java) {
    $zip = Join-Path $Work 'jdk21.zip'
    Download $JdkUrl $zip
    $tmp = Join-Path $Work 'jdk-tmp'
    if (Test-Path $tmp) { Remove-Item -Recurse -Force $tmp }
    Unzip $zip $tmp
    $inner = Get-ChildItem $tmp -Directory | Select-Object -First 1
    if (Test-Path $JdkDir) { Remove-Item -Recurse -Force $JdkDir }
    Move-Item $inner.FullName $JdkDir
    Remove-Item -Recurse -Force $tmp
    $java = $JdkDir
  }
  $env:JAVA_HOME = $java
  $env:Path = "$java\bin;$env:Path"
  Ok "Using Java at $java"

  # ---------------------------------------------------------------- 2. Android SDK
  Step 'Android SDK (command-line tools)'
  $Sdk = $null
  foreach ($cand in @($env:ANDROID_HOME, $env:ANDROID_SDK_ROOT, (Join-Path $env:LOCALAPPDATA 'Android\Sdk'), (Join-Path $Work 'android-sdk'))) {
    if ($cand -and (Test-Path (Join-Path $cand 'cmdline-tools\latest\bin\sdkmanager.bat'))) { $Sdk = $cand; break }
  }
  if (-not $Sdk) {
    $Sdk = Join-Path $Work 'android-sdk'
    $zip = Join-Path $Work $CmdToolsZip
    Download $CmdToolsUrl $zip
    $hash = (Get-FileHash -Algorithm SHA256 $zip).Hash.ToLower()
    if ($hash -ne $CmdToolsSha) { Remove-Item -Force $zip; throw "Checksum mismatch for $CmdToolsZip (download corrupted). Run BUILD-APK.bat again." }
    Ok 'Checksum verified'
    $tmp = Join-Path $Work 'cmdline-tmp'
    if (Test-Path $tmp) { Remove-Item -Recurse -Force $tmp }
    Unzip $zip $tmp
    New-Item -ItemType Directory -Force (Join-Path $Sdk 'cmdline-tools') | Out-Null
    $latest = Join-Path $Sdk 'cmdline-tools\latest'
    if (Test-Path $latest) { Remove-Item -Recurse -Force $latest }
    Move-Item (Join-Path $tmp 'cmdline-tools') $latest
    Remove-Item -Recurse -Force $tmp
  }
  $env:ANDROID_HOME = $Sdk
  $env:ANDROID_SDK_ROOT = $Sdk
  $sdkmanager = Join-Path $Sdk 'cmdline-tools\latest\bin\sdkmanager.bat'
  Ok "Using Android SDK at $Sdk"

  Step 'Accepting Android SDK licences'
  ("y`n" * 40) | & $sdkmanager "--sdk_root=$Sdk" --licenses | Out-Null
  Ok 'Licences accepted'

  Step 'Installing Android platform 36 and build tools (first time only)'
  & $sdkmanager "--sdk_root=$Sdk" 'platforms;android-36' 'build-tools;35.0.0'
  if ($LASTEXITCODE -ne 0) { throw 'sdkmanager failed to install the Android platform.' }

  # ---------------------------------------------------------------- 3. Build
  Step 'Building Marginalia (first build downloads Gradle and libraries - a few minutes)'
  Set-Content -Encoding ASCII (Join-Path $Android 'local.properties') ("sdk.dir=" + ($Sdk -replace '\\', '/'))
  Push-Location $Android
  try {
    & .\gradlew.bat assembleDebug --no-daemon --console=plain
    if ($LASTEXITCODE -ne 0) { throw "Gradle build failed (exit $LASTEXITCODE). Scroll up for the first error." }
  } finally { Pop-Location }

  $apk = Join-Path $Android 'app\build\outputs\apk\debug\app-debug.apk'
  if (-not (Test-Path $apk)) { throw 'Build finished but the APK was not found.' }
  $desktop = [Environment]::GetFolderPath('Desktop')
  $out = Join-Path $desktop 'Marginalia.apk'
  Copy-Item -Force $apk $out

  Step 'Done!'
  Ok "APK: $out  ($([math]::Round((Get-Item $out).Length / 1MB, 1)) MB)"
  Write-Host ''
  Write-Host 'Install it: send Marginalia.apk to your phone (USB, Google Drive, Telegram, WhatsApp to yourself...),' -ForegroundColor White
  Write-Host 'open it on the phone and allow "Install unknown apps" when Android asks.' -ForegroundColor White
  Start-Process explorer.exe "/select,`"$out`""
}
catch {
  Write-Host ''
  Write-Host "BUILD FAILED: $($_.Exception.Message)" -ForegroundColor Red
  Write-Host 'Run BUILD-APK.bat again - finished downloads are kept and it continues where it stopped.' -ForegroundColor Yellow
  exit 1
}
