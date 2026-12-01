/**
 * Screen-space gravitational lensing + composite.
 *
 * tBack  : stars and the parts of the disk that sit behind the black hole
 *          (relative to the camera). These get lensed and shadowed.
 * tFront : disk particles between the camera and the black hole. Added on top
 *          unlensed so the near side of the disk can cross the shadow.
 *
 * Lensing uses the point-mass lens equation  beta = theta - thetaE^2 / theta,
 * so each screen pixel samples the source plane closer to the centre. Pixels
 * near the shadow edge sample the region directly behind the hole, which wraps
 * the far side of the disk over and under the shadow.
 */
export const LensingShader = {
  name: "LensingShader",
  uniforms: {
    tBack: { value: null },
    tFront: { value: null },
    uCenter: { value: [0.5, 0.5] },
    uAspect: { value: 1.0 },
    uShadowRadius: { value: 0.1 }, // in screen-height UV units
    uLensStrength: { value: 1.0 },
    uRingColor: { value: [1.0, 0.75, 0.45] },
    uRingIntensity: { value: 1.4 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tBack;
    uniform sampler2D tFront;
    uniform vec2 uCenter;
    uniform float uAspect;
    uniform float uShadowRadius;
    uniform float uLensStrength;
    uniform vec3 uRingColor;
    uniform float uRingIntensity;
    varying vec2 vUv;

    void main() {
      vec2 d = vUv - uCenter;
      d.x *= uAspect;
      float r = max(length(d), 1e-5);
      vec2 dir = d / r;

      // Einstein radius slightly inside the shadow so the far disk wraps visibly.
      float thetaE = uShadowRadius * 0.92 * uLensStrength;
      vec2 src = d - dir * (thetaE * thetaE / r);
      src.x /= uAspect;
      vec2 srcUv = uCenter + src;

      vec3 back = texture2D(tBack, srcUv).rgb;

      // Out-of-bounds samples (strong deflection near edges) fade to black.
      vec2 inBounds = step(vec2(0.0), srcUv) * step(srcUv, vec2(1.0));
      back *= inBounds.x * inBounds.y;

      // Event-horizon shadow with soft edge.
      float edge = uShadowRadius * 0.04;
      float shadow = smoothstep(uShadowRadius - edge, uShadowRadius + edge, r);
      back *= shadow;

      // Photon ring: thin bright ring hugging the shadow plus a faint halo.
      float ringW = uShadowRadius * 0.035;
      float ring = exp(-pow((r - uShadowRadius * 1.02) / ringW, 2.0));
      float halo = exp(-pow((r - uShadowRadius) / (uShadowRadius * 0.35), 2.0)) * 0.12;
      vec3 ringCol = uRingColor * (ring + halo) * uRingIntensity * step(uShadowRadius, r + edge);

      vec3 front = texture2D(tFront, vUv).rgb;

      gl_FragColor = vec4(back + ringCol + front, 1.0);
    }
  `,
};
