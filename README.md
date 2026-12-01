# Black Hole Simulation

Real-time WebGL black hole built with [three.js](https://threejs.org) (r187).

**Live:** https://kaustavray21.github.io/black-hole/

## Features
- Event-horizon shadow and photon ring
- Screen-space gravitational lensing (the far side of the disk wraps over and under the hole)
- 30k-particle accretion disk with relativistic Doppler beaming
- Cycle: disk formation → accretion → ejection
- Bloom post-processing and a background starfield
- Orbit / zoom / pan controls (mouse and touch)

## Controls
| Key | Action |
| --- | --- |
| Drag | Orbit |
| Scroll / pinch | Zoom |
| Right-drag | Pan |
| Space | Pause / resume |
| L | Toggle lensing |
| B | Toggle bloom |
| R | Reset camera |

## Run locally
ES modules need an HTTP server (opening `index.html` directly won't work):

```bash
python3 -m http.server 8000
# open http://localhost:8000
```

No build step: three.js loads from jsDelivr via an import map in `index.html`.
