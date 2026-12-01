import * as THREE from "three";

/**
 * Tileable 3D fBm noise baked into a small RG volume texture (two independent
 * channels). Sampling it is one hardware-filtered fetch, far cheaper than
 * evaluating procedural noise per step inside the volumetric ray march.
 */
export function createNoiseTexture(size = 64) {
  const octaves = [4, 8, 16, 32]; // lattice cells per tile
  const amps = [0.5, 0.25, 0.125, 0.0625];
  const channels = 2;

  // Random lattices per channel per octave.
  const lattices = [];
  for (let c = 0; c < channels; c++) {
    lattices.push(octaves.map((f) => Float32Array.from({ length: f * f * f }, Math.random)));
  }

  const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
  const data = new Uint8Array(size * size * size * channels);
  const ampSum = amps.reduce((a, b) => a + b, 0);

  let o = 0;
  for (let z = 0; z < size; z++) {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        for (let c = 0; c < channels; c++) {
          let sum = 0;
          for (let k = 0; k < octaves.length; k++) {
            const f = octaves[k];
            const lat = lattices[c][k];
            const fx = (x / size) * f;
            const fy = (y / size) * f;
            const fz = (z / size) * f;
            const x0 = Math.floor(fx);
            const y0 = Math.floor(fy);
            const z0 = Math.floor(fz);
            const tx = fade(fx - x0);
            const ty = fade(fy - y0);
            const tz = fade(fz - z0);
            const x1 = (x0 + 1) % f;
            const y1 = (y0 + 1) % f;
            const z1 = (z0 + 1) % f;
            const at = (i, j, l) => lat[(l * f + j) * f + i];
            const a = at(x0, y0, z0) + (at(x1, y0, z0) - at(x0, y0, z0)) * tx;
            const b = at(x0, y1, z0) + (at(x1, y1, z0) - at(x0, y1, z0)) * tx;
            const cc = at(x0, y0, z1) + (at(x1, y0, z1) - at(x0, y0, z1)) * tx;
            const d = at(x0, y1, z1) + (at(x1, y1, z1) - at(x0, y1, z1)) * tx;
            const e = a + (b - a) * ty;
            const g = cc + (d - cc) * ty;
            sum += amps[k] * (e + (g - e) * tz);
          }
          // fBm clusters around 0.5; stretch contrast to use the full range.
          const v = Math.min(1, Math.max(0, (sum / ampSum - 0.5) * 1.9 + 0.5));
          data[o++] = Math.round(v * 255);
        }
      }
    }
  }

  const tex = new THREE.Data3DTexture(data, size, size, size);
  tex.format = THREE.RGFormat;
  tex.type = THREE.UnsignedByteType;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = tex.wrapR = THREE.RepeatWrapping;
  tex.unpackAlignment = 1;
  tex.needsUpdate = true;
  return tex;
}
