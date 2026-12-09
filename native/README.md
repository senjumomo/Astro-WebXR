# Astro XR — native Quest app (stage 1)

A native OpenXR + OpenGL ES 3.2 build of the ray-traced black hole, for Quest 3
(also Quest 2 / 3S / Pro). The browser version in the repo root is unchanged.

Stage 1 is a proof of concept: is the black hole smoother natively than in the
browser? It uses the exact same fragment shaders as the web build
(`shaders/` were extracted from the running web app), so it looks identical.

What native adds over the browser:

- **Application SpaceWarp**: the app renders at half rate (36 fps at 72 Hz) and the
  headset synthesises the in-between frames from depth. That's about twice the GPU time
  per frame for the ray tracer.
- **Sustained-high CPU/GPU levels**, refresh rate choice (72 / 80 / 90 / 120 Hz), fixed foveation.
- No browser compositor or page overhead.

## Install (sideload)

1. Enable developer mode for the headset (Meta Horizon phone app → Devices → Developer mode).
2. Download `dist/astroxr-native-stage1.apk`
   (https://senjumomo.github.io/Astro-WebXR/native/dist/astroxr-native-stage1.apk).
3. Either:
   - **Meta Quest Developer Hub** (Windows/Mac): drag the APK onto the device panel, or
   - **adb**: plug the headset in by USB, allow debugging in the headset, then
     `adb install -r astroxr-native-stage1.apk`
4. In the headset: App Library → filter **Unknown sources** → *Astro XR (native)*.

The first launch asks no permissions. The black hole appears about a metre in front of you.

## Hands (no controllers needed)

Put the controllers down and the headset switches to hand tracking.

| Gesture | Action |
|---|---|
| Pinch (thumb + index) and move | Move the black hole |
| Pinch with both hands, pull apart / together | Scale (twisting turns it) |
| Turn your left palm towards your face | Menu above your left hand |
| Poke a menu button with your right index finger | SpaceWarp, quality, passthrough, foveation, resolution, refresh rate, recenter, stats |

The menu also shows app fps, GPU ms and the eye-buffer size.
Hand tracking must be on in the headset: Settings → Movement tracking → Hand and body tracking.

## Controllers

| Input | Action |
|---|---|
| Right trigger | SpaceWarp on / off (on by default: 90 Hz display, 45 fps rendered) |
| A | Quality: Standard (Quest) / High (the PC VR ray tracer, 4 rays per pixel) |
| B | Passthrough on / off |
| Left trigger | Foveation: off / low / medium / high (low by default) |
| Left stick click | Eye-buffer width: 1680 / 1920 / 2100 / 2400 px (2100 by default, the same as the web build) |
| Left grip | Cycle display refresh rate (90 Hz by default) |
| X | Recenter |
| Y | Show / hide the stats panel (above the left controller) |
| Right grip | Grab and move |
| Right stick up/down | Scale |

The stats panel shows app fps, GPU ms per frame (both eyes), refresh rate, eye-buffer size and the toggles.
With SpaceWarp on, app fps reads about half the refresh rate: that's expected.

## Build

No Gradle. `./build.sh` compiles with the NDK, links with aapt2, aligns and signs
(debug key `debug.keystore`, kept in the repo so updates install over the old version).

Requirements (paths overridable by env vars):

- `ANDROID_HOME` with `platforms;android-32`, `build-tools;34.0.0`, `ndk;27.1.12297006`
- `OPENXR_AAR`: the Khronos `openxr_loader_for_android` AAR (1.1.x) unzipped
  (from Maven Central: `org.khronos.openxr:openxr_loader_for_android`)

Output: `build/astroxr-native.apk`.

Logs: `adb logcat -s AstroXR`.

## Layout

- `src/main.cpp`: OpenXR session, passthrough, SpaceWarp, input, rendering, stats panel
- `src/xmath.h`: matrix maths
- `shaders/`: the web build's black hole fragment shaders (Standard and High)
- `third_party/stb_easy_font.h`: stats panel text (public domain)

## Next stages

2. Sun, quasar, Earth
3. Solar system, scene picker, labels, hand tracking
4. Image scenes, depth occlusion, plane placement, anchors
