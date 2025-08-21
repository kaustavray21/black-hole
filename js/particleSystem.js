import * as THREE from "https://cdn.skypack.dev/three@0.128.0";

export class ParticleSystem {
  constructor(particleCount, scene) {
    this.particleCount = particleCount;
    this.scene = scene;
    this.positions = new Float32Array(this.particleCount * 3);
    this.colors = new Float32Array(this.particleCount * 4);
    this.spiralNoise = new Float32Array(this.particleCount);
    this.yOffset = new Float32Array(this.particleCount);
    this.particles = null;
    this.velocities = new Float32Array(this.particleCount * 3);
    this.initialRadii = new Float32Array(this.particleCount);
    this.initialAngles = new Float32Array(this.particleCount);
    this.orbitalPlanes = new Float32Array(this.particleCount);
    this.state = "INITIALIZING";
    this.lastStateChangeTime = 0;
    this.cycleStartTime = 0;
    this.INITIALIZE_DURATION = 25;
    this.CONVERGE_DURATION = 30;
    this.CONVERGE_STAGGER_DURATION = 6;
    this.EXPLODE_DURATION = 12;
    this.EXPLODE_STAGGER_DURATION = 8;
    this.ACCELERATION_FACTOR = 0.02;
    this.initParticles();
  }

  setNewOrbitalProperties(index) {
    const angle = Math.random() * Math.PI * 2;
    const tilt = Math.random() < 0.5 ? 0 : Math.PI / 3;
    let radius;

    if (tilt === 0) {
      radius = Math.random() * 21.85 + 5;
    } else {
      radius = Math.random() * 19 + 5;
    }

    this.initialRadii[index] = radius;
    this.initialAngles[index] = angle;
    this.orbitalPlanes[index] = tilt;
    this.spiralNoise[index] = (Math.random() - 0.5) * 2.5;

    if (tilt !== 0) {
      this.yOffset[index] = (Math.random() - 0.5) * 0.5;
    } else {
      this.yOffset[index] = (Math.random() - 0.5) * 1.0;
    }
  }

  updateParticleColors() {
    const colorStops = [
      { stop: 0, color: new THREE.Color(0x9bb0ff) },
      { stop: 0.3, color: new THREE.Color(0xffffff) },
      { stop: 0.6, color: new THREE.Color(0xffd700) },
      { stop: 1.0, color: new THREE.Color(0xff4500) },
    ];
    const minRadius = 5;
    const maxRadius = 26.85;

    for (let i = 0; i < this.particleCount; i++) {
      const i4 = i * 4;
      const radius = this.initialRadii[i];
      const normalizedRadius = (radius - minRadius) / (maxRadius - minRadius);
      const finalColor = new THREE.Color();

      for (let j = 0; j < colorStops.length - 1; j++) {
        const currentStop = colorStops[j];
        const nextStop = colorStops[j + 1];
        if (
          normalizedRadius >= currentStop.stop &&
          normalizedRadius <= nextStop.stop
        ) {
          const t =
            (normalizedRadius - currentStop.stop) /
            (nextStop.stop - currentStop.stop);
          finalColor.lerpColors(currentStop.color, nextStop.color, t);
          break;
        }
      }
      this.colors[i4] = finalColor.r;
      this.colors[i4 + 1] = finalColor.g;
      this.colors[i4 + 2] = finalColor.b;
    }
  }

  initParticles() {
    for (let i = 0; i < this.particleCount; i++) {
      const i3 = i * 3;
      const i4 = i * 4;
      this.setNewOrbitalProperties(i);
      this.positions[i3] = 10000;
      this.positions[i3 + 1] = 10000;
      this.positions[i3 + 2] = 10000;
      this.colors[i4 + 3] = 0;
    }

    this.updateParticleColors();

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute(
      "position",
      new THREE.BufferAttribute(this.positions, 3)
    );
    geometry.setAttribute("color", new THREE.BufferAttribute(this.colors, 4));
    const material = new THREE.PointsMaterial({
      size: 0.07,
      vertexColors: true,
      transparent: true,
      sizeAttenuation: false,
    });
    this.particles = new THREE.Points(geometry, material);
    this.scene.add(this.particles);
  }

  update(time) {
    const positions = this.particles.geometry.attributes.position.array;
    const colors = this.particles.geometry.attributes.color.array;
    const elapsedTimeSinceStateChange = time - this.lastStateChangeTime;
    const cycleTime = time - this.cycleStartTime;
    const scaledTime = cycleTime * (1 + cycleTime * this.ACCELERATION_FACTOR);

    if (this.state === "INITIALIZING") {
      if (elapsedTimeSinceStateChange > this.INITIALIZE_DURATION) {
        this.state = "CONVERGING";
        this.lastStateChangeTime = time;
      } else {
        const staggerDuration = this.INITIALIZE_DURATION * 0.9;
        for (let i = 0; i < this.particleCount; i++) {
          const i3 = i * 3;
          const i4 = i * 4;
          const particleDelay = (i / this.particleCount) * staggerDuration;
          if (elapsedTimeSinceStateChange > particleDelay) {
            const journeyDuration = this.INITIALIZE_DURATION - particleDelay;
            const journeyElapsedTime =
              elapsedTimeSinceStateChange - particleDelay;
            let progress = Math.min(1, journeyElapsedTime / journeyDuration);
            progress = progress * progress;
            const fadeInDuration = 1.0;
            colors[i4 + 3] = Math.min(1, journeyElapsedTime / fadeInDuration);

            const endRadius = this.initialRadii[i];
            const endAngle = this.initialAngles[i];
            const orbitalPlane = this.orbitalPlanes[i];
            const startRadius = endRadius * 10;
            const rotations = 0.5;
            const orbitalSpeed = 1 / Math.pow(endRadius, 0.5);
            const baseOrbitAngle = endAngle + scaledTime * orbitalSpeed * 5;
            const spiralInAngleOffset =
              Math.PI * 2 * rotations * (1 - progress);
            const currentRadius =
              startRadius + (endRadius - startRadius) * progress;
            const unevenRadius = currentRadius + this.spiralNoise[i];
            const currentAngle = baseOrbitAngle - spiralInAngleOffset;
            const vector = new THREE.Vector3(
              unevenRadius * Math.cos(currentAngle),
              0,
              unevenRadius * Math.sin(currentAngle)
            );
            vector.y = this.yOffset[i];
            const tiltQuaternion = new THREE.Quaternion().setFromAxisAngle(
              new THREE.Vector3(1, 0, 0),
              orbitalPlane
            );
            vector.applyQuaternion(tiltQuaternion);
            positions[i3] = vector.x;
            positions[i3 + 1] = vector.y;
            positions[i3 + 2] = vector.z;
          }
        }
      }
    } else if (this.state === "CONVERGING") {
      if (elapsedTimeSinceStateChange > this.CONVERGE_DURATION) {
        this.state = "EXPLODING";
        this.lastStateChangeTime = time;
        for (let i = 0; i < this.particleCount; i++) {
          const i3 = i * 3;
          const explosionSpeed = 80 + Math.random() * 40;
          const vec = new THREE.Vector3(
            Math.random() - 0.5,
            Math.random() - 0.5,
            Math.random() - 0.5
          )
            .normalize()
            .multiplyScalar(explosionSpeed);
          this.velocities[i3] = vec.x;
          this.velocities[i3 + 1] = vec.y;
          this.velocities[i3 + 2] = vec.z;
        }
      } else {
        const minRadius = 5;
        const maxRadius = 26.85;
        for (let i = 0; i < this.particleCount; i++) {
          const i3 = i * 3;
          const i4 = i * 4;
          colors[i4 + 3] = 1.0;
          const initialRadius = this.initialRadii[i];
          const initialAngle = this.initialAngles[i];
          const orbitalPlane = this.orbitalPlanes[i];

          const normalizedRadius =
            (initialRadius - minRadius) / (maxRadius - minRadius);
          const particleDelay =
            normalizedRadius * this.CONVERGE_STAGGER_DURATION;

          let progress = 0;
          if (elapsedTimeSinceStateChange > particleDelay) {
            const journeyDuration = this.CONVERGE_DURATION - particleDelay;
            const journeyElapsedTime =
              elapsedTimeSinceStateChange - particleDelay;
            progress = Math.min(1, journeyElapsedTime / journeyDuration);
          }

          const easeProgress = progress * progress;

          const currentRadius = initialRadius * (1 - easeProgress);
          const orbitalSpeed = 1 / Math.pow(initialRadius, 0.5);
          const baseOrbitAngle = initialAngle + scaledTime * orbitalSpeed * 5;
          const rotations = 1;
          const spiralInAngle = Math.PI * 2 * rotations * easeProgress;
          const currentAngle = baseOrbitAngle + spiralInAngle;
          const vector = new THREE.Vector3(
            currentRadius * Math.cos(currentAngle),
            0,
            currentRadius * Math.sin(currentAngle)
          );
          vector.y = this.yOffset[i] * (1 - easeProgress);
          const tiltQuaternion = new THREE.Quaternion().setFromAxisAngle(
            new THREE.Vector3(1, 0, 0),
            orbitalPlane
          );
          vector.applyQuaternion(tiltQuaternion);
          positions[i3] = vector.x;
          positions[i3 + 1] = vector.y;
          positions[i3 + 2] = vector.z;
        }
      }
    } else if (this.state === "EXPLODING") {
      if (elapsedTimeSinceStateChange > this.EXPLODE_DURATION) {
        this.state = "INITIALIZING";
        this.lastStateChangeTime = time;
        this.cycleStartTime = time;
        for (let i = 0; i < this.particleCount; i++) {
          this.setNewOrbitalProperties(i);
        }
        this.updateParticleColors();
      } else {
        const minRadius = 5;
        const maxRadius = 26.85;
        for (let i = 0; i < this.particleCount; i++) {
          const i3 = i * 3;
          const i4 = i * 4;

          const initialRadius = this.initialRadii[i];
          const normalizedRadius =
            (initialRadius - minRadius) / (maxRadius - minRadius);
          const particleDelay =
            normalizedRadius * this.EXPLODE_STAGGER_DURATION;

          let progress = 0;
          if (elapsedTimeSinceStateChange > particleDelay) {
            const journeyDuration = this.EXPLODE_DURATION - particleDelay;
            const journeyElapsedTime =
              elapsedTimeSinceStateChange - particleDelay;
            progress = Math.min(1, journeyElapsedTime / journeyDuration);
          }

          positions[i3] = this.velocities[i3] * progress;
          positions[i3 + 1] = this.velocities[i3 + 1] * progress;
          positions[i3 + 2] = this.velocities[i3 + 2] * progress;

          const opacity = 1.0 - progress * progress;
          colors[i4 + 3] = opacity;
        }
      }
    }
    this.particles.geometry.attributes.position.needsUpdate = true;
    this.particles.geometry.attributes.color.needsUpdate = true;
  }
}
