# Build the APKs from ../lumencalc.html
#   powershell -ExecutionPolicy Bypass -File app\build-apk.ps1            -> both APKs
#   powershell -ExecutionPolicy Bypass -File app\build-apk.ps1 -Only github
#   powershell -ExecutionPolicy Bypass -File app\build-apk.ps1 -Only release
#
#   github  : ../lumencalc.apk (committed to GitHub) - character images are LEFT OUT
#             (assets/characters/*.png|webp|jpg). Fonts and README stay in.
#   release : ../release/lumencalc-<ver>-vc<code>.apk (local only, git-ignored) - everything included
#
# Needs: Node, JDK 21, Android SDK (paths below), npm install once in app/,
#        android/keystore.properties + release.keystore for release signing (not in git).
# Remember to add a NOTES row (= APP.version) in lumencalc.html and versionName/versionCode in android/app/build.gradle.
param([ValidateSet('both', 'github', 'release')][string]$Only = 'both')
$ErrorActionPreference = 'Stop'
$tools = 'C:\Users\chris\android-build-tools'
$env:JAVA_HOME = "$tools\jdk21"
$env:Path = "$tools\node;$env:JAVA_HOME\bin;$env:Path"

$app = $PSScriptRoot
$root = Split-Path $app -Parent

# Click through the main flows in headless Chrome before building (app/selfcheck.mjs)
node "$app\selfcheck.mjs"
if ($LASTEXITCODE -ne 0) { throw 'selfcheck failed' }
# Korean fonts: keep only the characters used in lumencalc.html (assets/fonts/src/*.ttf -> assets/fonts/*.woff2)
python "$app\make-fonts.py"
if ($LASTEXITCODE -ne 0) { throw 'make-fonts.py failed (pip install fonttools brotli)' }
# Character art: drop extra illustrations identical to #1, re-encode as lossy WebP q80 when it saves 10%+ (app/optimize-art.py)
python "$app\optimize-art.py"
if ($LASTEXITCODE -ne 0) { throw 'optimize-art.py failed (pip install pillow)' }
$release = "$root\release"
$gradle = Get-Content "$app\android\app\build.gradle" -Raw
$ver = [regex]::Match($gradle, 'versionName\s*=?\s*"([^"]+)"').Groups[1].Value
$code = [regex]::Match($gradle, 'versionCode\s*=?\s*(\d+)').Groups[1].Value

function Build-Apk([bool]$withArt, [string]$dest) {
  # 1. web files -> www (lumencalc.html becomes index.html)
  # start from an empty www: robocopy /XF never deletes excluded files, so art left by a previous
  # release build would otherwise end up in the GitHub APK
  if (Test-Path "$app\www") { Remove-Item -Recurse -Force "$app\www" }
  New-Item -ItemType Directory -Force "$app\www" | Out-Null
  Copy-Item "$root\lumencalc.html" "$app\www\index.html" -Force
  if ($withArt) {
    # icon = app icon source (make-icons.py -> res), not used by the page
    robocopy "$root\assets" "$app\www\assets" /MIR /XD src icon /NFL /NDL /NJH /NJS /NP | Out-Null
    # 2nd-trait art identical to the 1st-trait file: the page falls back to the 1st file anyway
    python "$app\art_dupes.py" "$app\www\assets\characters"
  } else {
    robocopy "$root\assets" "$app\www\assets" /MIR /XD src icon /XF *.png *.webp *.jpg *.jpeg /NFL /NDL /NJH /NJS /NP | Out-Null
  }
  # 2. copy into the Android project and build a signed release APK
  Set-Location $app
  npx cap sync android
  # stop here: android/ still holds the previous build's files, which can include character art
  if ($LASTEXITCODE -ne 0) { throw 'cap sync failed' }
  Set-Location "$app\android"
  # --no-daemon: a background Gradle daemon keeps the console pipe open and the calling shell never returns
  # release APK: character-art app icon (app/make-icons.py -> src/art/res) overlaid with -PwithArt
  $artProp = ''
  if ($withArt) { python "$app\make-icons.py"; $artProp = '-PwithArt' }
  cmd /c ".\gradlew.bat assembleRelease $artProp --console=plain --no-daemon"
  if ($LASTEXITCODE -ne 0) { throw 'gradle build failed' }
  Copy-Item "$app\android\app\build\outputs\apk\release\app-release.apk" $dest -Force
  "built: $dest"
}

if ($Only -ne 'release') { Build-Apk $false "$root\lumencalc.apk" }
if ($Only -ne 'github') {
  New-Item -ItemType Directory -Force $release | Out-Null
  Build-Apk $true "$release\lumencalc-$ver-vc$code.apk"
}
