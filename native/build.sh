#!/usr/bin/env bash
# Builds build/astroxr-native.apk without Gradle: NDK clang -> aapt2 -> zip -> zipalign -> apksigner.
# Needs ANDROID_HOME (platform android-32, build-tools 34, NDK 27) and the Khronos OpenXR loader AAR
# unpacked at OPENXR_AAR (https://repo1.maven.org/maven2/org/khronos/openxr/openxr_loader_for_android/).
set -euo pipefail
cd "$(dirname "$0")"
ANDROID_HOME=${ANDROID_HOME:-/opt/android}
NDK=${NDK:-$ANDROID_HOME/ndk/27.1.12297006}
BT=$ANDROID_HOME/build-tools/34.0.0
PLATFORM=$ANDROID_HOME/platforms/android-32/android.jar
OPENXR_AAR=${OPENXR_AAR:-/opt/openxr/aar}
TC=$NDK/toolchains/llvm/prebuilt/linux-x86_64
CXX=$TC/bin/aarch64-linux-android32-clang++
CC=$TC/bin/aarch64-linux-android32-clang
GLUE=$NDK/sources/android/native_app_glue

OUT=build
rm -rf $OUT/stage && mkdir -p $OUT/stage/lib/arm64-v8a $OUT/obj

echo "== compile"
$CC -c -O2 -fPIC -I$GLUE $GLUE/android_native_app_glue.c -o $OUT/obj/glue.o
$CXX -c -O2 -fPIC -std=c++17 -Wall -Wno-unused-function -I$GLUE -I$OPENXR_AAR/prefab/modules/headers/include \
  src/main.cpp -o $OUT/obj/main.o
$CXX -shared -o $OUT/stage/lib/arm64-v8a/libastro.so $OUT/obj/main.o $OUT/obj/glue.o \
  -u ANativeActivity_onCreate -L$OPENXR_AAR/jni/arm64-v8a -lopenxr_loader \
  -landroid -llog -lEGL -lGLESv3 -static-libstdc++ -Wl,--no-undefined -Wl,-z,max-page-size=16384
cp $OPENXR_AAR/jni/arm64-v8a/libopenxr_loader.so $OUT/stage/lib/arm64-v8a/

echo "== package"
mkdir -p $OUT/stage/assets/shaders
cp shaders/*.glsl $OUT/stage/assets/shaders/
$BT/aapt2 link -o $OUT/unsigned.apk --manifest AndroidManifest.xml -I $PLATFORM -A $OUT/stage/assets
(cd $OUT/stage && zip -q -0 -r ../unsigned.apk lib)
$BT/zipalign -p -f 4 $OUT/unsigned.apk $OUT/aligned.apk

echo "== sign"
KS=${KEYSTORE:-debug.keystore}
if [ ! -f "$KS" ]; then
  keytool -genkeypair -keystore "$KS" -storepass android -keypass android -alias androiddebugkey \
    -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Android Debug,O=Android,C=US" >/dev/null 2>&1
fi
$BT/apksigner sign --ks "$KS" --ks-pass pass:android --key-pass pass:android --out $OUT/astroxr-native.apk $OUT/aligned.apk
rm -f $OUT/unsigned.apk $OUT/aligned.apk $OUT/aligned.apk.idsig
ls -la $OUT/astroxr-native.apk
