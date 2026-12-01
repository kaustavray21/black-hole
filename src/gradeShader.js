/**
 * Colour grading on the HDR image (after bloom, before sRGB output).
 *
 * 1. Lens: subtle chromatic aberration toward the frame edges.
 * 2. Exposure + white balance.
 * 3. Tone mapping: blend of per-channel ACES (hot cores burn to white) and a
 *    hue-preserving curve (orange stays orange instead of turning beige).
 * 4. Look: contrast S-curve, saturation/vibrance, split toning
 *    (shadows / highlights tinted separately).
 * 5. Vignette and animated film grain (which also hides gradient banding).
 * Optional false-colour mode maps luminance onto an "afmhot" heat map, like
 * radio-telescope images of M87* and Sgr A*.
 */
export const GradeShader = {
  name: "GradeShader",
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uAspect: { value: 1 },
    uExposure: { value: 0 },
    uWhiteBalance: { value: [1, 1, 1] },
    uHuePreserve: { value: 0.7 },
    uContrast: { value: 1.1 },
    uSaturation: { value: 1.1 },
    uVibrance: { value: 0.2 },
    uShadowTint: { value: [0, 0, 0] },
    uHighlightTint: { value: [0, 0, 0] },
    uVignette: { value: 0.3 },
    uGrain: { value: 0.03 },
    uAberration: { value: 0.0015 },
    uFalseColor: { value: 0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = vec4(position.xy, 0.0, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime, uAspect, uExposure, uHuePreserve, uContrast, uSaturation, uVibrance;
    uniform vec3 uWhiteBalance, uShadowTint, uHighlightTint;
    uniform float uVignette, uGrain, uAberration, uFalseColor;
    varying vec2 vUv;

    const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);

    vec3 acesFit(vec3 x) {
      return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
    }
    float acesFit1(float x) {
      return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
    }

    vec3 afmhot(float t) {
      t = clamp(t, 0.0, 1.0);
      return clamp(vec3(2.0 * t, 2.0 * t - 0.5, 2.0 * t - 1.0), 0.0, 1.0);
    }

    float hash12(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    void main() {
      vec2 c = vUv - 0.5;
      c.x *= uAspect;
      float d2 = dot(c, c);

      // 1. Chromatic aberration (radial, grows with distance from centre).
      // uAberration ≈ UV offset at the frame corners; ~0 near the centre.
      vec2 off = (vUv - 0.5) * 2.0 * d2 * uAberration;
      vec3 col = vec3(
        texture2D(tDiffuse, vUv + off).r,
        texture2D(tDiffuse, vUv).g,
        texture2D(tDiffuse, vUv - off).b
      );

      // 2. Exposure + white balance (linear light).
      col *= exp2(uExposure) * uWhiteBalance;

      vec3 graded;
      if (uFalseColor > 0.5) {
        float l = dot(col, LUMA);
        graded = afmhot(pow(acesFit1(l * 1.4), 0.8));
        graded = pow(graded, vec3(2.2));
      } else {
        // 3. Tone map: per-channel vs hue-preserving.
        vec3 perChannel = acesFit(col);
        float m = max(max(col.r, col.g), col.b);
        vec3 huePreserving = m > 1e-5 ? col * (acesFit1(m) / m) : vec3(0.0);
        // Very bright cores still burn out towards white, as on film.
        float burn = smoothstep(1.5, 10.0, m) * 0.7;
        huePreserving = mix(huePreserving, vec3(acesFit1(m)), burn);
        graded = mix(perChannel, huePreserving, uHuePreserve);

        // 4. Look, in a perceptual (gamma) space.
        vec3 g = pow(max(graded, 0.0), vec3(1.0 / 2.2));
        // Contrast S-curve pivoting on mid-grey; keeps pure black black.
        g = clamp(0.45 + (g - 0.45) * uContrast, 0.0, 1.0);
        g = g * g * (3.0 - 2.0 * g) * 0.25 + g * 0.75;
        float l = dot(g, LUMA);
        // Saturation + vibrance (boosts muted colours more than saturated ones).
        float sat = max(max(g.r, g.g), g.b) - min(min(g.r, g.g), g.b);
        g = mix(vec3(l), g, uSaturation + uVibrance * (1.0 - sat));
        // Split toning: weights fade to zero at pure black and pure white.
        float sw = (1.0 - smoothstep(0.0, 0.5, l)) * smoothstep(0.0, 0.08, l);
        float hw = smoothstep(0.35, 1.0, l) * (1.0 - smoothstep(0.92, 1.0, l));
        g += uShadowTint * sw + uHighlightTint * hw;
        graded = pow(clamp(g, 0.0, 1.0), vec3(2.2));
      }

      // 5. Vignette + grain.
      graded *= 1.0 - uVignette * smoothstep(0.15, 0.9, d2 * 1.6);
      float n = hash12(gl_FragCoord.xy + fract(uTime * 13.7) * 137.0) - 0.5;
      vec3 gg = pow(graded, vec3(1.0 / 2.2)) + n * uGrain;
      graded = pow(max(gg, 0.0), vec3(2.2));

      gl_FragColor = vec4(graded, 1.0);
    }
  `,
};

/** Grading presets. Tints are added in perceptual space (small values). */
export const LOOKS = {
  cinematic: {
    label: "Cinematic",
    exposure: 0.1,
    whiteBalance: [1.04, 1.0, 0.95],
    huePreserve: 0.75,
    contrast: 1.12,
    saturation: 1.12,
    vibrance: 0.25,
    shadowTint: [-0.015, 0.012, 0.035],
    highlightTint: [0.035, 0.012, -0.03],
    vignette: 0.38,
    grain: 0.035,
    aberration: 0.0016,
    falseColor: 0,
  },
  gargantua: {
    label: "Gargantua",
    exposure: 0.25,
    whiteBalance: [1.18, 1.0, 0.72],
    huePreserve: 0.4,
    contrast: 1.25,
    saturation: 0.62,
    vibrance: 0.0,
    shadowTint: [0.012, 0.006, -0.004],
    highlightTint: [0.06, 0.03, -0.05],
    vignette: 0.45,
    grain: 0.045,
    aberration: 0.0012,
    falseColor: 0,
  },
  natural: {
    label: "Natural",
    exposure: 0.0,
    whiteBalance: [1, 1, 1],
    huePreserve: 0.35,
    contrast: 1.0,
    saturation: 1.0,
    vibrance: 0.0,
    shadowTint: [0, 0, 0],
    highlightTint: [0, 0, 0],
    vignette: 0.12,
    grain: 0.012,
    aberration: 0,
    falseColor: 0,
  },
  vivid: {
    label: "Vivid",
    exposure: 0.15,
    whiteBalance: [0.98, 0.97, 1.06],
    huePreserve: 1.0,
    contrast: 1.22,
    saturation: 1.55,
    vibrance: 0.45,
    shadowTint: [0.01, 0.0, 0.06],
    highlightTint: [0.04, -0.01, 0.02],
    vignette: 0.3,
    grain: 0.025,
    aberration: 0.002,
    falseColor: 0,
  },
  eht: {
    label: "Radio (EHT)",
    exposure: 0.0,
    whiteBalance: [1, 1, 1],
    huePreserve: 0,
    contrast: 1,
    saturation: 1,
    vibrance: 0,
    shadowTint: [0, 0, 0],
    highlightTint: [0, 0, 0],
    vignette: 0.2,
    grain: 0.015,
    aberration: 0,
    falseColor: 1,
  },
};
