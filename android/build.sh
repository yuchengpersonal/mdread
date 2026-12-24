#!/usr/bin/env bash
# Build a standalone signed Android APK using the Android SDK command-line tools.
set -euo pipefail
BASE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT="$(dirname "$BASE")"
SRC="$BASE/src/main"
SDK="${MDREAD_ANDROID_SDK:-$BASE/.toolchain}"
TOOLS="$SDK/build-tools/35.0.1"
PLATFORM="$SDK/platforms/android-35"
if [[ -x "$TOOLS/android-15/aapt2" ]]; then TOOLS="$TOOLS/android-15"; fi
if [[ -f "$PLATFORM/android-35/android.jar" ]]; then PLATFORM="$PLATFORM/android-35"; fi
ANDROID_JAR="$PLATFORM/android.jar"

export JAVA_HOME="${MDREAD_ANDROID_JAVA_HOME:-$(/usr/libexec/java_home -v '17+' 2>/dev/null)}"
export PATH="$JAVA_HOME/bin:$PATH"
BUILD="$BASE/.build"
DIST="$BASE/dist"
SIGNING="${MDREAD_ANDROID_SIGNING_DIR:-$BASE/.signing}"
if [[ -n "${MDREAD_ANDROID_SIGNING_DIR:-}" && (! -f "$SIGNING/password" || ! -f "$SIGNING/mdread.p12") ]]; then
  echo "The requested existing signing directory is incomplete." >&2
  exit 1
fi
mkdir -p "$BUILD/tmp" "$DIST"
export TMPDIR="$BUILD/tmp"
if [[ ! -f "$ANDROID_JAR" || ! -x "$TOOLS/aapt2" ]]; then
  echo "Android 35 平台或 Build Tools 35.0.1 不完整。请参阅 android/README.md。" >&2
  exit 1
fi

STAGE="$(mktemp -d "$BUILD/build.XXXXXX")"
trap 'rm -rf "$STAGE"' EXIT
ASSETS="$STAGE/assets"
mkdir -p "$ASSETS/reader" "$STAGE/classes" "$STAGE/dex"
cp -R "$PROJECT/view" "$ASSETS/reader/view"
cp "$PROJECT/LICENSE" "$PROJECT/THIRD_PARTY_NOTICES.md" "$ASSETS/reader/"
cp "$SRC/web/"* "$ASSETS/reader/view/"
python3 - "$ASSETS/reader/view/index.html" <<'PY'
from pathlib import Path
import sys

path = Path(sys.argv[1])
page = path.read_text(encoding='utf-8')
head = '<link rel="stylesheet" href="/view/style.css" />'
script = '<script src="/view/app.js"></script>'
if page.count(head) != 1 or page.count(script) != 1:
    raise SystemExit('Reader asset entry points changed')
page = page.replace('<html ', '<html class="android-reader" ', 1)
page = page.replace(head, head + '\n<link rel="stylesheet" href="/view/android.css" />')
page = page.replace(script, script + '\n<script src="/view/android.js"></script>')
path.write_text(page, encoding='utf-8')
PY

"$TOOLS/aapt2" compile --dir "$SRC/res" -o "$STAGE/resources.zip"
"$TOOLS/aapt2" link -I "$ANDROID_JAR" --manifest "$SRC/AndroidManifest.xml" \
  -A "$ASSETS" -o "$STAGE/unsigned.apk" "$STAGE/resources.zip"

javac --release 8 -encoding UTF-8 -classpath "$ANDROID_JAR" -d "$STAGE/classes" "$SRC/java/app/mdread/reader/"*.java
jar cf "$STAGE/classes.jar" -C "$STAGE/classes" .
"$TOOLS/d8" --release --min-api 26 --lib "$ANDROID_JAR" --output "$STAGE/dex" "$STAGE/classes.jar"
(cd "$STAGE/dex" && zip -q "$STAGE/unsigned.apk" classes.dex)
"$TOOLS/zipalign" -f -p 4 "$STAGE/unsigned.apk" "$STAGE/aligned.apk"

umask 077
mkdir -p "$SIGNING"
if [[ ! -f "$SIGNING/password" ]]; then
  if [[ -f "$SIGNING/mdread.p12" ]]; then
    echo "缺少现有签名密钥的密码文件。" >&2
    exit 1
  fi
  openssl rand -hex 32 > "$SIGNING/password"
fi
if [[ ! -f "$SIGNING/mdread.p12" ]]; then
  keytool -genkeypair -keystore "$SIGNING/mdread.p12" -storetype PKCS12 \
    -storepass:file "$SIGNING/password" -alias mdread \
    -keyalg RSA -keysize 3072 -validity 10000 -dname "CN=mdread Android"
fi
VERSION="$(python3 - "$SRC/AndroidManifest.xml" <<'PY'
import sys
import xml.etree.ElementTree as ET
print(ET.parse(sys.argv[1]).getroot().get('{http://schemas.android.com/apk/res/android}versionName'))
PY
)"
APK="mdread-android-$VERSION.apk"
"$TOOLS/apksigner" sign --ks "$SIGNING/mdread.p12" --ks-key-alias mdread \
  --ks-pass "file:$SIGNING/password" --out "$STAGE/$APK" "$STAGE/aligned.apk"
"$TOOLS/apksigner" verify --verbose "$STAGE/$APK"
"$TOOLS/zipalign" -c -p 4 "$STAGE/$APK"
unzip -tq "$STAGE/$APK"
chmod 644 "$STAGE/$APK"
mv "$STAGE/$APK" "$DIST/$APK"
(cd "$DIST" && shasum -a 256 "$APK" > SHA256SUMS.txt && chmod 644 SHA256SUMS.txt)
printf '%s\n' "$DIST/$APK"
