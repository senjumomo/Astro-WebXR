// Astro XR native (Quest 3) - stage 1.
//
// A native OpenXR + OpenGL ES 3.2 app showing the ray-traced black hole from
// the web build, with passthrough, Application SpaceWarp, fixed foveation,
// sustained-high CPU/GPU levels and a choice of display refresh rate.
//
// Controls (Touch controllers):
//   Right trigger   SpaceWarp on/off        A  quality Standard/High
//   Left trigger    foveation level         B  passthrough on/off
//   Left stick click  resolution scale      Left grip  refresh rate
//   X  recenter     Y  stats panel          Right grip  grab   Right stick  scale
//
// Hands (no controllers):
//   Pinch (thumb + index) with one hand and move it   move the black hole
//   Pinch with both hands and pull apart / together   scale (and turn)
//   Turn your left palm towards your face             menu above that hand;
//                                                     poke buttons with your right index finger

#include <android/asset_manager.h>
#include <android/log.h>
#include <android_native_app_glue.h>
#include <jni.h>
#include <EGL/egl.h>
#include <EGL/eglext.h>
#include <GLES3/gl32.h>
#include <GLES2/gl2ext.h>

#define XR_USE_PLATFORM_ANDROID
#define XR_USE_GRAPHICS_API_OPENGL_ES
#include <openxr/openxr.h>
#include <openxr/openxr_platform.h>

#include <time.h>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <map>
#include <string>
#include <vector>

#include "xmath.h"

#define STB_EASY_FONT_IMPLEMENTATION
#include "../third_party/stb_easy_font.h"

#define LOG(...) __android_log_print(ANDROID_LOG_INFO, "AstroXR", __VA_ARGS__)
#define LOGE(...) __android_log_print(ANDROID_LOG_ERROR, "AstroXR", __VA_ARGS__)

static bool xrOk(XrResult r, const char* what) {
  if (XR_FAILED(r)) { LOGE("%s failed: %d", what, (int)r); return false; }
  return true;
}
#define XR(call) xrOk((call), #call)

static double nowSeconds() {
  timespec t;
  clock_gettime(CLOCK_MONOTONIC, &t);
  return t.tv_sec + t.tv_nsec * 1e-9;
}

// ---------------------------------------------------------------- scene numbers
// Same values as src/scenes/blackhole.js so it looks and sits the same.
static const float S = 0.03f;         // shader units -> metres
static const float XR_SCALE = 1.6f;   // scene.xrScale
static const float R_OUT = 12.0f;
static const float R_BOUND = 16.0f;
static const float NEAR_Z = 0.05f, FAR_Z = 100.0f;

// ---------------------------------------------------------------- GL helpers
static GLuint compile(GLenum type, const std::string& src, const char* name) {
  GLuint s = glCreateShader(type);
  const char* p = src.c_str();
  glShaderSource(s, 1, &p, nullptr);
  glCompileShader(s);
  GLint ok = 0;
  glGetShaderiv(s, GL_COMPILE_STATUS, &ok);
  if (!ok) {
    char log[4096];
    glGetShaderInfoLog(s, sizeof log, nullptr, log);
    LOGE("shader %s: %s", name, log);
  }
  return s;
}

static GLuint link(const std::string& vs, const std::string& fs, const char* name) {
  GLuint p = glCreateProgram();
  GLuint v = compile(GL_VERTEX_SHADER, vs, name), f = compile(GL_FRAGMENT_SHADER, fs, name);
  glAttachShader(p, v);
  glAttachShader(p, f);
  glBindAttribLocation(p, 0, "position");
  glBindAttribLocation(p, 1, "color");
  glLinkProgram(p);
  GLint ok = 0;
  glGetProgramiv(p, GL_LINK_STATUS, &ok);
  if (!ok) {
    char log[4096];
    glGetProgramInfoLog(p, sizeof log, nullptr, log);
    LOGE("program %s: %s", name, log);
  }
  glDeleteShader(v);
  glDeleteShader(f);
  return p;
}

static std::string readAsset(AAssetManager* am, const char* path) {
  AAsset* a = AAssetManager_open(am, path, AASSET_MODE_BUFFER);
  if (!a) { LOGE("missing asset %s", path); return ""; }
  std::string s((const char*)AAsset_getBuffer(a), AAsset_getLength(a));
  AAsset_close(a);
  return s;
}

// The web fragment shaders are WebGL1-style (three.js ShaderMaterial). Wrap them
// for GLSL ES 3.20 and keep their output bytes identical to the browser: their
// colour is display-encoded, so it is linearised here and the sRGB swapchain
// encodes it straight back.
static const char* MOTION_MAIN = R"(
uniform mat4 uMVP;
uniform float uDt;
// SpaceWarp: per pixel, where the ray first meets the disk (after lensing) and
// where that bit of gas was one frame ago - the disk turns at the shader's own
// Keplerian rate. The shadow and lensed far side get the hole's centre depth.
void main() {
  astro_hitA = -1.0;
  vec3 ro = vCam;
  vec3 rd = normalize(vLocal - ro);
  vec4 t = trace(ro, rd);
  if (t.a < 0.0) discard;
  vec3 p = astro_hitA > 0.0 ? astro_hitP : ro + rd * max(dot(-ro, rd), 0.0);
  vec4 c = uMVP * vec4(p, 1.0);
  vec3 ndc = c.xyz / c.w;
  vec3 mv = vec3(0.0);
  if (astro_hitA > 0.0) {
    float r = length(p.xz);
    float a = 2.2 * pow(r, -1.5) * uDt;
    float phi = atan(p.z, p.x) - a;
    vec4 pc = uMVP * vec4(r * cos(phi), p.y, r * sin(phi), 1.0);
    mv = ndc - pc.xyz / pc.w;
  }
  gl_FragDepth = clamp(ndc.z * 0.5 + 0.5, 0.0, 1.0);
  astro_FragColor = vec4(mv, 0.0);
}
)";

static std::string wrapWebFragment(std::string src, bool motion = false) {
  size_t at = src.find("void main()");
  if (at != std::string::npos) src.replace(at, 11, "void astro_main()");
  if (motion) {
    const char* hit = "vec4 dc = diskColour(q, normalize(v));";
    size_t h = src.find(hit);
    if (h != std::string::npos)
      src.insert(h + strlen(hit), " if (astro_hitA < 0.0 && dc.a > 0.05) { astro_hitP = q; astro_hitA = 1.0; }");
    std::string head =
        "#version 320 es\n"
        "precision highp float;\n"
        "precision highp int;\n"
        "#define varying in\n"
        "#define texture2D texture\n"
        "layout(location = 0) out vec4 astro_FragColor;\n"
        "#define gl_FragColor astro_FragColor\n"
        "vec3 astro_hitP; float astro_hitA;\n";
    return head + src + MOTION_MAIN;
  }
  std::string head =
      "#version 320 es\n"
      "precision highp float;\n"
      "precision highp int;\n"
      "#define varying in\n"
      "#define texture2D texture\n"
      "layout(location = 0) out vec4 astro_FragColor;\n"
      "#define gl_FragColor astro_FragColor\n"
      "uniform float uLinearize;\n";
  std::string tail =
      "\nvec3 astro_srgb2lin(vec3 c) {\n"
      "  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));\n"
      "}\n"
      "void main() {\n"
      "  astro_main();\n"
      "  vec4 c = clamp(astro_FragColor, 0.0, 1.0);\n"
      "  if (uLinearize > 0.5) c.rgb = astro_srgb2lin(c.rgb);\n"
      "  astro_FragColor = c;\n"
      "}\n";
  return head + src + tail;
}

static const char* VOLUME_VS = R"(#version 320 es
layout(location = 0) in vec3 position;
uniform mat4 uMVP;
uniform vec3 uCamLocal;
out vec3 vLocal;
out vec3 vCam;
void main() {
  vLocal = position;
  vCam = uCamLocal;
  gl_Position = uMVP * vec4(position, 1.0);
})";

// Camera-facing glow (the web's 'halo' sprite), additive.
static const char* HALO_VS = R"(#version 320 es
layout(location = 0) in vec3 position;
uniform mat4 uVP;
uniform vec3 uCentre, uRight, uUp;
out vec2 vUv;
void main() {
  vUv = position.xy;
  vec3 p = uCentre + uRight * position.x + uUp * position.y;
  gl_Position = uVP * vec4(p, 1.0);
})";
static const char* HALO_FS = R"(#version 320 es
precision highp float;
in vec2 vUv;
uniform vec3 uTint;
uniform float uOpacity;
out vec4 o;
vec3 s2l(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c)); }
vec3 l2s(vec3 c) { return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c)); }
void main() {
  float d = length(vUv);
  // The web's canvas radial gradient (textures.js glowTexture).
  vec4 a = vec4(1.0, 240.0 / 255.0, 200.0 / 255.0, 1.0);
  vec4 b = vec4(1.0, 200.0 / 255.0, 110.0 / 255.0, 0.65);
  vec4 c = vec4(1.0, 140.0 / 255.0, 40.0 / 255.0, 0.18);
  vec4 e = vec4(1.0, 100.0 / 255.0, 0.0, 0.0);
  vec4 g = d < 0.18 ? mix(a, b, d / 0.18) : d < 0.4 ? mix(b, c, (d - 0.18) / 0.22) : mix(c, e, clamp((d - 0.4) / 0.6, 0.0, 1.0));
  vec3 disp = l2s(s2l(g.rgb) * uTint) * g.a * uOpacity;
  o = vec4(s2l(disp), 0.0);
})";

// Flat coloured geometry: the stats panel and controller markers.
static const char* FLAT_VS = R"(#version 320 es
layout(location = 0) in vec3 position;
layout(location = 1) in vec4 color;
uniform mat4 uMVP;
out vec4 vColor;
void main() {
  vColor = color;
  gl_Position = uMVP * vec4(position, 1.0);
})";
static const char* FLAT_FS = R"(#version 320 es
precision mediump float;
in vec4 vColor;
out vec4 o;
void main() { o = vec4(vColor.rgb * vColor.a, vColor.a); })";

// ---------------------------------------------------------------- app state
struct Swapchain {
  XrSwapchain handle = XR_NULL_HANDLE;
  int32_t width = 0, height = 0;
  std::vector<XrSwapchainImageOpenGLESKHR> images;
};

struct App {
  android_app* android = nullptr;

  // EGL
  EGLDisplay display = EGL_NO_DISPLAY;
  EGLConfig config = nullptr;
  EGLContext context = EGL_NO_CONTEXT;
  EGLSurface surface = EGL_NO_SURFACE;

  // OpenXR
  XrInstance instance = XR_NULL_HANDLE;
  XrSystemId system = XR_NULL_SYSTEM_ID;
  XrSession session = XR_NULL_HANDLE;
  XrSpace local = XR_NULL_HANDLE, view = XR_NULL_HANDLE;
  XrSessionState state = XR_SESSION_STATE_UNKNOWN;
  bool running = false, exitRequested = false;
  std::vector<std::string> extensions;
  bool hasExt(const char* n) const { for (auto& e : extensions) if (e == n) return true; return false; }

  bool extPassthrough = false, extSpaceWarp = false, extPerf = false, extRefresh = false, extFoveation = false;

  Swapchain color[2], motion[2], depth[2];
  XrViewConfigurationView viewConfig[2]{{XR_TYPE_VIEW_CONFIGURATION_VIEW}, {XR_TYPE_VIEW_CONFIGURATION_VIEW}};
  uint32_t mvWidth = 0, mvHeight = 0;
  int64_t colorFormat = 0;

  // Extension entry points
  PFN_xrCreatePassthroughFB xrCreatePassthroughFB = nullptr;
  PFN_xrPassthroughStartFB xrPassthroughStartFB = nullptr;
  PFN_xrPassthroughPauseFB xrPassthroughPauseFB = nullptr;
  PFN_xrCreatePassthroughLayerFB xrCreatePassthroughLayerFB = nullptr;
  PFN_xrPassthroughLayerResumeFB xrPassthroughLayerResumeFB = nullptr;
  PFN_xrPassthroughLayerPauseFB xrPassthroughLayerPauseFB = nullptr;
  PFN_xrPerfSettingsSetPerformanceLevelEXT xrPerfSettingsSetPerformanceLevelEXT = nullptr;
  PFN_xrEnumerateDisplayRefreshRatesFB xrEnumerateDisplayRefreshRatesFB = nullptr;
  PFN_xrRequestDisplayRefreshRateFB xrRequestDisplayRefreshRateFB = nullptr;
  PFN_xrGetDisplayRefreshRateFB xrGetDisplayRefreshRateFB = nullptr;
  PFN_xrCreateFoveationProfileFB xrCreateFoveationProfileFB = nullptr;
  PFN_xrDestroyFoveationProfileFB xrDestroyFoveationProfileFB = nullptr;
  PFN_xrUpdateSwapchainFB xrUpdateSwapchainFB = nullptr;

  XrPassthroughFB passthrough = XR_NULL_HANDLE;
  XrPassthroughLayerFB ptLayer = XR_NULL_HANDLE;
  XrFoveationProfileFB fove[4] = {XR_NULL_HANDLE, XR_NULL_HANDLE, XR_NULL_HANDLE, XR_NULL_HANDLE};
  std::vector<float> refreshRates;
  int refreshIndex = 0;

  // Input
  XrActionSet actionSet = XR_NULL_HANDLE;
  XrAction aTrigger = XR_NULL_HANDLE, aGrip = XR_NULL_HANDLE, aStick = XR_NULL_HANDLE, aStickClick = XR_NULL_HANDLE;
  XrAction aA = XR_NULL_HANDLE, aB = XR_NULL_HANDLE, aX = XR_NULL_HANDLE, aY = XR_NULL_HANDLE, aAim = XR_NULL_HANDLE;
  XrPath hand[2] = {XR_NULL_PATH, XR_NULL_PATH};
  XrSpace aimSpace[2] = {XR_NULL_HANDLE, XR_NULL_HANDLE};

  // Toggles
  // Hand tracking
  bool extHands = false;
  PFN_xrCreateHandTrackerEXT xrCreateHandTrackerEXT = nullptr;
  PFN_xrLocateHandJointsEXT xrLocateHandJointsEXT = nullptr;
  XrHandTrackerEXT tracker[2] = {XR_NULL_HANDLE, XR_NULL_HANDLE};
  XrHandJointLocationEXT joints[2][XR_HAND_JOINT_COUNT_EXT];
  bool handActive[2] = {false, false}, pinching[2] = {false, false};
  V3 pinchPt[2], indexTip[2];
  int handGrab = 0;  // bit 0 left, bit 1 right
  M4 handGrabPose0 = M4::identity();
  V3 handP0, handMid0;
  float handD0 = 0, handScale0 = 1, handYaw0 = 0;
  bool menuVisible = false, pokeArmed = true;
  int hoverButton = -1;
  M4 menuPose = M4::identity();
  V3 menuPos;
  bool menuPosInit = false;

  // Defaults chosen for looks: SpaceWarp is opt-in.
  // SpaceWarp on at 90 Hz: a locked 45 fps (the browser's rate) with the
  // in-between frames synthesised, at the browser's eye-buffer size.
  bool spaceWarp = true, high = false, ptOn = true, hud = true;
  int foveLevel = 1;  // 0 off, 1 low, 2 medium, 3 high
  int scaleIndex = 2;
  bool pendingResize = false;
  double lastDt = 1.0 / 72.0;

  // Scene placement
  bool placed = false;
  M4 objectPose = M4::identity();  // rigid: where the scene root sits in LOCAL space
  float userScale = 1.0f;
  bool grabbing = false;
  M4 grabOffset = M4::identity();
  bool aimValid[2] = {false, false};
  M4 aimPose[2] = {M4::identity(), M4::identity()};
  float prevTrigger[2] = {0, 0}, prevGrip[2] = {0, 0};

  // GL resources
  GLuint progVolume[2] = {0, 0}, progMotion = 0, progHalo = 0, progFlat = 0;
  GLuint sphereVao = 0, sphereVbo = 0, sphereIbo = 0, quadVao = 0, quadVbo = 0;
  GLsizei sphereCount = 0;
  GLuint flatVao = 0, flatVbo = 0, flatIbo = 0;
  GLuint fbo = 0;
  GLuint timerQueries[4] = {0, 0, 0, 0};
  bool timerOk = false;
  int timerFrame = 0;
  PFNGLGETQUERYOBJECTUI64VEXTPROC getQueryUi64 = nullptr;
  double gpuMs = 0;

  // Stats
  double t0 = 0, fpsWindowStart = 0, lastFrame = 0;
  int fpsFrames = 0;
  double fps = 0;
  double animTime = 0;
};

// ---------------------------------------------------------------- EGL
static bool initEgl(App& app) {
  app.display = eglGetDisplay(EGL_DEFAULT_DISPLAY);
  eglInitialize(app.display, nullptr, nullptr);
  const EGLint attribs[] = {EGL_RED_SIZE, 8, EGL_GREEN_SIZE, 8, EGL_BLUE_SIZE, 8, EGL_ALPHA_SIZE, 8,
                            EGL_DEPTH_SIZE, 0, EGL_STENCIL_SIZE, 0, EGL_SAMPLES, 0,
                            EGL_RENDERABLE_TYPE, EGL_OPENGL_ES3_BIT_KHR, EGL_SURFACE_TYPE, EGL_PBUFFER_BIT, EGL_NONE};
  EGLint n = 0;
  if (!eglChooseConfig(app.display, attribs, &app.config, 1, &n) || n == 0) { LOGE("no EGL config"); return false; }
  const EGLint ctxAttribs[] = {EGL_CONTEXT_CLIENT_VERSION, 3, EGL_NONE};
  app.context = eglCreateContext(app.display, app.config, EGL_NO_CONTEXT, ctxAttribs);
  if (app.context == EGL_NO_CONTEXT) { LOGE("eglCreateContext failed"); return false; }
  const EGLint pb[] = {EGL_WIDTH, 16, EGL_HEIGHT, 16, EGL_NONE};
  app.surface = eglCreatePbufferSurface(app.display, app.config, pb);
  if (!eglMakeCurrent(app.display, app.surface, app.surface, app.context)) { LOGE("eglMakeCurrent failed"); return false; }
  LOG("GL %s / %s", glGetString(GL_RENDERER), glGetString(GL_VERSION));
  return true;
}

// ---------------------------------------------------------------- OpenXR setup
template <typename T>
static void getProc(XrInstance inst, const char* name, T& fn) {
  xrGetInstanceProcAddr(inst, name, (PFN_xrVoidFunction*)&fn);
}

static bool initInstance(App& app) {
  PFN_xrInitializeLoaderKHR initLoader = nullptr;
  xrGetInstanceProcAddr(XR_NULL_HANDLE, "xrInitializeLoaderKHR", (PFN_xrVoidFunction*)&initLoader);
  if (initLoader) {
    XrLoaderInitInfoAndroidKHR li{XR_TYPE_LOADER_INIT_INFO_ANDROID_KHR};
    li.applicationVM = app.android->activity->vm;
    li.applicationContext = app.android->activity->clazz;
    initLoader((XrLoaderInitInfoBaseHeaderKHR*)&li);
  }

  uint32_t n = 0;
  xrEnumerateInstanceExtensionProperties(nullptr, 0, &n, nullptr);
  std::vector<XrExtensionProperties> props(n, {XR_TYPE_EXTENSION_PROPERTIES});
  xrEnumerateInstanceExtensionProperties(nullptr, n, &n, props.data());
  for (auto& p : props) app.extensions.push_back(p.extensionName);

  const char* wanted[] = {
      XR_KHR_OPENGL_ES_ENABLE_EXTENSION_NAME, XR_KHR_ANDROID_CREATE_INSTANCE_EXTENSION_NAME,
      XR_FB_PASSTHROUGH_EXTENSION_NAME, XR_FB_SPACE_WARP_EXTENSION_NAME, XR_EXT_PERFORMANCE_SETTINGS_EXTENSION_NAME,
      XR_FB_DISPLAY_REFRESH_RATE_EXTENSION_NAME, XR_FB_SWAPCHAIN_UPDATE_STATE_EXTENSION_NAME,
      XR_FB_FOVEATION_EXTENSION_NAME, XR_FB_FOVEATION_CONFIGURATION_EXTENSION_NAME,
      XR_EXT_HAND_TRACKING_EXTENSION_NAME,
  };
  std::vector<const char*> enable;
  for (const char* w : wanted) {
    if (app.hasExt(w)) enable.push_back(w);
    else LOG("extension not available: %s", w);
  }
  app.extPassthrough = app.hasExt(XR_FB_PASSTHROUGH_EXTENSION_NAME);
  app.extSpaceWarp = app.hasExt(XR_FB_SPACE_WARP_EXTENSION_NAME);
  app.extPerf = app.hasExt(XR_EXT_PERFORMANCE_SETTINGS_EXTENSION_NAME);
  app.extRefresh = app.hasExt(XR_FB_DISPLAY_REFRESH_RATE_EXTENSION_NAME);
  app.extHands = app.hasExt(XR_EXT_HAND_TRACKING_EXTENSION_NAME);
  app.extFoveation = app.hasExt(XR_FB_FOVEATION_EXTENSION_NAME) && app.hasExt(XR_FB_FOVEATION_CONFIGURATION_EXTENSION_NAME) &&
                     app.hasExt(XR_FB_SWAPCHAIN_UPDATE_STATE_EXTENSION_NAME);

  XrInstanceCreateInfoAndroidKHR android{XR_TYPE_INSTANCE_CREATE_INFO_ANDROID_KHR};
  android.applicationVM = app.android->activity->vm;
  android.applicationActivity = app.android->activity->clazz;
  XrInstanceCreateInfo ci{XR_TYPE_INSTANCE_CREATE_INFO};
  ci.next = &android;
  strcpy(ci.applicationInfo.applicationName, "Astro XR");
  ci.applicationInfo.applicationVersion = 1;
  strcpy(ci.applicationInfo.engineName, "astro");
  ci.applicationInfo.apiVersion = XR_MAKE_VERSION(1, 0, 34);
  ci.enabledExtensionCount = (uint32_t)enable.size();
  ci.enabledExtensionNames = enable.data();
  if (!XR(xrCreateInstance(&ci, &app.instance))) return false;

  XrSystemGetInfo sgi{XR_TYPE_SYSTEM_GET_INFO};
  sgi.formFactor = XR_FORM_FACTOR_HEAD_MOUNTED_DISPLAY;
  if (!XR(xrGetSystem(app.instance, &sgi, &app.system))) return false;

  XrInstance in = app.instance;
  if (app.extPassthrough) {
    getProc(in, "xrCreatePassthroughFB", app.xrCreatePassthroughFB);
    getProc(in, "xrPassthroughStartFB", app.xrPassthroughStartFB);
    getProc(in, "xrPassthroughPauseFB", app.xrPassthroughPauseFB);
    getProc(in, "xrCreatePassthroughLayerFB", app.xrCreatePassthroughLayerFB);
    getProc(in, "xrPassthroughLayerResumeFB", app.xrPassthroughLayerResumeFB);
    getProc(in, "xrPassthroughLayerPauseFB", app.xrPassthroughLayerPauseFB);
  }
  if (app.extPerf) getProc(in, "xrPerfSettingsSetPerformanceLevelEXT", app.xrPerfSettingsSetPerformanceLevelEXT);
  if (app.extRefresh) {
    getProc(in, "xrEnumerateDisplayRefreshRatesFB", app.xrEnumerateDisplayRefreshRatesFB);
    getProc(in, "xrRequestDisplayRefreshRateFB", app.xrRequestDisplayRefreshRateFB);
    getProc(in, "xrGetDisplayRefreshRateFB", app.xrGetDisplayRefreshRateFB);
  }
  if (app.extFoveation) {
    getProc(in, "xrCreateFoveationProfileFB", app.xrCreateFoveationProfileFB);
    getProc(in, "xrDestroyFoveationProfileFB", app.xrDestroyFoveationProfileFB);
    getProc(in, "xrUpdateSwapchainFB", app.xrUpdateSwapchainFB);
  }

  if (app.extHands) {
    getProc(in, "xrCreateHandTrackerEXT", app.xrCreateHandTrackerEXT);
    getProc(in, "xrLocateHandJointsEXT", app.xrLocateHandJointsEXT);
  }

  // SpaceWarp needs its recommended motion-vector size.
  XrSystemSpaceWarpPropertiesFB sw{XR_TYPE_SYSTEM_SPACE_WARP_PROPERTIES_FB};
  XrSystemHandTrackingPropertiesEXT ht{XR_TYPE_SYSTEM_HAND_TRACKING_PROPERTIES_EXT};
  XrSystemProperties sp{XR_TYPE_SYSTEM_PROPERTIES};
  if (app.extHands) sp.next = &ht;
  if (app.extSpaceWarp) { sw.next = sp.next; sp.next = &sw; }
  xrGetSystemProperties(app.instance, app.system, &sp);
  LOG("system: %s", sp.systemName);
  if (app.extSpaceWarp) {
    app.mvWidth = sw.recommendedMotionVectorImageRectWidth;
    app.mvHeight = sw.recommendedMotionVectorImageRectHeight;
    if (!app.mvWidth || !app.mvHeight) app.extSpaceWarp = false;
    LOG("SpaceWarp motion vectors %ux%u", app.mvWidth, app.mvHeight);
  }
  if (app.extHands && !ht.supportsHandTracking) app.extHands = false;
  LOG("hand tracking: %s", app.extHands ? "yes" : "no");
  if (!app.extSpaceWarp) app.spaceWarp = false;
  if (!app.extPassthrough) app.ptOn = false;
  if (!app.extFoveation) app.foveLevel = 0;
  return true;
}

static XrAction makeAction(App& app, const char* name, XrActionType type, bool bothHands) {
  XrActionCreateInfo ai{XR_TYPE_ACTION_CREATE_INFO};
  ai.actionType = type;
  strcpy(ai.actionName, name);
  strcpy(ai.localizedActionName, name);
  if (bothHands) {
    ai.countSubactionPaths = 2;
    ai.subactionPaths = app.hand;
  }
  XrAction a = XR_NULL_HANDLE;
  XR(xrCreateAction(app.actionSet, &ai, &a));
  return a;
}

static XrPath path(App& app, const char* s) {
  XrPath p = XR_NULL_PATH;
  xrStringToPath(app.instance, s, &p);
  return p;
}

static void initInput(App& app) {
  XrActionSetCreateInfo si{XR_TYPE_ACTION_SET_CREATE_INFO};
  strcpy(si.actionSetName, "astro");
  strcpy(si.localizedActionSetName, "Astro");
  XR(xrCreateActionSet(app.instance, &si, &app.actionSet));
  app.hand[0] = path(app, "/user/hand/left");
  app.hand[1] = path(app, "/user/hand/right");

  app.aTrigger = makeAction(app, "trigger", XR_ACTION_TYPE_FLOAT_INPUT, true);
  app.aGrip = makeAction(app, "grip", XR_ACTION_TYPE_FLOAT_INPUT, true);
  app.aStick = makeAction(app, "stick", XR_ACTION_TYPE_VECTOR2F_INPUT, true);
  app.aStickClick = makeAction(app, "stick_click", XR_ACTION_TYPE_BOOLEAN_INPUT, true);
  app.aA = makeAction(app, "button_a", XR_ACTION_TYPE_BOOLEAN_INPUT, false);
  app.aB = makeAction(app, "button_b", XR_ACTION_TYPE_BOOLEAN_INPUT, false);
  app.aX = makeAction(app, "button_x", XR_ACTION_TYPE_BOOLEAN_INPUT, false);
  app.aY = makeAction(app, "button_y", XR_ACTION_TYPE_BOOLEAN_INPUT, false);
  app.aAim = makeAction(app, "aim", XR_ACTION_TYPE_POSE_INPUT, true);

  std::vector<XrActionSuggestedBinding> b = {
      {app.aTrigger, path(app, "/user/hand/left/input/trigger/value")},
      {app.aTrigger, path(app, "/user/hand/right/input/trigger/value")},
      {app.aGrip, path(app, "/user/hand/left/input/squeeze/value")},
      {app.aGrip, path(app, "/user/hand/right/input/squeeze/value")},
      {app.aStick, path(app, "/user/hand/left/input/thumbstick")},
      {app.aStick, path(app, "/user/hand/right/input/thumbstick")},
      {app.aStickClick, path(app, "/user/hand/left/input/thumbstick/click")},
      {app.aStickClick, path(app, "/user/hand/right/input/thumbstick/click")},
      {app.aA, path(app, "/user/hand/right/input/a/click")},
      {app.aB, path(app, "/user/hand/right/input/b/click")},
      {app.aX, path(app, "/user/hand/left/input/x/click")},
      {app.aY, path(app, "/user/hand/left/input/y/click")},
      {app.aAim, path(app, "/user/hand/left/input/aim/pose")},
      {app.aAim, path(app, "/user/hand/right/input/aim/pose")},
  };
  XrInteractionProfileSuggestedBinding sb{XR_TYPE_INTERACTION_PROFILE_SUGGESTED_BINDING};
  sb.interactionProfile = path(app, "/interaction_profiles/oculus/touch_controller");
  sb.countSuggestedBindings = (uint32_t)b.size();
  sb.suggestedBindings = b.data();
  XR(xrSuggestInteractionProfileBindings(app.instance, &sb));
}

static bool createSwapchain(App& app, Swapchain& sc, int64_t format, uint32_t w, uint32_t h, XrSwapchainUsageFlags usage,
                            const void* next) {
  XrSwapchainCreateInfo ci{XR_TYPE_SWAPCHAIN_CREATE_INFO};
  ci.next = next;
  ci.usageFlags = usage;
  ci.format = format;
  ci.sampleCount = 1;
  ci.width = w;
  ci.height = h;
  ci.faceCount = 1;
  ci.arraySize = 1;
  ci.mipCount = 1;
  if (!XR(xrCreateSwapchain(app.session, &ci, &sc.handle))) return false;
  sc.width = (int32_t)w;
  sc.height = (int32_t)h;
  uint32_t n = 0;
  xrEnumerateSwapchainImages(sc.handle, 0, &n, nullptr);
  sc.images.assign(n, {XR_TYPE_SWAPCHAIN_IMAGE_OPENGL_ES_KHR});
  xrEnumerateSwapchainImages(sc.handle, n, &n, (XrSwapchainImageBaseHeader*)sc.images.data());
  return true;
}

// Eye-buffer widths (height follows the runtime's aspect). 2100 matches the
// browser build on Quest 3 (1.25x its default).
static const int WIDTHS[] = {1680, 1920, 2100, 2400};
static const int WIDTH_COUNT = 4;
static const char* FOVE_NAMES[] = {"off", "low", "medium", "high"};

static void applyFoveation(App& app) {
  if (!app.extFoveation) return;
  for (int e = 0; e < 2; e++) {
    XrSwapchainStateFoveationFB st{XR_TYPE_SWAPCHAIN_STATE_FOVEATION_FB};
    st.profile = app.fove[app.foveLevel];
    app.xrUpdateSwapchainFB(app.color[e].handle, (XrSwapchainStateBaseHeaderFB*)&st);
  }
}

static void applyPassthrough(App& app) {
  if (!app.ptLayer) return;
  if (app.ptOn) app.xrPassthroughLayerResumeFB(app.ptLayer);
  else app.xrPassthroughLayerPauseFB(app.ptLayer);
}

static void requestRefresh(App& app) {
  if (app.refreshRates.empty()) return;
  XR(app.xrRequestDisplayRefreshRateFB(app.session, app.refreshRates[app.refreshIndex]));
}

// Eye buffers at the chosen multiple of the runtime's recommended size
// (the web build renders at 1.25x).
static void createColorSwapchains(App& app) {
  XrSwapchainCreateInfoFoveationFB fov{XR_TYPE_SWAPCHAIN_CREATE_INFO_FOVEATION_FB};
  for (int e = 0; e < 2; e++) {
    if (app.color[e].handle) xrDestroySwapchain(app.color[e].handle);
    app.color[e] = Swapchain();
    const XrViewConfigurationView& vc = app.viewConfig[e];
    float k = (float)WIDTHS[app.scaleIndex] / vc.recommendedImageRectWidth;
    uint32_t w = (uint32_t)WIDTHS[app.scaleIndex], h = (uint32_t)(vc.recommendedImageRectHeight * k + 0.5f);
    if (w > vc.maxImageRectWidth) w = vc.maxImageRectWidth;
    if (h > vc.maxImageRectHeight) h = vc.maxImageRectHeight;
    createSwapchain(app, app.color[e], app.colorFormat, w, h,
                    XR_SWAPCHAIN_USAGE_COLOR_ATTACHMENT_BIT | XR_SWAPCHAIN_USAGE_SAMPLED_BIT,
                    app.extFoveation ? &fov : nullptr);
    LOG("eye buffer %ux%u (%.2fx recommended)", w, h, k);
  }
  if (app.fove[0]) applyFoveation(app);
}

static bool initSession(App& app) {
  PFN_xrGetOpenGLESGraphicsRequirementsKHR getReq = nullptr;
  getProc(app.instance, "xrGetOpenGLESGraphicsRequirementsKHR", getReq);
  XrGraphicsRequirementsOpenGLESKHR req{XR_TYPE_GRAPHICS_REQUIREMENTS_OPENGL_ES_KHR};
  if (getReq) getReq(app.instance, app.system, &req);

  XrGraphicsBindingOpenGLESAndroidKHR gb{XR_TYPE_GRAPHICS_BINDING_OPENGL_ES_ANDROID_KHR};
  gb.display = app.display;
  gb.config = app.config;
  gb.context = app.context;
  XrSessionCreateInfo ci{XR_TYPE_SESSION_CREATE_INFO};
  ci.next = &gb;
  ci.systemId = app.system;
  if (!XR(xrCreateSession(app.instance, &ci, &app.session))) return false;

  XrReferenceSpaceCreateInfo rs{XR_TYPE_REFERENCE_SPACE_CREATE_INFO};
  rs.poseInReferenceSpace.orientation.w = 1;
  rs.referenceSpaceType = XR_REFERENCE_SPACE_TYPE_LOCAL;
  XR(xrCreateReferenceSpace(app.session, &rs, &app.local));
  rs.referenceSpaceType = XR_REFERENCE_SPACE_TYPE_VIEW;
  XR(xrCreateReferenceSpace(app.session, &rs, &app.view));

  // Views and swapchains
  uint32_t nv = 2;
  XR(xrEnumerateViewConfigurationViews(app.instance, app.system, XR_VIEW_CONFIGURATION_TYPE_PRIMARY_STEREO, 2, &nv,
                                       app.viewConfig));
  uint32_t nf = 0;
  xrEnumerateSwapchainFormats(app.session, 0, &nf, nullptr);
  std::vector<int64_t> formats(nf);
  xrEnumerateSwapchainFormats(app.session, nf, &nf, formats.data());
  app.colorFormat = GL_RGBA8;
  for (int64_t f : formats)
    if (f == GL_SRGB8_ALPHA8) app.colorFormat = f;
  LOG("eye %ux%u, colour format 0x%x", app.viewConfig[0].recommendedImageRectWidth,
      app.viewConfig[0].recommendedImageRectHeight, (unsigned)app.colorFormat);

  createColorSwapchains(app);
  for (int e = 0; e < 2; e++) {
    if (app.extSpaceWarp) {
      createSwapchain(app, app.motion[e], GL_RGBA16F, app.mvWidth, app.mvHeight, XR_SWAPCHAIN_USAGE_COLOR_ATTACHMENT_BIT,
                      nullptr);
      createSwapchain(app, app.depth[e], GL_DEPTH_COMPONENT24, app.mvWidth, app.mvHeight,
                      XR_SWAPCHAIN_USAGE_DEPTH_STENCIL_ATTACHMENT_BIT, nullptr);
    }
  }

  if (app.extFoveation) {
    XrFoveationLevelProfileCreateInfoFB lvl{XR_TYPE_FOVEATION_LEVEL_PROFILE_CREATE_INFO_FB};
    const XrFoveationLevelFB levels[4] = {XR_FOVEATION_LEVEL_NONE_FB, XR_FOVEATION_LEVEL_LOW_FB,
                                          XR_FOVEATION_LEVEL_MEDIUM_FB, XR_FOVEATION_LEVEL_HIGH_FB};
    for (int i = 0; i < 4; i++) {
      lvl.level = levels[i];
      lvl.verticalOffset = 0;
      lvl.dynamic = XR_FOVEATION_DYNAMIC_DISABLED_FB;
      XrFoveationProfileCreateInfoFB pci{XR_TYPE_FOVEATION_PROFILE_CREATE_INFO_FB};
      pci.next = &lvl;
      XR(app.xrCreateFoveationProfileFB(app.session, &pci, &app.fove[i]));
    }
    applyFoveation(app);
  }

  if (app.extPassthrough) {
    XrPassthroughCreateInfoFB pci{XR_TYPE_PASSTHROUGH_CREATE_INFO_FB};
    pci.flags = XR_PASSTHROUGH_IS_RUNNING_AT_CREATION_BIT_FB;
    if (XR(app.xrCreatePassthroughFB(app.session, &pci, &app.passthrough))) {
      XrPassthroughLayerCreateInfoFB lci{XR_TYPE_PASSTHROUGH_LAYER_CREATE_INFO_FB};
      lci.passthrough = app.passthrough;
      lci.purpose = XR_PASSTHROUGH_LAYER_PURPOSE_RECONSTRUCTION_FB;
      lci.flags = XR_PASSTHROUGH_IS_RUNNING_AT_CREATION_BIT_FB;
      if (!XR(app.xrCreatePassthroughLayerFB(app.session, &lci, &app.ptLayer))) app.ptLayer = XR_NULL_HANDLE;
    }
    if (!app.ptLayer) app.ptOn = false;
  }

  if (app.extRefresh) {
    uint32_t n = 0;
    app.xrEnumerateDisplayRefreshRatesFB(app.session, 0, &n, nullptr);
    app.refreshRates.resize(n);
    app.xrEnumerateDisplayRefreshRatesFB(app.session, n, &n, app.refreshRates.data());
    // Start at 90 Hz (SpaceWarp: 45 fps rendered), else 72.
    app.refreshIndex = 0;
    for (uint32_t i = 0; i < n; i++)
      if (app.refreshRates[i] > 71.5f && app.refreshRates[i] < 72.5f) app.refreshIndex = (int)i;
    for (uint32_t i = 0; i < n; i++)
      if (app.refreshRates[i] > 89.5f && app.refreshRates[i] < 90.5f) app.refreshIndex = (int)i;
  }

  if (app.extHands) {
    for (int h = 0; h < 2; h++) {
      XrHandTrackerCreateInfoEXT hc{XR_TYPE_HAND_TRACKER_CREATE_INFO_EXT};
      hc.hand = h == 0 ? XR_HAND_LEFT_EXT : XR_HAND_RIGHT_EXT;
      hc.handJointSet = XR_HAND_JOINT_SET_DEFAULT_EXT;
      if (!XR(app.xrCreateHandTrackerEXT(app.session, &hc, &app.tracker[h]))) app.tracker[h] = XR_NULL_HANDLE;
    }
  }

  // Action spaces
  XrSessionActionSetsAttachInfo at{XR_TYPE_SESSION_ACTION_SETS_ATTACH_INFO};
  at.countActionSets = 1;
  at.actionSets = &app.actionSet;
  XR(xrAttachSessionActionSets(app.session, &at));
  for (int h = 0; h < 2; h++) {
    XrActionSpaceCreateInfo as{XR_TYPE_ACTION_SPACE_CREATE_INFO};
    as.action = app.aAim;
    as.subactionPath = app.hand[h];
    as.poseInActionSpace.orientation.w = 1;
    XR(xrCreateActionSpace(app.session, &as, &app.aimSpace[h]));
  }
  return true;
}

// ---------------------------------------------------------------- GL scene setup
static void initGl(App& app) {
  std::string fsStd = readAsset(app.android->activity->assetManager, "shaders/blackhole_standard.frag.glsl");
  std::string fsHigh = readAsset(app.android->activity->assetManager, "shaders/blackhole_high.frag.glsl");
  app.progVolume[0] = link(VOLUME_VS, wrapWebFragment(fsStd), "blackhole standard");
  app.progVolume[1] = link(VOLUME_VS, wrapWebFragment(fsHigh), "blackhole high");
  app.progMotion = link(VOLUME_VS, wrapWebFragment(fsStd, true), "spacewarp motion");
  app.progHalo = link(HALO_VS, HALO_FS, "halo");
  app.progFlat = link(FLAT_VS, FLAT_FS, "flat");

  // Sphere: three.js SphereGeometry(R_BOUND, 48, 32) - same vertices and winding.
  const int ws = 48, hs = 32;
  std::vector<float> v;
  std::vector<uint16_t> idx;
  for (int iy = 0; iy <= hs; iy++) {
    float vv = (float)iy / hs;
    for (int ix = 0; ix <= ws; ix++) {
      float u = (float)ix / ws;
      float phi = u * 2 * (float)M_PI, theta = vv * (float)M_PI;
      v.push_back(-R_BOUND * cosf(phi) * sinf(theta));
      v.push_back(R_BOUND * cosf(theta));
      v.push_back(R_BOUND * sinf(phi) * sinf(theta));
    }
  }
  auto at = [&](int iy, int ix) { return (uint16_t)(iy * (ws + 1) + ix); };
  for (int iy = 0; iy < hs; iy++)
    for (int ix = 0; ix < ws; ix++) {
      uint16_t a = at(iy, ix + 1), b = at(iy, ix), c = at(iy + 1, ix), d = at(iy + 1, ix + 1);
      if (iy != 0) { idx.push_back(a); idx.push_back(b); idx.push_back(d); }
      if (iy != hs - 1) { idx.push_back(b); idx.push_back(c); idx.push_back(d); }
    }
  app.sphereCount = (GLsizei)idx.size();
  glGenVertexArrays(1, &app.sphereVao);
  glBindVertexArray(app.sphereVao);
  glGenBuffers(1, &app.sphereVbo);
  glBindBuffer(GL_ARRAY_BUFFER, app.sphereVbo);
  glBufferData(GL_ARRAY_BUFFER, v.size() * 4, v.data(), GL_STATIC_DRAW);
  glGenBuffers(1, &app.sphereIbo);
  glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, app.sphereIbo);
  glBufferData(GL_ELEMENT_ARRAY_BUFFER, idx.size() * 2, idx.data(), GL_STATIC_DRAW);
  glEnableVertexAttribArray(0);
  glVertexAttribPointer(0, 3, GL_FLOAT, GL_FALSE, 12, nullptr);

  const float quad[] = {-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0};
  glGenVertexArrays(1, &app.quadVao);
  glBindVertexArray(app.quadVao);
  glGenBuffers(1, &app.quadVbo);
  glBindBuffer(GL_ARRAY_BUFFER, app.quadVbo);
  glBufferData(GL_ARRAY_BUFFER, sizeof quad, quad, GL_STATIC_DRAW);
  glEnableVertexAttribArray(0);
  glVertexAttribPointer(0, 3, GL_FLOAT, GL_FALSE, 12, nullptr);

  // Flat geometry: x, y, z + RGBA8 colour (stb_easy_font's vertex layout), drawn as quads.
  const int maxQuads = 4096;
  std::vector<uint16_t> qi;
  for (int q = 0; q < maxQuads; q++) {
    uint16_t b = (uint16_t)(q * 4);
    uint16_t t[6] = {b, (uint16_t)(b + 1), (uint16_t)(b + 2), b, (uint16_t)(b + 2), (uint16_t)(b + 3)};
    qi.insert(qi.end(), t, t + 6);
  }
  glGenVertexArrays(1, &app.flatVao);
  glBindVertexArray(app.flatVao);
  glGenBuffers(1, &app.flatVbo);
  glBindBuffer(GL_ARRAY_BUFFER, app.flatVbo);
  glBufferData(GL_ARRAY_BUFFER, maxQuads * 4 * 16, nullptr, GL_DYNAMIC_DRAW);
  glGenBuffers(1, &app.flatIbo);
  glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, app.flatIbo);
  glBufferData(GL_ELEMENT_ARRAY_BUFFER, qi.size() * 2, qi.data(), GL_STATIC_DRAW);
  glEnableVertexAttribArray(0);
  glVertexAttribPointer(0, 3, GL_FLOAT, GL_FALSE, 16, nullptr);
  glEnableVertexAttribArray(1);
  glVertexAttribPointer(1, 4, GL_UNSIGNED_BYTE, GL_TRUE, 16, (void*)12);
  glBindVertexArray(0);

  glGenFramebuffers(1, &app.fbo);

  // GPU timing, where the driver has it.
  const char* ext = (const char*)glGetString(GL_EXTENSIONS);
  if (ext && strstr(ext, "GL_EXT_disjoint_timer_query")) {
    app.getQueryUi64 = (PFNGLGETQUERYOBJECTUI64VEXTPROC)eglGetProcAddress("glGetQueryObjectui64vEXT");
    if (app.getQueryUi64) {
      glGenQueries(4, app.timerQueries);
      app.timerOk = true;
    }
  }
}

// ---------------------------------------------------------------- input
static bool pressed(App& app, XrAction a, XrPath sub = XR_NULL_PATH) {
  XrActionStateGetInfo gi{XR_TYPE_ACTION_STATE_GET_INFO};
  gi.action = a;
  gi.subactionPath = sub;
  XrActionStateBoolean s{XR_TYPE_ACTION_STATE_BOOLEAN};
  xrGetActionStateBoolean(app.session, &gi, &s);
  return s.isActive && s.changedSinceLastSync && s.currentState;
}

static float value(App& app, XrAction a, XrPath sub) {
  XrActionStateGetInfo gi{XR_TYPE_ACTION_STATE_GET_INFO};
  gi.action = a;
  gi.subactionPath = sub;
  XrActionStateFloat s{XR_TYPE_ACTION_STATE_FLOAT};
  xrGetActionStateFloat(app.session, &gi, &s);
  return s.isActive ? s.currentState : 0.0f;
}

static XrVector2f stick(App& app, XrPath sub) {
  XrActionStateGetInfo gi{XR_TYPE_ACTION_STATE_GET_INFO};
  gi.action = app.aStick;
  gi.subactionPath = sub;
  XrActionStateVector2f s{XR_TYPE_ACTION_STATE_VECTOR2F};
  xrGetActionStateVector2f(app.session, &gi, &s);
  return s.isActive ? s.currentState : XrVector2f{0, 0};
}

// Place the scene like the web app's recenter(): in front of you, facing you,
// a little below eye level.
static void recenter(App& app, const M4& head) {
  V3 eye(head.m[12], head.m[13], head.m[14]);
  V3 fwd(-head.m[8], 0, -head.m[10]);
  if (length(fwd) < 1e-3f) fwd = V3(0, 0, -1);
  fwd = normalize(fwd);
  float r = R_OUT * S * XR_SCALE;
  V3 pos = eye + fwd * (0.45f + r * 0.9f);
  pos.y = eye.y - 0.12f;
  app.objectPose = translate(pos) * rotY(atan2f(-fwd.x, -fwd.z));
  app.userScale = 1.0f;
  app.placed = true;
}

// ---------------------------------------------------------------- settings, shared by controllers and the hand menu
enum Setting { SET_SPACEWARP, SET_QUALITY, SET_PASSTHROUGH, SET_FOVEATION, SET_RESOLUTION, SET_REFRESH, SET_RECENTER, SET_STATS, SET_COUNT };

static void doSetting(App& app, int which, const M4& head) {
  switch (which) {
    case SET_SPACEWARP: if (app.extSpaceWarp) app.spaceWarp = !app.spaceWarp; break;
    case SET_QUALITY: app.high = !app.high; break;
    case SET_PASSTHROUGH: if (app.ptLayer) { app.ptOn = !app.ptOn; applyPassthrough(app); } break;
    case SET_FOVEATION: if (app.extFoveation) { app.foveLevel = (app.foveLevel + 1) % 4; applyFoveation(app); } break;
    case SET_RESOLUTION: app.scaleIndex = (app.scaleIndex + 1) % WIDTH_COUNT; app.pendingResize = true; break;
    case SET_REFRESH:
      if (!app.refreshRates.empty()) {
        app.refreshIndex = (app.refreshIndex + 1) % (int)app.refreshRates.size();
        requestRefresh(app);
      }
      break;
    case SET_RECENTER: recenter(app, head); break;
    case SET_STATS: app.hud = !app.hud; break;
  }
}

static float currentHz(App& app) {
  if (app.refreshRates.empty()) return 0;
  float hz = app.refreshRates[app.refreshIndex];
  if (app.xrGetDisplayRefreshRateFB) app.xrGetDisplayRefreshRateFB(app.session, &hz);
  return hz;
}

static std::string settingLabel(App& app, int which) {
  char b[64];
  switch (which) {
    case SET_SPACEWARP: snprintf(b, sizeof b, "SpaceWarp %s", app.extSpaceWarp ? (app.spaceWarp ? "ON" : "off") : "n/a"); break;
    case SET_QUALITY: snprintf(b, sizeof b, "Quality %s", app.high ? "HIGH" : "std"); break;
    case SET_PASSTHROUGH: snprintf(b, sizeof b, "Passthru %s", app.ptLayer ? (app.ptOn ? "ON" : "off") : "n/a"); break;
    case SET_FOVEATION: snprintf(b, sizeof b, "Foveat %s", app.extFoveation ? FOVE_NAMES[app.foveLevel] : "n/a"); break;
    case SET_RESOLUTION: snprintf(b, sizeof b, "Res %d px", WIDTHS[app.scaleIndex]); break;
    case SET_REFRESH: snprintf(b, sizeof b, "Display %.0f Hz", currentHz(app)); break;
    case SET_RECENTER: snprintf(b, sizeof b, "Recenter"); break;
    default: snprintf(b, sizeof b, "Stats %s", app.hud ? "ON" : "off"); break;
  }
  return b;
}

// ---------------------------------------------------------------- hands
// Menu layout, in metres, in the menu's own plane (x right, y up, facing you).
static const float MENU_W = 0.17f, BTN_W = 0.080f, BTN_H = 0.028f, BTN_GAP = 0.010f, MENU_TOP = 0.040f;
static void buttonRect(int i, float& x0, float& y0, float& x1, float& y1) {
  int col = i % 2, row = i / 2;
  x0 = -MENU_W / 2 + col * (BTN_W + BTN_GAP);
  x1 = x0 + BTN_W;
  y1 = -row * (BTN_H + BTN_GAP * 0.6f);
  y0 = y1 - BTN_H;
}

static M4 facing(const V3& pos, const V3& eye) {
  V3 z = normalize(eye - pos);
  V3 x = cross(V3(0, 1, 0), z);
  if (length(x) < 1e-3f) x = V3(1, 0, 0);
  x = normalize(x);
  V3 y = cross(z, x);
  M4 m = M4::identity();
  m.m[0] = x.x; m.m[1] = x.y; m.m[2] = x.z;
  m.m[4] = y.x; m.m[5] = y.y; m.m[6] = y.z;
  m.m[8] = z.x; m.m[9] = z.y; m.m[10] = z.z;
  m.m[12] = pos.x; m.m[13] = pos.y; m.m[14] = pos.z;
  return m;
}

static void handleHands(App& app, XrTime time, const M4& head) {
  if (!app.extHands) return;
  V3 eye(head.m[12], head.m[13], head.m[14]);
  for (int h = 0; h < 2; h++) {
    app.handActive[h] = false;
    if (!app.tracker[h]) continue;
    XrHandJointsLocateInfoEXT li{XR_TYPE_HAND_JOINTS_LOCATE_INFO_EXT};
    li.baseSpace = app.local;
    li.time = time;
    XrHandJointLocationsEXT locs{XR_TYPE_HAND_JOINT_LOCATIONS_EXT};
    locs.jointCount = XR_HAND_JOINT_COUNT_EXT;
    locs.jointLocations = app.joints[h];
    if (XR_FAILED(app.xrLocateHandJointsEXT(app.tracker[h], &li, &locs)) || !locs.isActive) { app.pinching[h] = false; continue; }
    const XrHandJointLocationEXT& th = app.joints[h][XR_HAND_JOINT_THUMB_TIP_EXT];
    const XrHandJointLocationEXT& ix = app.joints[h][XR_HAND_JOINT_INDEX_TIP_EXT];
    const XrSpaceLocationFlags need = XR_SPACE_LOCATION_POSITION_VALID_BIT;
    if (!(th.locationFlags & need) || !(ix.locationFlags & need)) { app.pinching[h] = false; continue; }
    app.handActive[h] = true;
    V3 t(th.pose.position.x, th.pose.position.y, th.pose.position.z), i(ix.pose.position.x, ix.pose.position.y, ix.pose.position.z);
    app.indexTip[h] = i;
    app.pinchPt[h] = (t + i) * 0.5f;
    float d = length(t - i);
    // Hysteresis so a pinch does not flicker.
    if (!app.pinching[h] && d < 0.018f) app.pinching[h] = true;
    else if (app.pinching[h] && d > 0.035f) app.pinching[h] = false;
  }

  // Menu: left palm turned towards your face.
  bool wasVisible = app.menuVisible;
  if (app.handActive[0] && (app.joints[0][XR_HAND_JOINT_PALM_EXT].locationFlags & XR_SPACE_LOCATION_ORIENTATION_VALID_BIT)) {
    const XrPosef& pp = app.joints[0][XR_HAND_JOINT_PALM_EXT].pose;
    M4 palm = fromPose(pp);
    V3 palmPos(pp.position.x, pp.position.y, pp.position.z);
    V3 normal(-palm.m[4], -palm.m[5], -palm.m[6]);  // the palm faces the joint's -Y
    float facingYou = dot(normal, normalize(eye - palmPos));
    if (!app.menuVisible && facingYou > 0.55f) app.menuVisible = true;
    else if (app.menuVisible && facingYou < 0.3f && app.hoverButton < 0) app.menuVisible = false;
    if (app.menuVisible) {
      V3 target = palmPos + V3(0, 0.15f, 0);
      // Smooth it so the buttons hold still enough to poke.
      if (!wasVisible || !app.menuPosInit) app.menuPos = target;
      else app.menuPos = app.menuPos + (target - app.menuPos) * 0.25f;
      app.menuPosInit = true;
      app.menuPose = facing(app.menuPos, eye);
    }
  } else if (app.hoverButton < 0) {
    app.menuVisible = false;
  }

  // Poke buttons with the right index fingertip.
  app.hoverButton = -1;
  if (app.menuVisible && app.handActive[1]) {
    V3 q = rigidInverse(app.menuPose).point(app.indexTip[1]);
    int inside = -1;
    for (int b = 0; b < SET_COUNT; b++) {
      float x0, y0, x1, y1;
      buttonRect(b, x0, y0, x1, y1);
      if (q.x > x0 && q.x < x1 && q.y > y0 && q.y < y1) inside = b;
    }
    if (inside >= 0 && q.z > -0.03f && q.z < 0.05f) app.hoverButton = inside;
    if (app.pokeArmed && inside >= 0 && q.z < 0.008f && q.z > -0.03f) {
      doSetting(app, inside, head);
      app.pokeArmed = false;
    }
    if (q.z > 0.025f || inside < 0) app.pokeArmed = true;
  }

  // Pinch to move, two-hand pinch to scale and turn. The menu hand and a
  // poking finger never grab.
  bool use[2] = {app.pinching[0] && !app.menuVisible, app.pinching[1] && app.hoverButton < 0};
  int mask = (use[0] ? 1 : 0) | (use[1] ? 2 : 0);
  if (app.grabbing) mask = 0;  // a controller is holding it
  if (mask != app.handGrab) {
    app.handGrab = mask;
    app.handGrabPose0 = app.objectPose;
    app.handScale0 = app.userScale;
    if (mask == 3) {
      V3 d = app.pinchPt[1] - app.pinchPt[0];
      app.handD0 = fmaxf(length(d), 0.02f);
      app.handMid0 = (app.pinchPt[0] + app.pinchPt[1]) * 0.5f;
      app.handYaw0 = atan2f(d.x, d.z);
    } else if (mask) {
      app.handP0 = app.pinchPt[mask == 1 ? 0 : 1];
    }
  }
  if (app.handGrab == 1 || app.handGrab == 2) {
    V3 delta = app.pinchPt[app.handGrab == 1 ? 0 : 1] - app.handP0;
    app.objectPose = translate(delta) * app.handGrabPose0;
  } else if (app.handGrab == 3) {
    V3 d = app.pinchPt[1] - app.pinchPt[0];
    float k = length(d) / app.handD0;
    app.userScale = fminf(fmaxf(app.handScale0 * k, 0.25f), 8.0f);
    V3 mid = (app.pinchPt[0] + app.pinchPt[1]) * 0.5f;
    float dyaw = atan2f(d.x, d.z) - app.handYaw0;
    V3 p0(app.handGrabPose0.m[12], app.handGrabPose0.m[13], app.handGrabPose0.m[14]);
    M4 rot = app.handGrabPose0;
    rot.m[12] = rot.m[13] = rot.m[14] = 0;
    app.objectPose = translate(p0 + (mid - app.handMid0)) * rotY(dyaw) * rot;
  }
}

static void handleInput(App& app, XrTime time, const M4& head, float dt) {
  XrActiveActionSet active{app.actionSet, XR_NULL_PATH};
  XrActionsSyncInfo sync{XR_TYPE_ACTIONS_SYNC_INFO};
  sync.countActiveActionSets = 1;
  sync.activeActionSets = &active;
  xrSyncActions(app.session, &sync);

  for (int h = 0; h < 2; h++) {
    XrSpaceLocation loc{XR_TYPE_SPACE_LOCATION};
    xrLocateSpace(app.aimSpace[h], app.local, time, &loc);
    app.aimValid[h] = (loc.locationFlags & XR_SPACE_LOCATION_POSITION_VALID_BIT) &&
                      (loc.locationFlags & XR_SPACE_LOCATION_ORIENTATION_VALID_BIT);
    if (app.aimValid[h]) app.aimPose[h] = fromPose(loc.pose);
  }

  // Triggers act as buttons (edge on crossing 0.6).
  for (int h = 0; h < 2; h++) {
    float t = value(app, app.aTrigger, app.hand[h]);
    bool edge = t > 0.6f && app.prevTrigger[h] <= 0.6f;
    app.prevTrigger[h] = t;
    if (!edge) continue;
    doSetting(app, h == 1 ? SET_SPACEWARP : SET_FOVEATION, head);
  }
  if (pressed(app, app.aA)) doSetting(app, SET_QUALITY, head);
  if (pressed(app, app.aB)) doSetting(app, SET_PASSTHROUGH, head);
  if (pressed(app, app.aX)) doSetting(app, SET_RECENTER, head);
  if (pressed(app, app.aY)) doSetting(app, SET_STATS, head);
  // Swapchains are rebuilt before the next frame.
  if (pressed(app, app.aStickClick, app.hand[0])) doSetting(app, SET_RESOLUTION, head);
  float lg = value(app, app.aGrip, app.hand[0]);
  if (lg > 0.6f && app.prevGrip[0] <= 0.6f) doSetting(app, SET_REFRESH, head);
  app.prevGrip[0] = lg;

  // Grab with the right grip: the scene follows the controller rigidly.
  float grip = value(app, app.aGrip, app.hand[1]);
  if (app.aimValid[1]) {
    if (!app.grabbing && grip > 0.6f) {
      app.grabbing = true;
      app.grabOffset = rigidInverse(app.aimPose[1]) * app.objectPose;
    } else if (app.grabbing && grip < 0.4f) {
      app.grabbing = false;
    }
    if (app.grabbing) app.objectPose = app.aimPose[1] * app.grabOffset;
  }

  handleHands(app, time, head);

  // Scale with the right stick.
  XrVector2f s = stick(app, app.hand[1]);
  if (fabsf(s.y) > 0.15f) {
    app.userScale *= expf(s.y * dt * 1.2f);
    app.userScale = fminf(fmaxf(app.userScale, 0.25f), 8.0f);
  }
}

// ---------------------------------------------------------------- drawing
struct Eye {
  M4 view, proj, vp;
  V3 pos;
};

static M4 modelMatrix(const App& app) {
  // root (pose + scale) -> tilt (Rx 0.04, Rz -0.06) -> volume (scale S)
  return app.objectPose * scale(XR_SCALE * app.userScale) * rotX(0.04f) * rotZ(-0.06f) * scale(S);
}

static void setVolumeUniforms(App& app, GLuint p, const Eye& eye, const M4& model, float t) {
  glUseProgram(p);
  M4 mvp = eye.vp * model;
  V3 camLocal = inverse(model).point(eye.pos);
  glUniformMatrix4fv(glGetUniformLocation(p, "uMVP"), 1, GL_FALSE, mvp.m);
  glUniform3f(glGetUniformLocation(p, "uCamLocal"), camLocal.x, camLocal.y, camLocal.z);
  glUniform1f(glGetUniformLocation(p, "uT"), t);
  glUniform1f(glGetUniformLocation(p, "uSky"), 0.0f);
  glUniform3f(glGetUniformLocation(p, "uHot"), 1.0f, 0.96f, 0.9f);
  glUniform3f(glGetUniformLocation(p, "uWarm"), 1.0f, 0.72f, 0.4f);
  glUniform3f(glGetUniformLocation(p, "uCool"), 0.8f, 0.36f, 0.12f);
  glUniform1f(glGetUniformLocation(p, "uBright"), 1.9f);
  glUniform1f(glGetUniformLocation(p, "uLinearize"), app.colorFormat == GL_SRGB8_ALPHA8 ? 1.0f : 0.0f);
  const float id3[9] = {1, 0, 0, 0, 1, 0, 0, 0, 1};
  glUniformMatrix3fv(glGetUniformLocation(p, "uDirToSky"), 1, GL_FALSE, id3);
  glUniform1i(glGetUniformLocation(p, "uSkyMap"), 0);
  glUniform1f(glGetUniformLocation(p, "uDt"), (float)app.lastDt);
}

static void drawVolume(App& app, const Eye& eye, const M4& model, float t) {
  setVolumeUniforms(app, app.progVolume[app.high ? 1 : 0], eye, model, t);
  glEnable(GL_CULL_FACE);
  glCullFace(GL_FRONT);  // BackSide
  glEnable(GL_BLEND);
  glBlendFuncSeparate(GL_ONE, GL_ONE_MINUS_SRC_ALPHA, GL_ONE, GL_ONE_MINUS_SRC_ALPHA);
  glBindVertexArray(app.sphereVao);
  glDrawElements(GL_TRIANGLES, app.sphereCount, GL_UNSIGNED_SHORT, nullptr);
}

static void drawHalo(App& app, const Eye& eye, const M4& head) {
  glUseProgram(app.progHalo);
  float half = R_OUT * S * 2.4f * 0.5f * XR_SCALE * app.userScale;
  V3 c(app.objectPose.m[12], app.objectPose.m[13], app.objectPose.m[14]);
  V3 right = V3(head.m[0], head.m[1], head.m[2]) * half;
  V3 up = V3(head.m[4], head.m[5], head.m[6]) * half;
  glUniformMatrix4fv(glGetUniformLocation(app.progHalo, "uVP"), 1, GL_FALSE, eye.vp.m);
  glUniform3f(glGetUniformLocation(app.progHalo, "uCentre"), c.x, c.y, c.z);
  glUniform3f(glGetUniformLocation(app.progHalo, "uRight"), right.x, right.y, right.z);
  glUniform3f(glGetUniformLocation(app.progHalo, "uUp"), up.x, up.y, up.z);
  // 0xffa060 in linear terms
  glUniform3f(glGetUniformLocation(app.progHalo, "uTint"), 1.0f, 0.3515f, 0.1170f);
  glUniform1f(glGetUniformLocation(app.progHalo, "uOpacity"), 0.18f);
  glDisable(GL_CULL_FACE);
  glEnable(GL_BLEND);
  glBlendFuncSeparate(GL_ONE, GL_ONE, GL_ZERO, GL_ONE);
  glBindVertexArray(app.quadVao);
  glDrawArrays(GL_TRIANGLE_STRIP, 0, 4);
}

struct FlatVertex {
  float x, y, z;
  uint8_t r, g, b, a;
};

static void addQuad(std::vector<FlatVertex>& out, const M4& m, float x0, float y0, float x1, float y1, uint8_t r,
                    uint8_t g, uint8_t b, uint8_t a) {
  V3 p[4] = {m.point({x0, y0, 0}), m.point({x1, y0, 0}), m.point({x1, y1, 0}), m.point({x0, y1, 0})};
  for (auto& q : p) out.push_back({q.x, q.y, q.z, r, g, b, a});
}

static void addText(std::vector<FlatVertex>& out, const M4& panel, float x, float y, float unit, const char* text,
                    uint8_t r, uint8_t g, uint8_t b) {
  static char buf[60000];
  int quads = stb_easy_font_print(0, 0, (char*)text, nullptr, buf, sizeof buf);
  // stb's y runs down: flip it (rotX(pi)) and lift the text just off the panel.
  M4 m = panel * translate({x, y, 0.0015f}) * scale(unit) * rotX((float)M_PI);
  for (int i = 0; i < quads * 4; i++) {
    const float* v = (const float*)(buf + i * 16);
    V3 p = m.point({v[0], v[1], 0});
    out.push_back({p.x, p.y, p.z, r, g, b, 255});
  }
}

static void addDot(std::vector<FlatVertex>& out, const M4& head, const V3& p, float size, uint8_t r, uint8_t g, uint8_t b,
                   uint8_t a) {
  M4 m = head;
  m.m[12] = p.x; m.m[13] = p.y; m.m[14] = p.z;
  addQuad(out, m * rotZ(0.785f), -size, -size, size, size, r, g, b, a);
}

static void buildHandOverlay(App& app, std::vector<FlatVertex>& out, const M4& head) {
  if (!app.extHands) return;
  for (int h = 0; h < 2; h++) {
    if (!app.handActive[h]) continue;
    bool held = app.handGrab & (1 << h);
    addDot(out, head, app.pinchPt[h], app.pinching[h] ? 0.006f : 0.004f, held ? 255 : 140, held ? 200 : 190, held ? 120 : 255,
           app.pinching[h] ? 230 : 140);
  }
  if (!app.menuVisible) return;
  const M4& m = app.menuPose;
  float bottom = -(SET_COUNT / 2) * (BTN_H + BTN_GAP * 0.6f);
  addQuad(out, m, -MENU_W / 2 - 0.008f, MENU_TOP + 0.006f, MENU_W / 2 + 0.008f, bottom - 0.004f, 8, 10, 18, 215);
  // Stats lines at the top.
  char gpu[32] = "n/a";
  if (app.timerOk) snprintf(gpu, sizeof gpu, "%.1f ms", app.gpuMs);
  char stats[256];
  snprintf(stats, sizeof stats, "App %.1f fps   GPU %s\nEye %dx%d", app.fps, gpu, app.color[0].width, app.color[0].height);
  addText(out, m, -MENU_W / 2, MENU_TOP, 0.0011f, stats, 255, 236, 200);
  for (int b = 0; b < SET_COUNT; b++) {
    float x0, y0, x1, y1;
    buttonRect(b, x0, y0, x1, y1);
    bool hov = app.hoverButton == b;
    addQuad(out, m * translate({0, 0, 0.0008f}), x0, y0, x1, y1, hov ? 70 : 32, hov ? 90 : 40, hov ? 140 : 62, 235);
    std::string label = settingLabel(app, b);
    const float unit = 0.00085f;
    float tw = stb_easy_font_width((char*)label.c_str()) * unit;
    addText(out, m, (x0 + x1) * 0.5f - tw * 0.5f, (y0 + y1) * 0.5f + 3.5f * unit, unit, label.c_str(), 235, 240, 255);
  }
  // Fingertip marker, so you can see how close you are.
  if (app.handActive[1]) addDot(out, head, app.indexTip[1], 0.003f, 255, 255, 255, app.hoverButton >= 0 ? 255 : 160);
}

static void buildOverlay(App& app, std::vector<FlatVertex>& out, const M4& head) {
  out.clear();
  buildHandOverlay(app, out, head);
  // Controller markers: a small diamond at each aim pose.
  for (int h = 0; h < 2; h++) {
    if (!app.aimValid[h]) continue;
    M4 m = app.aimPose[h] * rotZ(0.785f);
    addQuad(out, m, -0.006f, -0.006f, 0.006f, 0.006f, 140, 190, 255, 200);
    M4 m2 = app.aimPose[h] * rotY(1.5708f) * rotZ(0.785f);
    addQuad(out, m2, -0.006f, -0.006f, 0.006f, 0.006f, 140, 190, 255, 200);
  }
  if (!app.hud || !app.aimValid[0]) return;

  char rr[32] = "n/a";
  if (!app.refreshRates.empty()) {
    float hz = app.refreshRates[app.refreshIndex];
    if (app.xrGetDisplayRefreshRateFB) app.xrGetDisplayRefreshRateFB(app.session, &hz);
    snprintf(rr, sizeof rr, "%.0f Hz", hz);
  }
  char gpu[32] = "n/a";
  if (app.timerOk) snprintf(gpu, sizeof gpu, "%.1f ms", app.gpuMs);
  char text[1024];
  snprintf(text, sizeof text,
           "ASTRO XR native - stage 1\n"
           "App fps   %.1f\n"
           "GPU       %s\n"
           "Display   %s   [L grip]\n"
           "Res       %dx%d   [L stick click]\n"
           "SpaceWarp %s   [R trigger]\n"
           "Quality   %s   [A]\n"
           "Passthru  %s   [B]\n"
           "Foveation %s   [L trigger]\n"
           "Recenter [X]  Hide [Y]\n"
           "Grab: R grip  Scale: R stick",
           app.fps, gpu, rr, app.color[0].width, app.color[0].height, app.extSpaceWarp ? (app.spaceWarp ? "ON" : "off") : "n/a", app.high ? "HIGH" : "standard",
           app.ptLayer ? (app.ptOn ? "ON" : "off") : "n/a", app.extFoveation ? FOVE_NAMES[app.foveLevel] : "n/a");

  // Panel above the left controller, tilted towards your eyes.
  const float unit = 0.0011f;  // metres per stb_easy_font unit
  M4 panel = app.aimPose[0] * translate({-0.07f, 0.05f, 0.0f}) * rotX(-0.6f);
  int w = stb_easy_font_width(text), h = stb_easy_font_height(text);
  // Panel space: x right, y up. stb's y runs down, so flip it.
  M4 textM = panel * scale(unit) * rotX((float)M_PI);  // flips y (and z)
  addQuad(out, panel, -4 * unit, 4 * unit, (w + 4) * unit, -(h + 4) * unit, 8, 10, 18, 200);

  static char buf[60000];
  int quads = stb_easy_font_print(0, 0, text, nullptr, buf, sizeof buf);
  const float* q = (const float*)buf;
  for (int i = 0; i < quads * 4; i++) {
    const float* v = (const float*)(buf + i * 16);
    V3 p = textM.point({v[0], v[1], -0.5f});
    out.push_back({p.x, p.y, p.z, 255, 236, 200, 255});
  }
  (void)q;
}

static void drawOverlay(App& app, const Eye& eye, const std::vector<FlatVertex>& verts) {
  if (verts.empty()) return;
  glUseProgram(app.progFlat);
  glUniformMatrix4fv(glGetUniformLocation(app.progFlat, "uMVP"), 1, GL_FALSE, eye.vp.m);
  glDisable(GL_CULL_FACE);
  glEnable(GL_BLEND);
  glBlendFuncSeparate(GL_ONE, GL_ONE_MINUS_SRC_ALPHA, GL_ONE, GL_ONE_MINUS_SRC_ALPHA);
  glBindVertexArray(app.flatVao);
  glBindBuffer(GL_ARRAY_BUFFER, app.flatVbo);
  size_t n = verts.size() > 4096 * 4 ? 4096 * 4 : verts.size();
  glBufferSubData(GL_ARRAY_BUFFER, 0, n * sizeof(FlatVertex), verts.data());
  glDrawElements(GL_TRIANGLES, (GLsizei)(n / 4 * 6), GL_UNSIGNED_SHORT, nullptr);
}

static void drawMotion(App& app, const Eye& eye, const M4& model, float t) {
  setVolumeUniforms(app, app.progMotion, eye, model, t);
  glEnable(GL_CULL_FACE);
  glCullFace(GL_FRONT);
  glDisable(GL_BLEND);
  glBindVertexArray(app.sphereVao);
  glDrawElements(GL_TRIANGLES, app.sphereCount, GL_UNSIGNED_SHORT, nullptr);
}

static uint32_t acquire(Swapchain& sc) {
  uint32_t i = 0;
  XrSwapchainImageAcquireInfo ai{XR_TYPE_SWAPCHAIN_IMAGE_ACQUIRE_INFO};
  xrAcquireSwapchainImage(sc.handle, &ai, &i);
  XrSwapchainImageWaitInfo wi{XR_TYPE_SWAPCHAIN_IMAGE_WAIT_INFO};
  wi.timeout = XR_INFINITE_DURATION;
  xrWaitSwapchainImage(sc.handle, &wi);
  return i;
}

static void release(Swapchain& sc) {
  XrSwapchainImageReleaseInfo ri{XR_TYPE_SWAPCHAIN_IMAGE_RELEASE_INFO};
  xrReleaseSwapchainImage(sc.handle, &ri);
}

static void renderFrame(App& app) {
  if (app.pendingResize) {
    app.pendingResize = false;
    createColorSwapchains(app);
  }
  XrFrameWaitInfo fwi{XR_TYPE_FRAME_WAIT_INFO};
  XrFrameState fs{XR_TYPE_FRAME_STATE};
  if (!XR(xrWaitFrame(app.session, &fwi, &fs))) return;
  XrFrameBeginInfo fbi{XR_TYPE_FRAME_BEGIN_INFO};
  xrBeginFrame(app.session, &fbi);

  // Animate on the display clock (when each frame will actually be shown), not
  // the CPU clock, so the disk turns evenly even if frames are submitted unevenly.
  double now = nowSeconds();
  double shown = fs.predictedDisplayTime * 1e-9;
  float dt = app.lastFrame > 0 ? (float)fmin(fmax(shown - app.lastFrame, 0.0), 0.1) : 0.0f;
  app.lastFrame = shown;
  app.animTime += dt;
  if (dt > 0) app.lastDt = dt;
  app.fpsFrames++;
  if (now - app.fpsWindowStart >= 1.0) {
    app.fps = app.fpsFrames / (now - app.fpsWindowStart);
    app.fpsFrames = 0;
    app.fpsWindowStart = now;
  }

  XrSpaceLocation headLoc{XR_TYPE_SPACE_LOCATION};
  xrLocateSpace(app.view, app.local, fs.predictedDisplayTime, &headLoc);
  M4 head = fromPose(headLoc.pose);
  bool headValid = headLoc.locationFlags & XR_SPACE_LOCATION_POSITION_VALID_BIT;
  if (!app.placed && headValid) recenter(app, head);
  handleInput(app, fs.predictedDisplayTime, head, dt);

  std::vector<XrCompositionLayerBaseHeader*> layers;
  XrCompositionLayerPassthroughFB ptLayer{XR_TYPE_COMPOSITION_LAYER_PASSTHROUGH_FB};
  XrCompositionLayerProjection proj{XR_TYPE_COMPOSITION_LAYER_PROJECTION};
  XrCompositionLayerProjectionView pv[2]{{XR_TYPE_COMPOSITION_LAYER_PROJECTION_VIEW},
                                         {XR_TYPE_COMPOSITION_LAYER_PROJECTION_VIEW}};
  XrCompositionLayerSpaceWarpInfoFB swi[2]{{XR_TYPE_COMPOSITION_LAYER_SPACE_WARP_INFO_FB},
                                           {XR_TYPE_COMPOSITION_LAYER_SPACE_WARP_INFO_FB}};

  if (fs.shouldRender) {
    XrViewLocateInfo vli{XR_TYPE_VIEW_LOCATE_INFO};
    vli.viewConfigurationType = XR_VIEW_CONFIGURATION_TYPE_PRIMARY_STEREO;
    vli.displayTime = fs.predictedDisplayTime;
    vli.space = app.local;
    XrViewState vs{XR_TYPE_VIEW_STATE};
    XrView views[2]{{XR_TYPE_VIEW}, {XR_TYPE_VIEW}};
    uint32_t nv = 0;
    xrLocateViews(app.session, &vli, &vs, 2, &nv, views);

    M4 model = modelMatrix(app);
    static std::vector<FlatVertex> overlay;
    buildOverlay(app, overlay, head);

    // GPU timer around both eyes.
    int qi = app.timerFrame % 4;
    if (app.timerOk) {
      if (app.timerFrame >= 4) {
        GLuint avail = 0;
        glGetQueryObjectuiv(app.timerQueries[qi], GL_QUERY_RESULT_AVAILABLE, &avail);
        if (avail) {
          GLuint64 ns = 0;
          app.getQueryUi64(app.timerQueries[qi], GL_QUERY_RESULT, &ns);
          app.gpuMs = app.gpuMs * 0.9 + (ns / 1e6) * 0.1;
        }
      }
      glBeginQuery(GL_TIME_ELAPSED_EXT, app.timerQueries[qi]);
    }

    for (int e = 0; e < 2; e++) {
      Eye eye;
      M4 eyePose = fromPose(views[e].pose);
      eye.view = rigidInverse(eyePose);
      eye.proj = projection(views[e].fov, NEAR_Z, FAR_Z);
      eye.vp = eye.proj * eye.view;
      eye.pos = V3(eyePose.m[12], eyePose.m[13], eyePose.m[14]);

      Swapchain& sc = app.color[e];
      uint32_t img = acquire(sc);
      glBindFramebuffer(GL_FRAMEBUFFER, app.fbo);
      glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, sc.images[img].image, 0);
      glFramebufferTexture2D(GL_FRAMEBUFFER, GL_DEPTH_ATTACHMENT, GL_TEXTURE_2D, 0, 0);
      glViewport(0, 0, sc.width, sc.height);
      glDisable(GL_DEPTH_TEST);
      glDepthMask(GL_FALSE);
      glClearColor(0, 0, 0, app.ptOn ? 0.0f : 1.0f);
      glClear(GL_COLOR_BUFFER_BIT);
      drawHalo(app, eye, head);
      drawVolume(app, eye, model, (float)app.animTime);
      drawOverlay(app, eye, overlay);
      GLenum inv = GL_DEPTH_ATTACHMENT;
      glInvalidateFramebuffer(GL_FRAMEBUFFER, 1, &inv);
      release(sc);

      pv[e].pose = views[e].pose;
      pv[e].fov = views[e].fov;
      pv[e].subImage.swapchain = sc.handle;
      pv[e].subImage.imageRect = {{0, 0}, {sc.width, sc.height}};

      if (app.spaceWarp) {
        // Motion vectors for the turning disk, and depth, at the runtime's smaller size.
        Swapchain& mv = app.motion[e];
        Swapchain& dp = app.depth[e];
        uint32_t mi = acquire(mv), di = acquire(dp);
        glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, mv.images[mi].image, 0);
        glFramebufferTexture2D(GL_FRAMEBUFFER, GL_DEPTH_ATTACHMENT, GL_TEXTURE_2D, dp.images[di].image, 0);
        glViewport(0, 0, mv.width, mv.height);
        glColorMask(GL_TRUE, GL_TRUE, GL_TRUE, GL_TRUE);
        glClearColor(0, 0, 0, 0);
        glDepthMask(GL_TRUE);
        glClearDepthf(1.0f);
        glClear(GL_COLOR_BUFFER_BIT | GL_DEPTH_BUFFER_BIT);
        glEnable(GL_DEPTH_TEST);
        glDepthFunc(GL_LESS);
        drawMotion(app, eye, model, (float)app.animTime);
        glDisable(GL_DEPTH_TEST);
        glDepthMask(GL_FALSE);
        release(mv);
        release(dp);

        swi[e].motionVectorSubImage.swapchain = mv.handle;
        swi[e].motionVectorSubImage.imageRect = {{0, 0}, {mv.width, mv.height}};
        swi[e].depthSubImage.swapchain = dp.handle;
        swi[e].depthSubImage.imageRect = {{0, 0}, {dp.width, dp.height}};
        swi[e].appSpaceDeltaPose.orientation.w = 1;
        swi[e].minDepth = 0.0f;
        swi[e].maxDepth = 1.0f;
        swi[e].nearZ = NEAR_Z;
        swi[e].farZ = FAR_Z;
        pv[e].next = &swi[e];
      }
    }
    glBindFramebuffer(GL_FRAMEBUFFER, 0);
    if (app.timerOk) {
      glEndQuery(GL_TIME_ELAPSED_EXT);
      app.timerFrame++;
    }

    if (app.ptOn && app.ptLayer) {
      ptLayer.layerHandle = app.ptLayer;
      layers.push_back((XrCompositionLayerBaseHeader*)&ptLayer);
    }
    proj.space = app.local;
    proj.layerFlags = XR_COMPOSITION_LAYER_BLEND_TEXTURE_SOURCE_ALPHA_BIT;
    proj.viewCount = 2;
    proj.views = pv;
    layers.push_back((XrCompositionLayerBaseHeader*)&proj);
  }

  XrFrameEndInfo fei{XR_TYPE_FRAME_END_INFO};
  fei.displayTime = fs.predictedDisplayTime;
  fei.environmentBlendMode = XR_ENVIRONMENT_BLEND_MODE_OPAQUE;
  fei.layerCount = (uint32_t)layers.size();
  fei.layers = layers.data();
  xrEndFrame(app.session, &fei);
}

// ---------------------------------------------------------------- events / lifecycle
static void pollEvents(App& app) {
  XrEventDataBuffer ev{XR_TYPE_EVENT_DATA_BUFFER};
  while (xrPollEvent(app.instance, &ev) == XR_SUCCESS) {
    switch (ev.type) {
      case XR_TYPE_EVENT_DATA_SESSION_STATE_CHANGED: {
        auto* sc = (XrEventDataSessionStateChanged*)&ev;
        app.state = sc->state;
        LOG("session state %d", (int)app.state);
        if (app.state == XR_SESSION_STATE_READY) {
          XrSessionBeginInfo bi{XR_TYPE_SESSION_BEGIN_INFO};
          bi.primaryViewConfigurationType = XR_VIEW_CONFIGURATION_TYPE_PRIMARY_STEREO;
          if (XR(xrBeginSession(app.session, &bi))) {
            app.running = true;
            if (app.xrPerfSettingsSetPerformanceLevelEXT) {
              app.xrPerfSettingsSetPerformanceLevelEXT(app.session, XR_PERF_SETTINGS_DOMAIN_CPU_EXT,
                                                       XR_PERF_SETTINGS_LEVEL_SUSTAINED_HIGH_EXT);
              app.xrPerfSettingsSetPerformanceLevelEXT(app.session, XR_PERF_SETTINGS_DOMAIN_GPU_EXT,
                                                       XR_PERF_SETTINGS_LEVEL_SUSTAINED_HIGH_EXT);
            }
            requestRefresh(app);
            applyPassthrough(app);
          }
        } else if (app.state == XR_SESSION_STATE_STOPPING) {
          xrEndSession(app.session);
          app.running = false;
        } else if (app.state == XR_SESSION_STATE_EXITING || app.state == XR_SESSION_STATE_LOSS_PENDING) {
          app.exitRequested = true;
        }
        break;
      }
      case XR_TYPE_EVENT_DATA_INSTANCE_LOSS_PENDING:
        app.exitRequested = true;
        break;
      default:
        break;
    }
    ev = {XR_TYPE_EVENT_DATA_BUFFER};
  }
}

static void onCmd(android_app* a, int32_t cmd) {
  if (cmd == APP_CMD_DESTROY) ((App*)a->userData)->exitRequested = true;
}

void android_main(android_app* android) {
  App app;
  app.android = android;
  android->userData = &app;
  android->onAppCmd = onCmd;
  app.t0 = app.fpsWindowStart = nowSeconds();

  JNIEnv* env = nullptr;
  android->activity->vm->AttachCurrentThread(&env, nullptr);

  bool ok = initEgl(app) && initInstance(app);
  if (ok) {
    initInput(app);
    ok = initSession(app);
  }
  if (ok) initGl(app);
  if (!ok) LOGE("startup failed");

  while (!android->destroyRequested) {
    int events = 0;
    android_poll_source* source = nullptr;
    // Block while the session is idle, spin while it runs.
    int timeout = (!ok || (!app.running && !app.exitRequested)) ? 100 : 0;
    while (ALooper_pollOnce(timeout, nullptr, &events, (void**)&source) >= 0) {
      if (source) source->process(android, source);
      if (android->destroyRequested) break;
      timeout = 0;
    }
    if (!ok) continue;
    if (app.exitRequested) {
      ANativeActivity_finish(android->activity);
      app.exitRequested = false;
      ok = false;
      continue;
    }
    pollEvents(app);
    if (app.running) renderFrame(app);
  }

  if (app.session) xrDestroySession(app.session);
  if (app.instance) xrDestroyInstance(app.instance);
  if (app.display != EGL_NO_DISPLAY) {
    eglMakeCurrent(app.display, EGL_NO_SURFACE, EGL_NO_SURFACE, EGL_NO_CONTEXT);
    if (app.surface != EGL_NO_SURFACE) eglDestroySurface(app.display, app.surface);
    if (app.context != EGL_NO_CONTEXT) eglDestroyContext(app.display, app.context);
    eglTerminate(app.display);
  }
  android->activity->vm->DetachCurrentThread();
}
