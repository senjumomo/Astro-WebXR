# Astro for Android

An Android app that runs the web build from files packed inside the APK, so it works
without the website. It is for phones and tablets: drag to turn the view, pinch to zoom.
There is no VR or mixed reality here (Android's WebView has no WebXR); for the headset
use the website in the Meta Quest Browser. The Hubble, Webb and Roman pictures in the
Gigapixel scene still download from the internet.

Install: download `dist/astro-android.apk` on the phone
(https://senjumomo.github.io/Astro-WebXR/android/dist/astro-android.apk), open it, and
allow installs from your browser when Android asks.

Rebuild after changing the web app: `android/build.sh` (needs a JDK 17+ and the Android SDK
with `platforms;android-35` and `build-tools;35.0.0` at `$ANDROID_HOME`, default /opt/android).
