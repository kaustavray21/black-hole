import * as THREE from "three";
import { HASH, BLACKBODY, SPIRAL } from "./glsl.js";

export const PHASES = ["INITIALIZING", "CONVERGING", "EXPLODING"];
export const PHASE_LABELS = {
  INITIALIZING: "Forming disk",
  CONVERGING: "Accretion",
  EXPLODING: "Jets & ejection",
};

// Nebula expansion: R(t) = NEB_RMAX (1 - e^(-t/2.6)) + NEB_DRIFT t (world units).
const NEB_RMAX = 30;
const NEB_DRIFT = 1.6;
const DURATIONS = { INITIALIZING: 25, CONVERGING: 30, EXPLODING: 12 };
const BASE_COUNT = 30000;

/**
 * GPU particle system. Every particle's position is a pure function of
 * (phase, time in phase, per-particle seed, cycle number), so the vertex
 * shader computes it and the CPU only advances a tiny state machine.
 * That lets the disk run with hundreds of thousands of particles.
 *
 * Cycle: INITIALIZING (spiral in, disk forms) → CONVERGING (accreted into
 * the hole) → EXPLODING (bipolar jets + equatorial wind) → repeat.
 */
export class ParticleSystem {
  constructor(scene, { count = 100000, rs = 1.6, tilt2 = Math.PI / 3 } = {}) {
    this.scene = scene;
    this.state = "INITIALIZING";
    this.lastStateChangeTime = 0;
    this.cycleStartTime = 0;
    this.cycle = 0;
    this._elapsed = 0;
    this.ACCELERATION_FACTOR = 0.02;

    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uPhase: { value: 0 },
        uElapsed: { value: 0 },
        uScaledTime: { value: 0 },
        uCycle: { value: 0 },
        uSize: { value: 1.7 },
        uPixelRatio: { value: 1 },
        uBhViewZ: { value: 0 },
        uLayer: { value: 0 },
        uRs: { value: rs },
        uRMin: { value: 5 },
        uTilt2: { value: tilt2 },
        uTmax: { value: 9000 },
        uLum: { value: 0.5 },
        uJetFraction: { value: 0.12 },
        uInitDur: { value: DURATIONS.INITIALIZING },
        uConvDur: { value: DURATIONS.CONVERGING },
        uExpDur: { value: DURATIONS.EXPLODING },
      },
      vertexShader: VERTEX_SHADER,
      fragmentShader: FRAGMENT_SHADER,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: false,
      transparent: true,
    });

    this.setMass(rs);
    this.setCount(count);
  }

  get phaseLabel() {
    if (this.state === "INITIALIZING" && this.cycle > 0) return "Nebula remnant · disk reforming";
    return PHASE_LABELS[this.state];
  }

  /** 0..1 progress through the current phase. */
  get phaseProgress() {
    return THREE.MathUtils.clamp(this._elapsed / DURATIONS[this.state], 0, 1);
  }

  /**
   * How much smooth gas the ray-traced disk should show right now, and how far
   * out it extends (fraction of full size). Follows the particle cycle.
   */
  get gasDisk() {
    const p = this.phaseProgress;
    if (this.state === "INITIALIZING") {
      return { intensity: THREE.MathUtils.smoothstep(p, 0.25, 1.0), outer: 1 };
    }
    if (this.state === "CONVERGING") {
      // Track the outermost infalling particles exactly (same formula as the
      // vertex shader), so the gas never lags behind or runs ahead of them.
      const rmin = this.material.uniforms.uRMin.value;
      const full = rmin + 21.85;
      const el = this._elapsed;
      let outer = 0;
      for (let i = 0; i <= 24; i++) {
        const nr = i / 24;
        const delay = nr * 6;
        const pp = THREE.MathUtils.clamp((el - delay) / (DURATIONS.CONVERGING - delay), 0, 1);
        outer = Math.max(outer, ((rmin + nr * 21.85) * (1 - pp * pp)) / full);
      }
      return {
        intensity: 1 - THREE.MathUtils.smoothstep(p, 0.88, 1.0),
        outer: Math.max(outer * 1.08, 0.2),
      };
    }
    return { intensity: 0, outer: 1 };
  }

  /** Parameters for the ray-marched nebula remnant (null when there is none). */
  get nebula() {
    let te;
    let seed;
    if (this.state === "EXPLODING") {
      te = this._elapsed;
      seed = this.cycle;
    } else if (this.state === "INITIALIZING" && this.cycle > 0) {
      te = DURATIONS.EXPLODING + this._elapsed;
      seed = this.cycle - 1;
    } else {
      return null;
    }
    // Blast wave decelerates, then the shell keeps coasting outward and thins
    // out (dilution ~ 1/R^2) until it dissolves into the dark.
    const radius = Math.max(0.5, NEB_RMAX * (1 - Math.exp(-te / 2.6)) + NEB_DRIFT * te);
    const dilution = Math.min(1, (NEB_RMAX / radius) ** 2.2);
    return {
      time: te,
      seed: (seed % 97) + 1,
      radius,
      heat: Math.exp(-te / 1.1),
      spread: THREE.MathUtils.smoothstep(te, 6, 30),
      intensity:
        THREE.MathUtils.smoothstep(te, 0, 0.4) *
        (1 - THREE.MathUtils.smoothstep(te, 12, 34)) *
        dilution,
    };
  }

  setCount(count) {
    this.count = count;
    if (this.points) {
      this.scene.remove(this.points);
      this.points.geometry.dispose();
    }
    const seeds = new Float32Array(count * 4);
    const index = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      seeds[i * 4] = Math.random();
      seeds[i * 4 + 1] = Math.random();
      seeds[i * 4 + 2] = Math.random();
      seeds[i * 4 + 3] = Math.random();
      index[i] = i / count;
    }
    const geometry = new THREE.BufferGeometry();
    // Positions are computed in the shader; this attribute only sets the draw count.
    geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    geometry.setAttribute("aSeed", new THREE.BufferAttribute(seeds, 4));
    geometry.setAttribute("aIndex", new THREE.BufferAttribute(index, 1));

    // Additive brightness grows with count, so scale luminance and size down.
    const density = BASE_COUNT / count;
    this.material.uniforms.uLum.value = 0.5 * density;
    this.material.uniforms.uSize.value = 1.7 * Math.pow(density, 0.2);

    this.points = new THREE.Points(geometry, this.material);
    this.points.frustumCulled = false;
    this.scene.add(this.points);
  }

  /** rs = Schwarzschild radius in world units. The disk's inner edge tracks the ISCO (3 Rs). */
  setMass(rs) {
    this.material.uniforms.uRs.value = rs;
    this.material.uniforms.uRMin.value = Math.max(5, 3.05 * rs);
  }

  setTilt(radians) {
    this.material.uniforms.uTilt2.value = radians;
  }

  setTemperature(kelvin) {
    this.material.uniforms.uTmax.value = kelvin;
  }

  _setState(state, time) {
    this.state = state;
    this.lastStateChangeTime = time;
  }

  update(time) {
    let elapsed = time - this.lastStateChangeTime;
    if (elapsed > DURATIONS[this.state]) {
      const next = PHASES[(PHASES.indexOf(this.state) + 1) % PHASES.length];
      this._setState(next, time);
      if (next === "INITIALIZING") {
        this.cycleStartTime = time;
        this.cycle += 1;
      }
      elapsed = 0;
    }
    this._elapsed = elapsed;

    const cycleTime = time - this.cycleStartTime;
    const u = this.material.uniforms;
    u.uPhase.value = PHASES.indexOf(this.state);
    u.uElapsed.value = elapsed;
    u.uScaledTime.value = cycleTime * (1 + cycleTime * this.ACCELERATION_FACTOR);
    u.uCycle.value = this.cycle % 1000;
  }

  dispose() {
    this.scene.remove(this.points);
    this.points.geometry.dispose();
    this.material.dispose();
  }
}

const VERTEX_SHADER = /* glsl */ `
  #define TAU 6.28318530718
  #define PI 3.14159265359
  attribute vec4 aSeed;
  attribute float aIndex;

  uniform float uPhase, uElapsed, uScaledTime, uCycle;
  uniform float uSize, uPixelRatio, uBhViewZ, uLayer;
  uniform float uRs, uRMin, uTilt2, uTmax, uLum, uJetFraction;
  uniform float uInitDur, uConvDur, uExpDur;
  varying vec4 vColor;
  varying float vSoft;
  float gSoft = 0.0; // set by ejecta(): 1 = soft gaseous sprite

  ${HASH}
  ${BLACKBODY}
  ${SPIRAL}

  // Per-cycle randomness: the same particle gets a fresh orbit / ejecta path every cycle.
  vec4 H1(float c) { return hash44(aSeed * 1000.0 + c * 17.13); }
  vec4 H2(float c) { return hash44(aSeed.yzwx * 1000.0 + c * 31.7 + 5.0); }
  vec4 H3(float c) { return hash44(aSeed.wxyz * 1000.0 + c * 7.31 + 11.0); }

  vec3 tiltX(vec3 p, float a) {
    float c = cos(a), s = sin(a);
    return vec3(p.x, p.y * c - p.z * s, p.y * s + p.z * c);
  }

  vec3 sphereDir(vec2 h) {
    float u = h.x * 2.0 - 1.0;
    float phi = h.y * TAU;
    float s = sqrt(1.0 - u * u);
    return vec3(s * cos(phi), u, s * sin(phi));
  }

  void hide() {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    vColor = vec4(0.0);
  }

  /**
   * Ejecta from the explosion of cycle c, te seconds after it started.
   * Jets: narrow, helical, fast, fade within the ejection phase.
   * Nebula: clumpy, flattened shell that decelerates (drag) and lingers,
   * cooling from a white-hot flash into emission-line colours.
   */
  vec3 ejecta(float c, float te, out vec3 col, out float alpha, out float sizeMul) {
    vec4 h1 = H1(c), h2 = H2(c), h3 = H3(c);
    float span = h1.x < 0.5 ? 21.85 : 19.0;
    float nr = h1.y * span / 21.85;
    float t = max(te - nr * 2.0, 0.0);
    float launched = step(1e-4, t);

    if (h2.y < uJetFraction) {
      float p = clamp(t / uExpDur, 0.0, 1.0);
      float side = h2.z < 0.5 ? -1.0 : 1.0;
      float theta = h2.w * 0.06 + 0.008;
      float phi = h3.x * TAU + p * 8.0; // helical twist
      float speed = 170.0 + 90.0 * h3.y;
      vec3 dir = vec3(sin(theta) * cos(phi), side * cos(theta), sin(theta) * sin(phi));
      // Synchrotron: white-blue at the base, deeper blue-violet downstream.
      col = mix(vec3(0.85, 0.92, 1.0), vec3(0.35, 0.45, 1.0), p) * uLum * 2.4;
      alpha = launched * (1.0 - p * p);
      sizeMul = 1.2;
      return dir * speed * pow(p, 0.85);
    }

    // Everything else bursts out in every direction: 55% in ~40 clumps that
    // become filaments, the rest a diffuse spray. No preferred plane.
    float knot = floor(h3.x * 40.0);
    vec4 hk = hash44(vec4(knot * 1.37 + 0.5, c * 3.1 + 7.0, 3.7, 9.1));
    bool inKnot = h2.z < 0.55;
    vec3 rdir = sphereDir(h3.zw);
    vec3 dir = inKnot ? normalize(sphereDir(hk.xy) + rdir * (0.2 + 0.35 * h2.w)) : rdir;

    // Speed spread: fast particles outrun the shell and fade into the dark.
    float f = inKnot ? mix(0.55, 1.05, h2.w) : mix(0.2, 1.35, h2.w * h2.w + 0.2 * h2.w);
    f *= mix(0.85, 1.15, fract(h3.y * 7.31));
    float R = f * (${NEB_RMAX.toFixed(1)} * (1.0 - exp(-t / 2.6)) + ${NEB_DRIFT.toFixed(2)} * t);

    // Low-frequency turbulence so the burst breaks into filaments, slowly evolving.
    vec3 q = dir * 2.4 + hk.w * 6.0;
    float tt = t * 0.06;
    vec3 turb = vec3(
      sin(q.y * 3.1 + q.z * 1.7 + tt),
      sin(q.z * 2.7 + q.x * 2.3 + 1.3 - tt),
      sin(q.x * 3.3 + q.y * 1.9 + 2.1 + tt)
    );
    vec3 pos = dir * R + turb * R * 0.12;
    // The remnant slowly rotates with the angular momentum it carried out.
    float spin = 0.25 * (1.0 - exp(-t / 6.0));
    pos.xz = mat2(cos(spin), sin(spin), -sin(spin), cos(spin)) * pos.xz;

    // Emission-line palette: [O III] teal inside, H-alpha red outside, [S II]/[N II] orange knots.
    vec3 oiii = vec3(0.08, 0.85, 0.78);
    vec3 halpha = vec3(1.0, 0.1, 0.22);
    vec3 sii = vec3(1.0, 0.42, 0.12);
    vec3 argon = vec3(0.7, 0.3, 1.0);
    vec3 em = mix(oiii, halpha, smoothstep(0.6, 1.05, f));
    vec3 knotHue = hk.w < 0.3 ? oiii : (hk.w < 0.58 ? sii : (hk.w < 0.82 ? halpha : argon));
    if (inKnot) em = mix(em, knotHue, 0.65);
    float heat = exp(-t / 1.1);
    col = mix(em * 1.7, blackbody(uTmax * 1.8) * 2.2, heat) * uLum;

    // Points grow softer as the gas thins; brightness spreads accordingly.
    // The gas itself is ray-marched as a volume; particles are only faint
    // embers/dust inside it (bright during the initial flash).
    // Bright debris while the blast is fresh, thinning to faint embers as it
    // spreads; the fastest (outermost) ones dim first, dissolving into the dark.
    float thin = 1.0 - smoothstep(0.6, 1.4, f) * smoothstep(2.0, 12.0, t);
    sizeMul = 1.0 + 0.6 * heat;
    alpha = launched * (1.0 - smoothstep(10.0, 32.0, t)) * (0.12 + 0.5 * exp(-t / 5.0) + 1.3 * heat) * thin;
    gSoft = 0.5;
    return pos;
  }

  void main() {
    vec4 h1 = H1(uCycle);
    vec4 h2 = H2(uCycle);

    bool mainPlane = h1.x < 0.5;
    float tilt = mainPlane ? 0.0 : uTilt2;
    float span = mainPlane ? 21.85 : 19.0;
    // Uniform radii plus a sparse tail, so the disk thins out instead of ending at a hard rim.
    float r0 = uRMin + h1.y * span + pow(h1.w, 6.0) * 7.0;
    float ang0 = h1.z * TAU;
    float spiralNoise = (h1.w - 0.5) * 2.5;
    float yOff = (h2.x - 0.5) * (mainPlane ? 1.0 : 0.5);
    float nr = h1.y * span / 21.85;
    float omega = orbitOmega(r0, uRs);
    float edgeFade = 1.0 - 0.8 * smoothstep(0.6, 1.0, h1.y) - 0.15 * step(0.85, pow(h1.w, 6.0) * 7.0);

    vec3 pos;
    vec3 col = vec3(0.0);
    float alpha = 1.0;
    float sizeMul = 1.0;
    bool orbiting = true;
    float diskWeight = 1.0; // 1 = pure disk colour, 0 = pure nebula colour
    float orbitAng = 0.0;

    if (uPhase < 0.5) {
      // INITIALIZING: the previous cycle's nebula lingers, then each particle
      // falls back from wherever its gas drifted and spirals into the new disk.
      float delay = aIndex * uInitDur * 0.9;
      bool hasRemnant = uCycle > 0.5;
      vec3 nebCol;
      float nebAlpha, nebSize;
      vec3 nebPos = vec3(0.0);
      if (hasRemnant) {
        nebPos = ejecta(uCycle - 1.0, uExpDur + min(uElapsed, delay), nebCol, nebAlpha, nebSize);
      }
      if (uElapsed <= delay) {
        if (!hasRemnant) { hide(); return; }
        pos = nebPos;
        col = nebCol;
        alpha = nebAlpha;
        sizeMul = nebSize;
        orbiting = false;
      } else {
        float je = uElapsed - delay;
        float plin = min(1.0, je / (uInitDur - delay));
        float p = plin * plin;
        orbitAng = ang0 + uScaledTime * omega - PI * (1.0 - p);
        float r = mix(r0 * 10.0, r0, p) + spiralNoise;
        vec3 spiralPos = tiltX(vec3(r * cos(orbitAng), yOff, r * sin(orbitAng)), tilt);
        if (hasRemnant) {
          diskWeight = smoothstep(0.0, 0.65, plin);
          pos = mix(nebPos, spiralPos, diskWeight);
          col = nebCol;
          alpha = mix(nebAlpha, 1.0, diskWeight);
          sizeMul = mix(nebSize, 1.0, diskWeight);
          gSoft *= 1.0 - diskWeight;
        } else {
          pos = spiralPos;
          alpha = min(1.0, je);
        }
      }
    } else if (uPhase < 1.5) {
      // CONVERGING: accreted into the hole, outer particles later.
      float delay = nr * 6.0;
      float p = clamp((uElapsed - delay) / (uConvDur - delay), 0.0, 1.0);
      float e = p * p;
      orbitAng = ang0 + uScaledTime * omega + TAU * e;
      float r = r0 * (1.0 - e);
      pos = tiltX(vec3(r * cos(orbitAng), yOff * (1.0 - e), r * sin(orbitAng)), tilt);
      // As the disk is torn inward the particles smear into softer, gas-like streaks.
      float smear = smoothstep(0.05, 0.6, e);
      gSoft = 0.85 * smear;
      sizeMul = 1.0 + 0.5 * smear;
      alpha = 1.0 - 0.35 * smear;
    } else {
      pos = ejecta(uCycle, uElapsed, col, alpha, sizeMul);
      orbiting = false;
    }

    float r = length(pos);
    vec4 mv = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = clamp(uSize * sizeMul * uPixelRatio * (40.0 / -mv.z), 1.0, 56.0);

    if (orbiting) {
      // Relativistic Doppler beaming + gravitational redshift on the blackbody temperature.
      vec3 n = vec3(0.0, cos(tilt), sin(tilt));
      vec3 vel = normalize(cross(pos, n) + 1e-6);
      vec3 toCam = normalize(cameraPosition - pos);
      float beta = dot(vel, toCam) * 0.45 * inversesqrt(max(r / uRMin, 1.0));
      float g = (1.0 + beta) * sqrt(max(1.0 - uRs / max(r, 1e-3), 0.05));
      float T = uTmax * pow(max(r, uRMin * 0.5) / uRMin, -0.75);
      float Tobs = T * g;
      vec3 diskCol = blackbody(Tobs) * uLum * clamp(pow(Tobs / uTmax, 0.8), 0.06, 2.5)
        * clamp(g * g, 0.45, 2.2);
      // Two-armed spiral density wave rotating rigidly at its own pattern speed:
      // gas brightens as it passes through an arm, so the rotation reads clearly.
      float arm = spiralArms(r, orbitAng, uScaledTime, uRs, uRMin);
      diskCol *= mix(0.55, 1.6, arm);
      col = mix(col, diskCol, diskWeight);
      alpha *= mix(1.0, edgeFade, diskWeight);
    }

    // Split into behind / in-front of the hole's depth plane for the lensing composite.
    float behind = step(mv.z, uBhViewZ);
    float keep = uLayer < 0.5 ? behind : 1.0 - behind;
    // Swallowed at the horizon.
    float fade = smoothstep(uRs * 1.0, uRs * 2.0, r);

    vColor = vec4(col, alpha * keep * fade);
    vSoft = gSoft;
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  varying vec4 vColor;
  varying float vSoft;
  void main() {
    if (vColor.a <= 0.001) discard;
    float d = length(gl_PointCoord - 0.5) * 2.0;
    float hard = smoothstep(1.0, 0.1, d);
    float soft = exp(-d * d * 4.0) * (1.0 - smoothstep(0.8, 1.0, d));
    float a = mix(hard, soft, vSoft);
    gl_FragColor = vec4(vColor.rgb, vColor.a * a);
  }
`;
