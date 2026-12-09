# Astro WebXR

A god's-eye view of the cosmos, floating in your room. Built for
**Meta Quest 3 mixed reality** with WebXR and Three.js.

- **Ten scenes:** press **Scenes** on the floating panel (it opens by itself when you enter MR) and pick one:
  - **Solar System:** the planets where they are today.
  - **The Sun:** a close-up star with boiling granulation, sunspots with filamentary penumbras, limb darkening, looping and erupting prominences, a streaming corona and occasional flares (press **Flare!**).
  - **Earth & Moon:** a big globe with live day and night, the real Moon phase, and real-time rotation. Its atmosphere is ray-marched Rayleigh and Mie scattering (blue limb, red terminator), and auroras dance around both poles on the night side.
  - **Milky Way:** ESO's face-on map of our galaxy, built in 3D: a thin disk, a swollen central bulge and 27,000 3D stars, with the arms named and a "you are here" marker.
  - **Carina Nebula:** JWST's Cosmic Cliffs at 4K, sculpted into 3D relief you can lean into and look around.
  - **Pillars of Creation:** the Eagle Nebula's pillars from JWST, also at 4K and in 3D.
  - **Black Hole:** a Gargantua-style black hole, ray traced in real time through curved space-time. The far side of the disk bends over the top and bottom of the shadow, and a thin photon ring circles it. With passthrough off, the Milky Way behind it is lensed too.
  - **Andromeda:** a real photo of our neighbour galaxy mapped onto a tilted 3D disk, so from where you stand you get the view from Earth, and walking around shows the disk and bulge in 3D. Its companions M32 and M110 float alongside.
  - **Supernova:** watch a star explode, then its debris grows into Webb's Cassiopeia A, built as a thick 3D shell. **Replay** (on the panel) runs it again.
  - **Quasar:** an artist's model of a feeding supermassive black hole, with a ray-traced white-hot disk, a ray-marched torus of dust clouds whose inner wall glows in the disk's light (edge-on it hides the core), jets at nearly light speed and giant radio lobes.
  Glowing hotspots in each scene open info cards.
- **Passthrough MR:** the Sun and planets hover at table height in front of you, so you look down on the whole system.
- **Pluto too:** with its tilted, eccentric orbit that dips inside Neptune's, its blue haze, and Charon locked face to face with it.
- **Real positions:** planets are placed with JPL's Keplerian orbital elements, so "Today" shows where they actually are. The Moon's phase is correct too.
- **Bend time:** run from real time up to 1 year per second, forwards or backwards (1800 to 2200).
- **Touch the cosmos:** point at any planet to get a card with live distance from the Sun, year and day length, and a fact.
- **Room or space:** turn passthrough off to swap your room for a full starry sky, like VR.
- **Hands or controllers:** everything works with hand tracking (pinch) and with Touch Plus controllers.
- **Photoreal graphics:** 4K Earth with night-side city lights, glinting oceans, moving clouds that cast shadows, and a blue atmosphere with sunset-tinted edges; 4K Jupiter whose cloud bands flow along their jets while the Great Red Spot turns; relief-shaded Moon, Mercury and Mars; an animated Sun with granulation, sunspots, prominences and a streaming corona; Saturn's rings shadowing the planet, and the planet shadowing its rings; lumpy, lit asteroids.
- **No build step:** Three.js is vendored. Low-res procedural textures appear instantly, and the photographic maps (~7.5 MB) replace them as they load.

Distances are square-root compressed and planet sizes are exaggerated, so
Mercury and Neptune fit on the same tabletop, roughly 1 m across.

## Controls

| Action | Controllers | Hands |
| --- | --- | --- |
| Select a planet / press a button | Point + trigger | Point + pinch |
| Move the solar system | Trigger on empty space, or grip, then drag | Pinch on empty space and drag |
| Scale & rotate | Grab with both controllers, pull apart / twist | Pinch with both hands, pull apart / twist |
| Slower / faster time | Thumbstick left / right | Panel buttons |
| Grow / shrink | Thumbstick up / down | Two-hand pinch |
| Toggle labels / pause | A or X / B or Y | Panel buttons |
| Passthrough on / off | Click a thumbstick | Panel button |

The floating panel (lower-left) has Slower, Pause, Faster, Today, Scenes, Labels, Guides, Recenter and Passthru.
**Passthru** switches between your room (mixed reality) and full space: with it off,
the room is replaced by stars and the Milky Way all around you. The choice is remembered.
On the landing page you can also pick the starting scene, or link straight to one with `?scene=carina` (`solar`, `sun`, `earth`, `galaxy`, `carina`, `pillars`, `blackhole`, `andromeda`, `supernova`, `quasar`).
On desktop: drag to orbit, scroll to zoom, click to select.

## Running it

WebXR needs a secure context (HTTPS or `localhost`).

**GitHub Pages (easiest):** in the repo's *Settings → Pages*, set *Source* to
**GitHub Actions**. Each push to `main` deploys via `.github/workflows/pages.yml`.
Open the Pages URL in the Quest Browser and press **Enter mixed reality**
(or **Enter VR** for a fully virtual session).

**Local, over USB:**

```sh
python3 -m http.server 8080
adb reverse tcp:8080 tcp:8080   # Quest connected with developer mode on
```

Then open `http://localhost:8080` in the Quest Browser.

**PC VR (Virtual Desktop, Air Link, Quest Link or SteamVR):** your PC's GPU renders
everything and streams it to the headset, so the heavy scenes (black hole, quasar,
Sun) run at full resolution with no foveation. It is VR only: desktop browsers have
no passthrough, so space surrounds you.

1. Connect the headset to the PC (for Virtual Desktop: open it on the Quest and connect
   to the Streamer). The browser talks to the headset through the PC's active OpenXR
   runtime: Virtual Desktop's own (VDXR, chosen in the Streamer's settings), SteamVR,
   or the Meta Quest Link app.
2. On the PC, open the site in Chrome or Edge and press **Enter PC VR**.
3. Put the headset on. Controllers, the floating panel and hand tracking work as in MR.

## Performance

- Everything renders at full resolution: image quality comes first.
- Two graphics levels, picked automatically: **standard** on the Quest browser and
  **high** where a PC renders (PC VR and the desktop preview). High traces the black
  hole and quasar with 4 rays per pixel (a crisp photon ring, no shimmer), finer light
  bending steps and extra filament detail; doubles the quasar torus's ray steps and
  Earth's scattering samples; and triples the stars in the Milky Way and Andromeda.
  `?quality=high` or `?quality=standard` overrides. The landing page shows the level
  and GPU in use.
- Bloom (high quality): the Sun, the black hole's disk and the quasar's jets glow, with
  light spilling softly around them. It works in VR: the glowing objects are drawn
  again per eye into a small HDR image, blurred down and back up a mip chain, and
  added over that eye's view. `?bloom=1` or `?bloom=0` overrides.
- Fixed foveated rendering is on in the headset (strongest in the heaviest scenes) and
  off on a PC.

## Native Quest app (experimental)

`native/` holds a native OpenXR build for Quest 3, to sideload as an APK. Stage 1
shows the black hole with SpaceWarp, passthrough and the same shaders as the web
build. See [native/README.md](native/README.md).

## Layout

```
index.html        landing page + import map
style.css
src/main.js       scene, XR session, input, UI, frame loop
src/bodies.js     planet data, orbital mechanics, display scale
src/materials.js  texture loading, Sun/corona, atmosphere, Earth and Saturn shaders
src/textures.js   procedural placeholder textures
src/sun.js        photosphere, chromosphere, prominence and corona shaders
src/atmosphere.js scattering atmosphere and aurora shaders
src/scenes/       one module per scene
assets/textures/  photographic planet maps
src/ui.js         canvas-texture buttons, panels and labels
src/bloom.js      selective HDR bloom that works per eye in WebXR
vendor/three/     Three.js r187 (MIT)
```

## Credits

Planet, Sun, ring and Milky Way textures are from
[Solar System Scope](https://www.solarsystemscope.com/textures/), licensed
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). They were resized and
recompressed for this app, and the Earth specular map was inverted into a roughness map.

Pluto's map is NASA/JHUAPL/SwRI's New Horizons global colour map (PIA11707, public domain).
New Horizons never saw Pluto's southern third, so that area is filled with mirrored northern terrain.

The Carina Nebula and Pillars of Creation images are from NASA, ESA, CSA and STScI
(ESA/Webb weic2205a and weic2216b), licensed [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
They were downscaled to 4096 px, and their 3D depth is estimated from the image's colours, not measured.

The face-on Milky Way map is by NASA/JPL-Caltech/ESO/R. Hurt (ESO eso1339g), licensed
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). It is an artist's map built from survey data.

Andromeda is T.A. Rector & B.A. Wolpa / NOIRLab / NSF / AURA (Kitt Peak, `noao-m31`), licensed
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). It was rotated and cropped, the foreground
Milky Way stars were removed, and M32 and M110 were cut out as separate sprites.

Cassiopeia A is NASA, ESA, CSA, D. Milisavljevic (Purdue University), T. Temim (Princeton University), I. De Looze (UGent), J. DePasquale (STScI)
(ESA/Webb `weic2311a`), licensed [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The 3D shell is an
artistic reconstruction from the 2D image. The quasar is an artist's model, not an image.

## Releasing an update

Browsers (the Quest Browser especially) cache the page's modules and textures.
When you change anything, bump the `?v=` number everywhere it appears
(`index.html`, the imports at the top of `src/main.js`, and `loadTexture` in
`src/materials.js`) and the "Build" line in `index.html`.
