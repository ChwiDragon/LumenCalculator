# Build the Google Play upload bundle (.aab) from ../lumencalc.html into ../release/
#   powershell -ExecutionPolicy Bypass -File app\build-aab.ps1
# The release/ folder and assets/ are git-ignored: the bundle (with character art) never goes to GitHub.
# Signed with android/release.keystore (= Play "upload key"). Bump versionCode in android/app/build.gradle
# for every upload - Play rejects a versionCode it has already seen.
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
New-Item -ItemType Directory -Force $release | Out-Null

# 1. web files -> www (same as build-apk.ps1)
if (Test-Path "$app\www") { Remove-Item -Recurse -Force "$app\www" }
New-Item -ItemType Directory -Force "$app\www" | Out-Null
Copy-Item "$root\lumencalc.html" "$app\www\index.html" -Force
robocopy "$root\assets" "$app\www\assets" /MIR /XD src icon /NFL /NDL /NJH /NJS /NP | Out-Null
python "$app\art_dupes.py" "$app\www\assets\characters"

# 2. sync + signed release bundle
Set-Location $app
npx cap sync android
if ($LASTEXITCODE -ne 0) { throw 'cap sync failed' }
Set-Location "$app\android"
python "$app\make-icons.py"   # character-art app icon (Play build always has art)
cmd /c ".\gradlew.bat bundleRelease -PwithArt --console=plain --no-daemon"
if ($LASTEXITCODE -ne 0) { throw 'gradle bundleRelease failed' }

# 3. versioned copy into release/
$gradle = Get-Content "$app\android\app\build.gradle" -Raw
$ver = [regex]::Match($gradle, 'versionName\s*=?\s*"([^"]+)"').Groups[1].Value
$code = [regex]::Match($gradle, 'versionCode\s*=?\s*(\d+)').Groups[1].Value
$out = "$release\lumencalc-$ver-vc$code.aab"
Copy-Item "$app\android\app\build\outputs\bundle\release\app-release.aab" $out -Force
"built: $out"

# 4. R8 deobfuscation (mapping) file for the Play Console "deobfuscation file" slot.
#    It is also embedded in the .aab, so uploading it by hand is optional.
$map = "$app\android\app\build\outputs\mapping\release\mapping.txt"
if (Test-Path $map) {
  Copy-Item $map "$release\lumencalc-$ver-vc$code-mapping.txt" -Force
  "mapping: $release\lumencalc-$ver-vc$code-mapping.txt"
}
