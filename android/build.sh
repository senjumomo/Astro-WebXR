#!/usr/bin/env bash
# Builds dist/astro-android.apk without Gradle: javac -> d8 -> aapt2 -> zipalign -> apksigner.
# Packs the web app (index.html, style.css, src, vendor, assets) into the APK.
# Needs ANDROID_HOME with platforms;android-35 and build-tools;35.0.0, and a JDK 17+.
set -euo pipefail
cd "$(dirname "$0")"
ANDROID_HOME=${ANDROID_HOME:-/opt/android}
BT=$ANDROID_HOME/build-tools/35.0.0
JAR=$ANDROID_HOME/platforms/android-35/android.jar
OUT=build
rm -rf $OUT && mkdir -p $OUT/classes $OUT/dex $OUT/stage/assets/www dist

echo "== web files"
cp -r ../index.html ../style.css ../src ../vendor ../assets $OUT/stage/assets/www/

echo "== java"
javac --release 11 -nowarn -classpath "$JAR" -d $OUT/classes $(find src -name '*.java')
$BT/d8 --release --min-api 26 --lib "$JAR" --output $OUT/dex $(find $OUT/classes -name '*.class')

echo "== package"
$BT/aapt2 compile --dir res -o $OUT/res.zip
$BT/aapt2 link -o $OUT/unsigned.apk --manifest AndroidManifest.xml -I "$JAR" \
  -A $OUT/stage/assets $OUT/res.zip -0 jpg -0 png
(cd $OUT/dex && zip -q ../unsigned.apk classes.dex)
$BT/zipalign -p -f 4 $OUT/unsigned.apk $OUT/aligned.apk

echo "== sign"
KS=${KEYSTORE:-debug.keystore}
if [ ! -f "$KS" ]; then
  keytool -genkeypair -keystore "$KS" -storepass android -keypass android -alias androiddebugkey \
    -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Android Debug,O=Android,C=US" >/dev/null 2>&1
fi
$BT/apksigner sign --ks "$KS" --ks-pass pass:android --key-pass pass:android --out dist/astro-android.apk $OUT/aligned.apk
rm -rf $OUT
ls -la dist/astro-android.apk
