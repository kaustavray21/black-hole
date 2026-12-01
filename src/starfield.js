import * as THREE from "three";

/**
 * Builds a static star cubemap once: random field + a Milky Way-like band.
 * The ray tracer samples it with each ray's escape direction, so the stars
 * are lensed exactly like the disk.
 */
export function createStarCubemap(renderer, { count = 14000, size = 1024 } = {}) {
  const radius = 500;
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const sizes = new Float32Array(count);
  const palette = [0x9bb0ff, 0xcad7ff, 0xffffff, 0xfff4e8, 0xffd2a1].map((c) => new THREE.Color(c));

  // Galactic band: great circle perpendicular to this normal.
  const bandNormal = new THREE.Vector3(0.35, 1, 0.25).normalize();
  const bandA = new THREE.Vector3(1, 0, 0).cross(bandNormal).normalize();
  const bandB = bandNormal.clone().cross(bandA);
  const v = new THREE.Vector3();
  const gauss = () => {
    const u = 1 - Math.random();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * Math.random());
  };

  for (let i = 0; i < count; i++) {
    const inBand = Math.random() < 0.45;
    if (inBand) {
      const a = Math.random() * Math.PI * 2;
      v.copy(bandA)
        .multiplyScalar(Math.cos(a))
        .addScaledVector(bandB, Math.sin(a))
        .addScaledVector(bandNormal, gauss() * 0.12)
        .normalize();
    } else {
      const u = Math.random() * 2 - 1;
      const phi = Math.random() * Math.PI * 2;
      const s = Math.sqrt(1 - u * u);
      v.set(s * Math.cos(phi), u, s * Math.sin(phi));
    }
    positions[i * 3] = v.x * radius;
    positions[i * 3 + 1] = v.y * radius;
    positions[i * 3 + 2] = v.z * radius;

    const c = palette[(Math.random() * palette.length) | 0];
    const brightness = (inBand ? 0.18 : 0.25) + Math.pow(Math.random(), 7) * 1.8;
    colors[i * 3] = c.r * brightness;
    colors[i * 3 + 1] = c.g * brightness;
    colors[i * 3 + 2] = c.b * brightness;
    sizes[i] = 1.2 + Math.pow(Math.random(), 4) * 2.5;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("aColor", new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute("aSize", new THREE.BufferAttribute(sizes, 1));

  const material = new THREE.ShaderMaterial({
    vertexShader: /* glsl */ `
      attribute vec3 aColor;
      attribute float aSize;
      varying vec3 vColor;
      void main() {
        vColor = aColor;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = aSize;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      void main() {
        float d = length(gl_PointCoord - 0.5);
        gl_FragColor = vec4(vColor * smoothstep(0.5, 0.0, d), 1.0);
      }
    `,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    transparent: true,
  });

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x000000);
  const stars = new THREE.Points(geometry, material);
  stars.frustumCulled = false;
  scene.add(stars);

  // Faint diffuse glow along the band.
  const glowGeo = new THREE.SphereGeometry(radius * 0.98, 64, 32);
  const glowMat = new THREE.ShaderMaterial({
    uniforms: { uNormal: { value: bandNormal } },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uNormal;
      varying vec3 vDir;
      void main() {
        float d = abs(dot(normalize(vDir), uNormal));
        float g = exp(-d * d / 0.012) * 0.01;
        gl_FragColor = vec4(vec3(0.85, 0.8, 1.0) * g, 1.0);
      }
    `,
    side: THREE.BackSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    transparent: true,
  });
  scene.add(new THREE.Mesh(glowGeo, glowMat));

  const target = new THREE.WebGLCubeRenderTarget(size, { type: THREE.HalfFloatType });
  const cubeCamera = new THREE.CubeCamera(1, 2000, target);
  cubeCamera.update(renderer, scene);

  geometry.dispose();
  material.dispose();
  glowGeo.dispose();
  glowMat.dispose();
  return target.texture;
}
