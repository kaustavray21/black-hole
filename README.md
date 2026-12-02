# Black Hole Simulation

A real-time, ray-traced Schwarzschild black hole in the browser, built with
[three.js](https://threejs.org) and [Vite](https://vite.dev).

**Live:** https://kaustavray21.github.io/black-hole/

![Black hole](public/og.png)

## Features

- **Ray-traced lensing**: every pixel follows a light ray through curved spacetime
  (Schwarzschild null geodesics), producing the shadow, photon ring and lensed
  far side of the disk. Background stars are lensed too.
- **Blackbody gas disk**: Shakura–Sunyaev temperature profile, relativistic
  Doppler beaming and gravitational redshift.
- **GPU particles**: 30k–400k particles computed entirely in the vertex shader,
  running a cycle of disk formation → accretion → an **all-direction burst** with bipolar
  jets → a **nebula remnant** that expands and dissolves into the dark while
  matter falls back to rebuild the disk.
- **Volumetric nebula**: the remnant is ray-marched through a baked 3D noise
  texture (domain-warped, ridged filaments, dust lanes) along the bent light
  rays, so the gas is lensed like everything else.
- **Two gas rings**: the main disk and the tilted ring are both ray-traced gas,
  with particles adding detail.
- **Coherent disk rotation**: gas and particles share one rotation law, with a
  two-armed spiral density wave and orbiting hot spots.
- **Colour grading**: hue-preserving filmic tone mapping, split toning,
  vignette, grain and lens aberration, with looks (Cinematic, Gargantua,
  Natural, Vivid, and a radio-telescope false-colour "EHT" mode) plus exposure.
- **Controls**: mass, disk temperature, ring tilt, particle count, bloom,
  quality presets (with FPS-based auto quality) and camera presets.
- **Educational overlay**: labels for the shadow, photon ring, event horizon and
  ISCO, plus a "What am I seeing?" panel.
- **Capture**: PNG screenshots and WebM/MP4 video recording.
- Pauses when the tab is hidden; works with mouse and touch.

Not modelled: black hole spin (Kerr metric). Particles are lensed through a
single-plane approximation, and particles in front of the hole are not lensed.

## Shortcuts

| Key            | Action                              |
| -------------- | ----------------------------------- |
| Drag           | Orbit                               |
| Scroll / pinch | Zoom                                |
| Right-drag     | Pan                                 |
| Space          | Pause / resume                      |
| L / G / B / H  | Lensing / gas disk / bloom / labels |
| C              | Cycle colour look                   |
| 1–5            | Camera presets                      |
| R              | Reset camera                        |
| S / V          | Screenshot / record video           |
| ?              | Info panel                          |

## Development

```bash
npm install
npm run dev        # dev server with hot reload
npm run build      # production build → dist/
npm run preview    # serve the build
npm run lint       # ESLint
npm run format     # Prettier
```

Pushing to `main` deploys to GitHub Pages via `.github/workflows/deploy.yml`
(lint → format check → build → deploy).

## Project layout

```
src/
  main.js            UI wiring, keyboard shortcuts
  app.js             renderer, camera, render pipeline, frame loop
  raytraceShader.js  geodesic ray tracer + gas disk + composite
  particleSystem.js  GPU particle cycle (formation, accretion, jets)
  starfield.js       star cubemap: Milky Way band, dust lanes, nebulae
  gradeShader.js     colour grading pass + looks
  annotations.js     SVG labels overlay
  quality.js         quality presets + FPS auto-adjust
  recorder.js        screenshot / video capture
  glsl.js            shared GLSL (hash, noise, blackbody, disk kinematics)
  noiseTexture.js    baked tileable 3D noise for the volumetric nebula
```
