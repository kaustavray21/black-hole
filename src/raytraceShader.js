import { HASH, BLACKBODY, NOISE, SPIRAL } from "./glsl.js";

/**
 * Full-screen Schwarzschild ray tracer + composite.
 *
 * Each pixel's ray is integrated backwards from the camera through curved
 * spacetime (units of Schwarzschild radius Rs). Using the conserved angular
 * momentum h = |x × v|, the photon path obeys
 *     d²x/dλ² = -1.5 · h² · x / |x|⁵
 * which reproduces the shadow (radius ≈ 2.6 Rs), photon ring and higher-order
 * images of the disk.
 *
 * Along the ray we:
 *  - hit-test the thin gas disk in the y = 0 plane (every crossing → primary and
 *    secondary images), shaded with a blackbody temperature profile, Doppler
 *    beaming and gravitational redshift;
 *  - find where the bent ray crosses a plane behind the hole and look up the
 *    "back" particle layer there (that's how the particles get lensed);
 *  - sample the star cubemap with the escape direction.
 * Particles in front of the hole are added on top unlensed.
 */
export const RaytraceShader = {
  name: "RaytraceShader",
  uniforms: {
    tBack: { value: null },
    tFront: { value: null },
    uStars: { value: null },
    uCamPos: { value: null },
    uCamWorld: { value: null },
    uInvProj: { value: null },
    uViewProj: { value: null },
    uCamForward: { value: null },
    uPlaneDepth: { value: 0 },
    uRs: { value: 1.6 },
    uBound: { value: 40 },
    uMaxSteps: { value: 220 },
    uStepScale: { value: 0.06 },
    uLensing: { value: 1 },
    uTime: { value: 0 },
    uScaledTime: { value: 0 },
    uRMin: { value: 5 },
    uDiskIntensity: { value: 1 },
    uDiskInner: { value: 3 },
    uDiskOuter: { value: 15 },
    uTmax: { value: 9000 },
    uRingIntensity: { value: 0.5 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = vec4(position.xy, 0.0, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tBack;
    uniform sampler2D tFront;
    uniform samplerCube uStars;
    uniform vec3 uCamPos;
    uniform mat4 uCamWorld;
    uniform mat4 uInvProj;
    uniform mat4 uViewProj;
    uniform vec3 uCamForward;
    uniform float uPlaneDepth;
    uniform float uRs;
    uniform float uBound;
    uniform int uMaxSteps;
    uniform float uStepScale;
    uniform float uLensing;
    uniform float uTime;
    uniform float uScaledTime;
    uniform float uRMin;
    uniform float uDiskIntensity;
    uniform float uDiskInner;
    uniform float uDiskOuter;
    uniform float uTmax;
    uniform float uRingIntensity;
    varying vec2 vUv;

    ${HASH}
    ${BLACKBODY}
    ${NOISE}
    ${SPIRAL}

    #define PI 3.14159265359
    #define TAU 6.28318530718

    // Gas texture in the co-rotating frame: long streaks along the orbit
    // (smooth in angle, fine in radius) mixed with some clumps.
    float diskTexture(float a, float r, float s) {
      vec2 c = vec2(cos(a), sin(a));
      float streak = fbm(vec3(c * 1.6, r * 2.2 + s));
      float clump = fbm(vec3(c * r * 0.9, r * 0.4 + s + 5.0));
      return mix(streak, clump, 0.35);
    }

    // Emission + opacity of the gas disk at hit point p (Rs units); v = ray direction.
    vec4 shadeDisk(vec3 p, vec3 v) {
      float r = length(p.xz);
      float rw = r * uRs;
      float phi = atan(p.z, p.x);
      // Same angular speed as the particles, so gas and particles move as one disk.
      float om = orbitOmega(rw, uRs);

      // Differential rotation shears any texture. Two copies, each reset every
      // P seconds while invisible, are cross-faded with constant variance so the
      // contrast doesn't pulse.
      float P = 7.0;
      float t1 = mod(uScaledTime, P);
      float t2 = mod(uScaledTime + P * 0.5, P);
      float w = abs(2.0 * t1 / P - 1.0);
      float n1 = diskTexture(phi - om * t1, r, 0.0);
      float n2 = diskTexture(phi - om * t2, r, 17.0);
      float n = 0.5 + ((1.0 - w) * (n1 - 0.5) + w * (n2 - 0.5)) * inversesqrt((1.0 - w) * (1.0 - w) + w * w);

      float edgeIn = smoothstep(uDiskInner, uDiskInner * 1.2, r);
      float edgeOut = 1.0 - smoothstep(uDiskOuter * 0.55, uDiskOuter, r);
      float dens = clamp(0.1 + 1.4 * (n - 0.3), 0.0, 1.6);
      dens *= mix(0.6, 1.45, spiralArms(rw, phi, uScaledTime, uRs, uRMin));

      // A few hot spots orbiting near the ISCO, sheared into short arcs.
      float hot = 0.0;
      for (int k = 0; k < 3; k++) {
        float fk = float(k);
        float rk = uDiskInner * (1.25 + 0.5 * fk);
        float ak = fk * 2.1 + orbitOmega(rk * uRs, uRs) * uScaledTime;
        float da = mod(phi - ak + PI, TAU) - PI;
        float dr = r - rk;
        hot += exp(-dr * dr / 0.05 - (da * rk) * (da * rk) / 0.9) * (1.0 - 0.25 * fk);
      }
      dens = (dens + hot * 1.2) * edgeIn * edgeOut;

      // Shakura–Sunyaev temperature profile with zero-torque inner boundary.
      float x = r / uDiskInner;
      float T = uTmax * 1.5 * pow(x, -0.75) * pow(max(1.0 - inversesqrt(x), 0.0), 0.25);
      T *= 1.0 + 0.4 * hot;

      // Keplerian orbit in Schwarzschild: v = sqrt(M / (r - 2M)), M = 0.5.
      vec3 orbit = normalize(vec3(-p.z, 0.0, p.x));
      float beta = min(sqrt(0.5 / max(r - 1.0, 0.1)), 0.8);
      float gamma = inversesqrt(1.0 - beta * beta);
      float cosT = dot(orbit, -normalize(v));
      float delta = 1.0 / (gamma * (1.0 - beta * cosT));
      float g = delta * sqrt(max(1.0 - 1.5 / r, 0.01));

      float Tobs = T * g;
      vec3 col = blackbody(Tobs) * pow(g, 3.0) * clamp(T / uTmax, 0.0, 2.5) * 0.85;
      float alpha = clamp(dens * 0.85, 0.0, 0.92) * uDiskIntensity;
      return vec4(col * dens * uDiskIntensity, alpha);
    }

    vec3 sampleParticlesAt(vec3 worldPos) {
      vec4 clip = uViewProj * vec4(worldPos, 1.0);
      if (clip.w <= 0.0) return vec3(0.0);
      vec2 uv = clip.xy / clip.w * 0.5 + 0.5;
      if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) return vec3(0.0);
      return texture2D(tBack, uv).rgb;
    }

    void main() {
      vec2 ndc = vUv * 2.0 - 1.0;
      vec4 vp = uInvProj * vec4(ndc, 1.0, 1.0);
      vec3 rd = normalize((uCamWorld * vec4(vp.xyz / vp.w, 0.0)).xyz);

      vec3 pos = uCamPos / uRs;
      vec3 vel = rd;
      vec3 col = vec3(0.0);
      vec3 back = vec3(0.0);
      float trans = 1.0;
      bool captured = false;
      bool sampled = false;
      float rmin = 1e9;

      // Far from the hole bending is negligible: jump straight to the bounding sphere.
      float b = dot(pos, vel);
      float c = dot(pos, pos) - uBound * uBound;
      bool enters = true;
      if (c > 0.0) {
        float disc = b * b - c;
        float tEnter = -b - sqrt(max(disc, 0.0));
        if (disc < 0.0 || tEnter < 0.0) {
          enters = false;
          rmin = sqrt(max(dot(pos, pos) - b * b, 0.0));
        } else {
          pos += vel * tEnter;
        }
      }

      if (enters) {
        float h2 = dot(cross(pos, vel), cross(pos, vel));
        for (int i = 0; i < 600; i++) {
          if (i >= uMaxSteps) break;
          float r = length(pos);
          rmin = min(rmin, r);
          if (r < 1.0) { captured = true; break; }
          if (r > uBound && dot(pos, vel) > 0.0) break;
          if (trans < 0.01) break;

          float dt = clamp(uStepScale * r * r * 0.5, 0.01, 1.5);
          dt = min(dt, uStepScale * r * 1.5);
          vec3 acc = -1.5 * h2 * pos / pow(r, 5.0) * uLensing;
          vec3 nvel = vel + acc * dt;
          vec3 npos = pos + nvel * dt;

          // Disk plane crossing.
          if (pos.y * npos.y < 0.0 && uDiskIntensity > 0.001) {
            vec3 hit = mix(pos, npos, pos.y / (pos.y - npos.y));
            float rh = length(hit.xz);
            if (rh > uDiskInner && rh < uDiskOuter) {
              vec4 d = shadeDisk(hit, nvel);
              col += trans * d.rgb;
              trans *= 1.0 - d.a;
            }
          }

          // Crossing of the particle plane (behind the hole, world space).
          if (!sampled) {
            float d0 = dot(pos * uRs - uCamPos, uCamForward);
            float d1 = dot(npos * uRs - uCamPos, uCamForward);
            if (d0 < uPlaneDepth && d1 >= uPlaneDepth) {
              vec3 hitW = mix(pos, npos, (uPlaneDepth - d0) / (d1 - d0)) * uRs;
              back = sampleParticlesAt(hitW) * trans;
              sampled = true;
            }
          }

          pos = npos;
          vel = nvel;
        }
        if (!captured && length(pos) <= uBound && dot(pos, vel) <= 0.0) captured = true; // ran out of steps orbiting
      }

      if (!captured) {
        vec3 dir = normalize(vel);
        if (!sampled) {
          // Continue in a straight line to the particle plane.
          vec3 pw = pos * uRs;
          float d0 = dot(pw - uCamPos, uCamForward);
          float fv = dot(dir, uCamForward);
          if (fv > 1e-4 && d0 < uPlaneDepth) {
            back = sampleParticlesAt(pw + dir * (uPlaneDepth - d0) / fv) * trans;
          }
        }
        col += trans * textureCube(uStars, vec3(-dir.x, dir.y, dir.z)).rgb;
        // Photon ring: light that skimmed the photon sphere (r = 1.5 Rs).
        float dr = rmin - 1.5;
        float ring = exp(-pow(dr / 0.035, 2.0)) + 0.25 * exp(-max(dr, 0.0) * 4.0);
        col += vec3(1.0, 0.78, 0.5) * ring * uRingIntensity * uLensing;
        // Without lensing there is no photon ring; draw a faint rim so the horizon stays findable.
        float rim = exp(-max(rmin - 1.0, 0.0) * 18.0) * 0.35;
        col += vec3(0.55, 0.7, 1.0) * rim * (1.0 - uLensing);
      }
      col += back;

      col += texture2D(tFront, vUv).rgb;
      gl_FragColor = vec4(col, 1.0);
    }
  `,
};
