/** Shared GLSL snippets. */

// Dave Hoskins' sin-free hash: stable across GPUs, unlike fract(sin(x)).
export const HASH = /* glsl */ `
  vec4 hash44(vec4 p4) {
    p4 = fract(p4 * vec4(0.1031, 0.1030, 0.0973, 0.1099));
    p4 += dot(p4, p4.wzxy + 33.33);
    return fract((p4.xxyz + p4.yzzw) * p4.zywx);
  }
  float hash13(vec3 p3) {
    p3 = fract(p3 * 0.1031);
    p3 += dot(p3, p3.zyx + 31.32);
    return fract((p3.x + p3.y) * p3.z);
  }
`;

// Approximate blackbody colour (Tanner Helland fit), returned in linear RGB.
// T in kelvin; output roughly normalised so white is ~1.
export const BLACKBODY = /* glsl */ `
  vec3 blackbody(float T) {
    float t = clamp(T, 1000.0, 40000.0) / 100.0;
    float r = t <= 66.0 ? 1.0 : clamp(1.29293618606 * pow(t - 60.0, -0.1332047592), 0.0, 1.0);
    float g = t <= 66.0
      ? clamp(0.39008157876 * log(t) - 0.63184144378, 0.0, 1.0)
      : clamp(1.12989086089 * pow(t - 60.0, -0.0755148492), 0.0, 1.0);
    float b = t >= 66.0 ? 1.0 : (t <= 19.0 ? 0.0 : clamp(0.54320678911 * log(t - 10.0) - 1.19625408914, 0.0, 1.0));
    return pow(vec3(r, g, b), vec3(2.2));
  }
`;

export const NOISE = /* glsl */ `
  float vnoise(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float n000 = hash13(i);
    float n100 = hash13(i + vec3(1, 0, 0));
    float n010 = hash13(i + vec3(0, 1, 0));
    float n110 = hash13(i + vec3(1, 1, 0));
    float n001 = hash13(i + vec3(0, 0, 1));
    float n101 = hash13(i + vec3(1, 0, 1));
    float n011 = hash13(i + vec3(0, 1, 1));
    float n111 = hash13(i + vec3(1, 1, 1));
    return mix(
      mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y),
      mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y),
      f.z
    );
  }
  float fbm(vec3 p) {
    float s = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      s += a * vnoise(p);
      p = p * 2.03 + vec3(1.7, 9.2, 4.1);
      a *= 0.5;
    }
    return s;
  }
`;

// Shared disk kinematics, so particles and the ray-traced gas rotate together.
// r in world units; rs = Schwarzschild radius (world units).
export const SPIRAL = /* glsl */ `
  float orbitOmega(float r, float rs) {
    return 5.0 * inversesqrt(max(r, 0.5)) * sqrt(rs / 1.6);
  }
  // Two-armed logarithmic spiral density wave (pitch ~18°) with a rigid pattern
  // speed equal to the orbital speed at ~2.2 inner radii (co-rotation radius).
  float spiralArms(float r, float ang, float t, float rs, float rmin) {
    float patternSpeed = orbitOmega(rmin * 2.2, rs);
    float phase = 2.0 * (ang - patternSpeed * t) + 6.0 * log(max(r, 1e-3) / rmin);
    return pow(0.5 + 0.5 * cos(phase), 2.5);
  }
`;
