import * as THREE from "three";
import { HASH, BLACKBODY } from "./glsl.js";

export const PHASES = ["INITIALIZING", "CONVERGING", "EXPLODING"];
export const PHASE_LABELS = {
  INITIALIZING: "Forming disk",
  CONVERGING: "Accretion",
  EXPLODING: "Jets & ejection",
};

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
        uJetFraction: { value: 0.3 },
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
      return {
        intensity: 1 - THREE.MathUtils.smoothstep(p, 0.7, 1.0),
        outer: 1 - 0.75 * THREE.MathUtils.smoothstep(p, 0.15, 0.95),
      };
    }
    return { intensity: 0, outer: 1 };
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

  ${HASH}
  ${BLACKBODY}

  vec3 tiltX(vec3 p, float a) {
    float c = cos(a), s = sin(a);
    return vec3(p.x, p.y * c - p.z * s, p.y * s + p.z * c);
  }

  void hide() {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    vColor = vec4(0.0);
  }

  void main() {
    // Per-cycle randomness: same particle gets a new orbit every cycle.
    vec4 h1 = hash44(aSeed * 1000.0 + uCycle * 17.13);
    vec4 h2 = hash44(aSeed.yzwx * 1000.0 + uCycle * 31.7 + 5.0);
    vec4 h3 = hash44(aSeed.wxyz * 1000.0 + uCycle * 7.31 + 11.0);

    bool mainPlane = h1.x < 0.5;
    float tilt = mainPlane ? 0.0 : uTilt2;
    float span = mainPlane ? 21.85 : 19.0;
    float r0 = uRMin + h1.y * span;
    float ang0 = h1.z * TAU;
    float spiralNoise = (h1.w - 0.5) * 2.5;
    float yOff = (h2.x - 0.5) * (mainPlane ? 1.0 : 0.5);
    float nr = h1.y * span / 21.85;
    // Angular speed: original artistic profile, scaled with mass.
    float omega = 5.0 * inversesqrt(r0) * sqrt(uRs / 1.6);

    vec3 pos;
    vec3 col;
    float alpha = 1.0;
    float sizeMul = 1.0;

    if (uPhase < 0.5) {
      // INITIALIZING: spiral in from 10x radius.
      float delay = aIndex * uInitDur * 0.9;
      if (uElapsed <= delay) { hide(); return; }
      float je = uElapsed - delay;
      float p = min(1.0, je / (uInitDur - delay));
      p *= p;
      alpha = min(1.0, je);
      float ang = ang0 + uScaledTime * omega - PI * (1.0 - p);
      float r = mix(r0 * 10.0, r0, p) + spiralNoise;
      pos = tiltX(vec3(r * cos(ang), yOff, r * sin(ang)), tilt);
    } else if (uPhase < 1.5) {
      // CONVERGING: fall into the hole, outer particles later.
      float delay = nr * 6.0;
      float p = clamp((uElapsed - delay) / (uConvDur - delay), 0.0, 1.0);
      float e = p * p;
      float ang = ang0 + uScaledTime * omega + TAU * e;
      float r = r0 * (1.0 - e);
      pos = tiltX(vec3(r * cos(ang), yOff * (1.0 - e), r * sin(ang)), tilt);
    } else {
      // EXPLODING: bipolar relativistic jets + slower equatorial wind.
      float delay = nr * 8.0;
      float p = clamp((uElapsed - delay) / (uExpDur - delay), 0.0, 1.0);
      alpha = 1.0 - p * p;
      if (h2.y < uJetFraction) {
        float side = h2.z < 0.5 ? -1.0 : 1.0;
        float theta = h2.w * 0.07 + 0.01;
        float phi = h3.x * TAU + p * 8.0; // helical twist
        float speed = 170.0 + 90.0 * h3.y;
        vec3 dir = vec3(sin(theta) * cos(phi), side * cos(theta), sin(theta) * sin(phi));
        pos = dir * speed * pow(p, 0.85);
        col = vec3(0.55, 0.72, 1.0) * uLum * 2.2; // synchrotron blue
        sizeMul = 1.2;
      } else {
        float u = h3.z * 2.0 - 1.0;
        float phi = h3.w * TAU;
        float s = sqrt(1.0 - u * u);
        vec3 dir = normalize(vec3(s * cos(phi), u * 0.35, s * sin(phi)));
        pos = dir * (60.0 + 45.0 * h2.z) * p;
        float T = mix(uTmax * 1.8, 2200.0, p);
        col = blackbody(T) * uLum * mix(1.6, 0.4, p);
      }
    }

    float r = length(pos);
    vec4 mv = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = clamp(uSize * sizeMul * uPixelRatio * (40.0 / -mv.z), 1.0, 12.0);

    if (uPhase < 1.5) {
      // Relativistic Doppler beaming + gravitational redshift on the blackbody temperature.
      vec3 n = vec3(0.0, cos(tilt), sin(tilt));
      vec3 vel = normalize(cross(pos, n) + 1e-6);
      vec3 toCam = normalize(cameraPosition - pos);
      float beta = dot(vel, toCam) * 0.45 * inversesqrt(max(r / uRMin, 1.0));
      float g = (1.0 + beta) * sqrt(max(1.0 - uRs / max(r, 1e-3), 0.05));
      float T = uTmax * pow(max(r, uRMin * 0.5) / uRMin, -0.75);
      float Tobs = T * g;
      col = blackbody(Tobs) * uLum * clamp(pow(Tobs / uTmax, 0.8), 0.06, 2.5) * clamp(g * g * g, 0.25, 3.0);
    }

    // Split into behind / in-front of the hole's depth plane for the lensing composite.
    float behind = step(mv.z, uBhViewZ);
    float keep = uLayer < 0.5 ? behind : 1.0 - behind;
    // Swallowed at the horizon.
    float fade = smoothstep(uRs * 1.0, uRs * 2.0, r);

    vColor = vec4(col, alpha * keep * fade);
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  varying vec4 vColor;
  void main() {
    if (vColor.a <= 0.001) discard;
    float d = length(gl_PointCoord - 0.5);
    float a = smoothstep(0.5, 0.05, d);
    gl_FragColor = vec4(vColor.rgb, vColor.a * a);
  }
`;
