import * as THREE from "three";

const MIN_RADIUS = 5;
const MAX_RADIUS = 26.85;
const HIDDEN = 10000;

export const PHASE_LABELS = {
  INITIALIZING: "Forming disk",
  CONVERGING: "Accretion",
  EXPLODING: "Ejection",
};

/**
 * Accretion-disk particle system with a three-phase cycle:
 * INITIALIZING (spiral in to form the disk) → CONVERGING (fall into the hole)
 * → EXPLODING (burst outward) → repeat.
 *
 * Positions are written into typed arrays each frame without allocating
 * objects, so 30k+ particles stay cheap on the CPU.
 */
export class ParticleSystem {
  constructor(particleCount, scene, { horizonRadius = 4.7 } = {}) {
    this.particleCount = particleCount;
    this.scene = scene;

    this.positions = new Float32Array(particleCount * 3);
    this.colors = new Float32Array(particleCount * 4);
    this.tilts = new Float32Array(particleCount);
    this.cosTilt = new Float32Array(particleCount);
    this.sinTilt = new Float32Array(particleCount);
    this.spiralNoise = new Float32Array(particleCount);
    this.yOffset = new Float32Array(particleCount);
    this.velocities = new Float32Array(particleCount * 3);
    this.initialRadii = new Float32Array(particleCount);
    this.initialAngles = new Float32Array(particleCount);

    this.state = "INITIALIZING";
    this.lastStateChangeTime = 0;
    this.cycleStartTime = 0;
    this.INITIALIZE_DURATION = 25;
    this.CONVERGE_DURATION = 30;
    this.CONVERGE_STAGGER_DURATION = 6;
    this.EXPLODE_DURATION = 12;
    this.EXPLODE_STAGGER_DURATION = 8;
    this.ACCELERATION_FACTOR = 0.02;

    this.colorStops = [
      { stop: 0.0, color: new THREE.Color(0x9bb0ff) },
      { stop: 0.3, color: new THREE.Color(0xffffff) },
      { stop: 0.6, color: new THREE.Color(0xffc04d) },
      { stop: 1.0, color: new THREE.Color(0xff4500) },
    ];
    this._tmpColor = new THREE.Color();

    this.initParticles(horizonRadius);
  }

  get phaseLabel() {
    return PHASE_LABELS[this.state];
  }

  setNewOrbitalProperties(i) {
    const tilt = Math.random() < 0.5 ? 0 : Math.PI / 3;
    const radius = tilt === 0 ? Math.random() * 21.85 + 5 : Math.random() * 19 + 5;

    this.initialRadii[i] = radius;
    this.initialAngles[i] = Math.random() * Math.PI * 2;
    this.tilts[i] = tilt;
    this.cosTilt[i] = Math.cos(tilt);
    this.sinTilt[i] = Math.sin(tilt);
    this.spiralNoise[i] = (Math.random() - 0.5) * 2.5;
    this.yOffset[i] = (Math.random() - 0.5) * (tilt !== 0 ? 0.5 : 1.0);
  }

  updateParticleColors() {
    const stops = this.colorStops;
    const c = this._tmpColor;
    for (let i = 0; i < this.particleCount; i++) {
      const n = THREE.MathUtils.clamp(
        (this.initialRadii[i] - MIN_RADIUS) / (MAX_RADIUS - MIN_RADIUS),
        0,
        1
      );
      for (let j = 0; j < stops.length - 1; j++) {
        if (n <= stops[j + 1].stop) {
          const t = (n - stops[j].stop) / (stops[j + 1].stop - stops[j].stop);
          c.lerpColors(stops[j].color, stops[j + 1].color, t);
          break;
        }
      }
      // Inner disk is hotter → brighter.
      const intensity = 0.5 - n * 0.2;
      const i4 = i * 4;
      this.colors[i4] = c.r * intensity;
      this.colors[i4 + 1] = c.g * intensity;
      this.colors[i4 + 2] = c.b * intensity;
    }
    if (this.particles) {
      this.particles.geometry.attributes.aColor.needsUpdate = true;
      this.particles.geometry.attributes.aTilt.needsUpdate = true;
    }
  }

  initParticles(horizonRadius) {
    for (let i = 0; i < this.particleCount; i++) {
      this.setNewOrbitalProperties(i);
      this.positions[i * 3] = HIDDEN;
      this.positions[i * 3 + 1] = HIDDEN;
      this.positions[i * 3 + 2] = HIDDEN;
      this.colors[i * 4 + 3] = 0;
    }
    this.updateParticleColors();

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(this.positions, 3));
    geometry.setAttribute("aColor", new THREE.BufferAttribute(this.colors, 4));
    geometry.setAttribute("aTilt", new THREE.BufferAttribute(this.tilts, 1));
    geometry.attributes.position.setUsage(THREE.DynamicDrawUsage);
    geometry.attributes.aColor.setUsage(THREE.DynamicDrawUsage);

    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uSize: { value: 1.7 },
        uPixelRatio: { value: 1 },
        uBhViewZ: { value: 0 },
        uLayer: { value: 0 }, // 0 = behind the hole, 1 = in front
        uHorizon: { value: horizonRadius },
        uDoppler: { value: 1 },
      },
      vertexShader: /* glsl */ `
        attribute vec4 aColor;
        attribute float aTilt;
        uniform float uSize;
        uniform float uPixelRatio;
        uniform float uBhViewZ;
        uniform float uLayer;
        uniform float uHorizon;
        uniform float uDoppler;
        varying vec4 vColor;

        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = clamp(uSize * uPixelRatio * (40.0 / -mv.z), 1.0, 12.0);

          // Split particles into behind / in front of the hole's depth plane.
          float behind = step(mv.z, uBhViewZ);
          float keep = uLayer < 0.5 ? behind : 1.0 - behind;

          // Swallowed near the horizon.
          float r = length(position);
          float fade = smoothstep(uHorizon * 0.55, uHorizon * 1.05, r);

          // Relativistic Doppler beaming: the side orbiting toward the camera is brighter and bluer.
          vec3 n = vec3(0.0, cos(aTilt), sin(aTilt));
          vec3 vel = normalize(cross(position, n) + 1e-6);
          vec3 toCam = normalize(cameraPosition - position);
          float beta = dot(vel, toCam) * 0.45 * uDoppler * inversesqrt(max(r / uHorizon, 1.0));
          float boost = clamp(pow(1.0 + beta, 3.0), 0.25, 3.0);
          vec3 col = aColor.rgb * boost;
          col = mix(col, col * vec3(0.8, 0.9, 1.25), clamp(beta, 0.0, 1.0));

          vColor = vec4(col, aColor.a * keep * fade);
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec4 vColor;
        void main() {
          if (vColor.a <= 0.001) discard;
          float d = length(gl_PointCoord - 0.5);
          float a = smoothstep(0.5, 0.05, d);
          gl_FragColor = vec4(vColor.rgb, vColor.a * a);
        }
      `,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: false,
      transparent: true,
    });

    this.particles = new THREE.Points(geometry, this.material);
    this.particles.frustumCulled = false;
    this.scene.add(this.particles);
  }

  /** Write position for particle i on its (tilted) orbital plane. */
  _writeOrbitPosition(positions, i, radius, angle, y) {
    const x = radius * Math.cos(angle);
    const z = radius * Math.sin(angle);
    const c = this.cosTilt[i];
    const s = this.sinTilt[i];
    const i3 = i * 3;
    positions[i3] = x;
    positions[i3 + 1] = y * c - z * s;
    positions[i3 + 2] = y * s + z * c;
  }

  _setState(state, time) {
    this.state = state;
    this.lastStateChangeTime = time;
  }

  update(time) {
    const positions = this.positions;
    const colors = this.colors;
    const elapsed = time - this.lastStateChangeTime;
    const cycleTime = time - this.cycleStartTime;
    const scaledTime = cycleTime * (1 + cycleTime * this.ACCELERATION_FACTOR);

    if (this.state === "INITIALIZING") {
      this.material.uniforms.uDoppler.value = 1;
      if (elapsed > this.INITIALIZE_DURATION) {
        this._setState("CONVERGING", time);
      } else {
        const staggerDuration = this.INITIALIZE_DURATION * 0.9;
        for (let i = 0; i < this.particleCount; i++) {
          const delay = (i / this.particleCount) * staggerDuration;
          if (elapsed <= delay) continue;

          const journeyElapsed = elapsed - delay;
          let progress = Math.min(1, journeyElapsed / (this.INITIALIZE_DURATION - delay));
          progress *= progress;
          colors[i * 4 + 3] = Math.min(1, journeyElapsed);

          const endRadius = this.initialRadii[i];
          const startRadius = endRadius * 10;
          const orbitalSpeed = 1 / Math.sqrt(endRadius);
          const baseAngle = this.initialAngles[i] + scaledTime * orbitalSpeed * 5;
          const angle = baseAngle - Math.PI * (1 - progress); // 0.5 rotations
          const radius = startRadius + (endRadius - startRadius) * progress + this.spiralNoise[i];
          this._writeOrbitPosition(positions, i, radius, angle, this.yOffset[i]);
        }
      }
    } else if (this.state === "CONVERGING") {
      this.material.uniforms.uDoppler.value = 1;
      if (elapsed > this.CONVERGE_DURATION) {
        this._setState("EXPLODING", time);
        for (let i = 0; i < this.particleCount; i++) {
          // Random direction on a sphere, random speed.
          const u = Math.random() * 2 - 1;
          const phi = Math.random() * Math.PI * 2;
          const s = Math.sqrt(1 - u * u);
          const speed = 80 + Math.random() * 40;
          const i3 = i * 3;
          this.velocities[i3] = s * Math.cos(phi) * speed;
          this.velocities[i3 + 1] = u * speed;
          this.velocities[i3 + 2] = s * Math.sin(phi) * speed;
        }
      } else {
        for (let i = 0; i < this.particleCount; i++) {
          colors[i * 4 + 3] = 1.0;
          const r0 = this.initialRadii[i];
          const n = (r0 - MIN_RADIUS) / (MAX_RADIUS - MIN_RADIUS);
          const delay = n * this.CONVERGE_STAGGER_DURATION;

          let progress = 0;
          if (elapsed > delay) {
            progress = Math.min(1, (elapsed - delay) / (this.CONVERGE_DURATION - delay));
          }
          const ease = progress * progress;

          const orbitalSpeed = 1 / Math.sqrt(r0);
          const angle =
            this.initialAngles[i] + scaledTime * orbitalSpeed * 5 + Math.PI * 2 * ease;
          this._writeOrbitPosition(positions, i, r0 * (1 - ease), angle, this.yOffset[i] * (1 - ease));
        }
      }
    } else if (this.state === "EXPLODING") {
      this.material.uniforms.uDoppler.value = 0;
      if (elapsed > this.EXPLODE_DURATION) {
        this._setState("INITIALIZING", time);
        this.cycleStartTime = time;
        for (let i = 0; i < this.particleCount; i++) {
          this.setNewOrbitalProperties(i);
          colors[i * 4 + 3] = 0;
          positions[i * 3] = HIDDEN;
          positions[i * 3 + 1] = HIDDEN;
          positions[i * 3 + 2] = HIDDEN;
        }
        this.updateParticleColors();
      } else {
        for (let i = 0; i < this.particleCount; i++) {
          const n = (this.initialRadii[i] - MIN_RADIUS) / (MAX_RADIUS - MIN_RADIUS);
          const delay = n * this.EXPLODE_STAGGER_DURATION;
          let progress = 0;
          if (elapsed > delay) {
            progress = Math.min(1, (elapsed - delay) / (this.EXPLODE_DURATION - delay));
          }
          const i3 = i * 3;
          positions[i3] = this.velocities[i3] * progress;
          positions[i3 + 1] = this.velocities[i3 + 1] * progress;
          positions[i3 + 2] = this.velocities[i3 + 2] * progress;
          colors[i * 4 + 3] = 1.0 - progress * progress;
        }
      }
    }

    this.particles.geometry.attributes.position.needsUpdate = true;
    this.particles.geometry.attributes.aColor.needsUpdate = true;
  }

  dispose() {
    this.scene.remove(this.particles);
    this.particles.geometry.dispose();
    this.material.dispose();
  }
}
