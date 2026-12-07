# Astro WebXR

A god's-eye view of the solar system, floating in your room. Built for
**Meta Quest 3 mixed reality** with WebXR and Three.js.

- **Passthrough MR:** the Sun and planets hover at table height in front of you, so you look down on the whole system.
- **Pluto too:** with its tilted, eccentric orbit that dips inside Neptune's, its blue haze, and Charon locked face to face with it.
- **Real positions:** planets are placed with JPL's Keplerian orbital elements, so "Today" shows where they actually are. The Moon's phase is correct too.
- **Bend time:** run from real time up to 1 year per second, forwards or backwards (1800 to 2200).
- **Touch the cosmos:** point at any planet to get a card with live distance from the Sun, year and day length, and a fact.
- **Hands or controllers:** everything works with hand tracking (pinch) and with Touch Plus controllers.
- **Photoreal graphics:** 4K Earth with night-side city lights, glinting oceans, moving clouds that cast shadows, and a blue atmosphere with sunset-tinted edges; 4K Jupiter; relief-shaded Moon, Mercury and Mars; an animated Sun with a streaming corona; Saturn's rings shadowing the planet, and the planet shadowing its rings; lumpy, lit asteroids.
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

The floating panel (lower-left) has Slower, Pause, Faster, Today, Labels, Orbits and Recenter.
On desktop: drag to orbit, scroll to zoom, click to select.

## Running it

WebXR needs a secure context (HTTPS or `localhost`).

**GitHub Pages (easiest):** in the repo's *Settings → Pages*, set *Source* to
**GitHub Actions**. Each push to `main` deploys via `.github/workflows/pages.yml`.
Open the Pages URL in the Quest Browser and press **Enter mixed reality**.

**Local, over USB:**

```sh
python3 -m http.server 8080
adb reverse tcp:8080 tcp:8080   # Quest connected with developer mode on
```

Then open `http://localhost:8080` in the Quest Browser.

## Layout

```
index.html        landing page + import map
style.css
src/main.js       scene, XR session, input, UI, frame loop
src/bodies.js     planet data, orbital mechanics, display scale
src/materials.js  texture loading, Sun/corona, atmosphere, Earth and Saturn shaders
src/textures.js   procedural placeholder textures
assets/textures/  photographic planet maps
src/ui.js         canvas-texture buttons, panels and labels
vendor/three/     Three.js r187 (MIT)
```

## Credits

Planet, Sun, ring and Milky Way textures are from
[Solar System Scope](https://www.solarsystemscope.com/textures/), licensed
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). They were resized and
recompressed for this app, and the Earth specular map was inverted into a roughness map.

Pluto's map is NASA/JHUAPL/SwRI's New Horizons global colour map (PIA11707, public domain).
New Horizons never saw Pluto's southern third, so that area is filled with mirrored northern terrain.

## Releasing an update

Browsers (the Quest Browser especially) cache the page's modules and textures.
When you change anything, bump the `?v=` number everywhere it appears
(`index.html`, the imports at the top of `src/main.js`, and `loadTexture` in
`src/materials.js`) and the "Build" line in `index.html`.
