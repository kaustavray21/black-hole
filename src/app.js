import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { ParticleSystem } from "./particleSystem.js";
import { RaytraceShader } from "./raytraceShader.js";
import { GradeShader, LOOKS } from "./gradeShader.js";
import { createStarCubemap } from "./starfield.js";
import { createNoiseTexture } from "./noiseTexture.js";
import { Annotations } from "./annotations.js";
import { FpsMonitor, QUALITY_PRESETS, presetPixelRatio } from "./quality.js";
import { saveScreenshot, VideoRecorder } from "./recorder.js";

const RS_PER_MASS = 1.6; // world units of Schwarzschild radius per unit mass
const MAX_FRAME_DT = 0.1;
const PARTICLE_PLANE_OFFSET = 6; // world units behind the hole where back particles are "projected"

export const CAMERA_PRESETS = {
  cinematic: { label: "Cinematic", pos: [0, 4, 46] },
  above: { label: "Above", pos: [0, 26, 40] },
  top: { label: "Top-down", pos: [0, 62, 0.01] },
  edge: { label: "Edge-on", pos: [0, 0.4, 50] },
  close: { label: "Close-up", pos: [6, 2.2, 19] },
};

export class BlackHoleApp {
  constructor(canvas) {
    this.canvas = canvas;
    this.simTime = 0;
    this.speed = 1;
    this.paused = false;
    this.lensing = true;
    this.gasEnabled = true;
    this.mass = 1;
    this.lastFrame = performance.now();
    this._camTween = null;
    this._screenshotPending = false;

    this._tmp = new THREE.Vector3();
    this._fwd = new THREE.Vector3();
    this._viewProj = new THREE.Matrix4();

    const coarse = window.matchMedia("(pointer: coarse)").matches;
    this.quality = new FpsMonitor((level) => this.applyQuality(level));
    this.quality.level = coarse ? "low" : "medium";

    this._initRenderer();
    this._initScene(coarse ? 40000 : 100000);
    this._initPostprocessing();
    this.annotations = new Annotations(document.getElementById("annotations"));
    this.recorder = new VideoRecorder(canvas);

    this.applyQuality(this.quality.level);
    window.addEventListener("resize", () => this._onResize());
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) this.renderer.setAnimationLoop(null);
      else this.start();
    });
  }

  get rs() {
    return this.mass * RS_PER_MASS;
  }

  _initRenderer() {
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: false,
      powerPreference: "high-performance",
    });
    // Tone mapping happens in the grading pass; OutputPass only converts to sRGB.
    this.renderer.toneMapping = THREE.NoToneMapping;
  }

  _initScene(particleCount) {
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(
      55,
      window.innerWidth / window.innerHeight,
      0.1,
      3000,
    );
    this.camera.position.fromArray(CAMERA_PRESETS.cinematic.pos);

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.minDistance = 14;
    this.controls.maxDistance = 220;
    this.controls.rotateSpeed = 0.6;
    this.controls.addEventListener("start", () => (this._camTween = null));
    this.controls.update();

    this.starCube = createStarCubemap(this.renderer);
    this.particles = new ParticleSystem(this.scene, { count: particleCount, rs: this.rs });
  }

  _initPostprocessing() {
    const rtOptions = { type: THREE.HalfFloatType };
    this.rtBack = new THREE.WebGLRenderTarget(1, 1, rtOptions);
    this.rtFront = new THREE.WebGLRenderTarget(1, 1, rtOptions);

    this.composer = new EffectComposer(this.renderer);
    this.rayPass = new ShaderPass(RaytraceShader);
    const u = this.rayPass.uniforms;
    u.tBack.value = this.rtBack.texture;
    u.tFront.value = this.rtFront.texture;
    u.uStars.value = this.starCube;
    u.uNoise.value = createNoiseTexture();
    u.uCamPos.value = new THREE.Vector3();
    u.uCamWorld.value = new THREE.Matrix4();
    u.uInvProj.value = new THREE.Matrix4();
    u.uViewProj.value = new THREE.Matrix4();
    u.uCamForward.value = new THREE.Vector3();
    this.composer.addPass(this.rayPass);

    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(window.innerWidth, window.innerHeight),
      0.7,
      0.5,
      0.35,
    );
    this.composer.addPass(this.bloomPass);
    this.gradePass = new ShaderPass(GradeShader);
    this.composer.addPass(this.gradePass);
    this.composer.addPass(new OutputPass());
    this.exposureOffset = 0;
    this.setLook("cinematic");
  }

  // ---- settings -------------------------------------------------------------

  applyQuality(level) {
    this.quality.level = level;
    const p = QUALITY_PRESETS[level];
    this.pixelRatio = presetPixelRatio(level);
    this.rayPass.uniforms.uMaxSteps.value = p.steps;
    this.rayPass.uniforms.uStepScale.value = p.stepScale;
    this.particles.material.uniforms.uPixelRatio.value = this.pixelRatio;
    this._onResize();
    this.onQualityChange?.(level);
  }

  setMass(mass) {
    this.mass = mass;
    this.particles.setMass(this.rs);
    this.controls.minDistance = Math.max(14, 9 * this.rs);
  }

  setLook(name) {
    const look = LOOKS[name];
    if (!look) return;
    this.look = name;
    const u = this.gradePass.uniforms;
    u.uExposure.value = look.exposure + this.exposureOffset;
    u.uWhiteBalance.value = look.whiteBalance;
    u.uHuePreserve.value = look.huePreserve;
    u.uContrast.value = look.contrast;
    u.uSaturation.value = look.saturation;
    u.uVibrance.value = look.vibrance;
    u.uShadowTint.value = look.shadowTint;
    u.uHighlightTint.value = look.highlightTint;
    u.uVignette.value = look.vignette;
    u.uGrain.value = look.grain;
    u.uAberration.value = look.aberration;
    u.uFalseColor.value = look.falseColor;
  }

  setExposure(stops) {
    this.exposureOffset = stops;
    this.gradePass.uniforms.uExposure.value = LOOKS[this.look].exposure + stops;
  }

  setLensing(on) {
    this.lensing = on;
    this.rayPass.uniforms.uLensing.value = on ? 1 : 0;
  }

  setCameraPreset(name) {
    const preset = CAMERA_PRESETS[name];
    if (!preset) return;
    this._camTween = {
      from: this.camera.position.clone(),
      fromTarget: this.controls.target.clone(),
      to: new THREE.Vector3().fromArray(preset.pos),
      t: 0,
    };
  }

  requestScreenshot() {
    this._screenshotPending = true;
  }

  // ---- frame ----------------------------------------------------------------

  _onResize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(w, h, false);
    this.rtBack.setSize(Math.round(w * this.pixelRatio), Math.round(h * this.pixelRatio));
    this.rtFront.setSize(Math.round(w * this.pixelRatio), Math.round(h * this.pixelRatio));
    this.composer.setPixelRatio(this.pixelRatio);
    this.composer.setSize(w, h);
  }

  _updateCamera(dt) {
    if (this._camTween) {
      const tw = this._camTween;
      tw.t = Math.min(1, tw.t + dt / 1.4);
      const e = tw.t < 0.5 ? 4 * tw.t ** 3 : 1 - (-2 * tw.t + 2) ** 3 / 2;
      // Interpolate in spherical coordinates so the camera swings around the hole.
      const a = new THREE.Spherical().setFromVector3(tw.from);
      const b = new THREE.Spherical().setFromVector3(tw.to);
      let dTheta = b.theta - a.theta;
      if (dTheta > Math.PI) dTheta -= Math.PI * 2;
      if (dTheta < -Math.PI) dTheta += Math.PI * 2;
      const s = new THREE.Spherical(
        THREE.MathUtils.lerp(a.radius, b.radius, e),
        THREE.MathUtils.lerp(a.phi, b.phi, e),
        a.theta + dTheta * e,
      );
      this.camera.position.setFromSpherical(s);
      this.controls.target.lerpVectors(tw.fromTarget, this._tmp.set(0, 0, 0), e);
      if (tw.t >= 1) this._camTween = null;
    }
    this.controls.update();
    this.camera.updateMatrixWorld();
  }

  _updateUniforms() {
    const cam = this.camera;
    const rs = this.rs;
    const u = this.rayPass.uniforms;
    const gas = this.particles.gasDisk;

    this._fwd.set(0, 0, -1).transformDirection(cam.matrixWorld);
    const bhViewZ = this._tmp.set(0, 0, 0).applyMatrix4(cam.matrixWorldInverse).z;

    u.uCamPos.value.copy(cam.position);
    u.uCamWorld.value.copy(cam.matrixWorld);
    u.uInvProj.value.copy(cam.projectionMatrixInverse);
    u.uViewProj.value.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    u.uCamForward.value.copy(this._fwd);
    u.uPlaneDepth.value = -bhViewZ + PARTICLE_PLANE_OFFSET;
    u.uRs.value = rs;
    u.uTime.value = this.simTime;
    u.uScaledTime.value = this.particles.material.uniforms.uScaledTime.value;
    u.uRMin.value = this.particles.material.uniforms.uRMin.value;
    this.gradePass.uniforms.uTime.value = performance.now() / 1000;
    this.gradePass.uniforms.uAspect.value = cam.aspect;
    u.uTmax.value = this.particles.material.uniforms.uTmax.value;
    u.uDiskInner.value = 3;
    u.uDiskOuter.value = ((this.particles.material.uniforms.uRMin.value + 21.85) / rs) * gas.outer;
    u.uDiskIntensity.value = this.gasEnabled ? gas.intensity : 0;
    const pu = this.particles.material.uniforms;
    u.uTilt2.value = pu.uTilt2.value;
    u.uDiskOuter2.value = ((pu.uRMin.value + 19) / rs) * gas.outer;
    const neb = this.particles.nebula;
    u.uNebIntensity.value = neb && this.gasEnabled ? neb.intensity : 0;
    if (neb) {
      u.uNebRadius.value = neb.radius;
      u.uNebTime.value = neb.time;
      u.uNebSeed.value = neb.seed;
      u.uNebHeat.value = neb.heat;
      u.uNebSpread.value = neb.spread;
    }
    // Ray-march out far enough to cover the expanding nebula.
    const nebR = neb && this.gasEnabled ? neb.radius * (1.7 + 0.5 * neb.spread) : 0;
    u.uBound.value = Math.max(60 / rs, 30, nebR / rs);

    this.particles.material.uniforms.uBhViewZ.value = bhViewZ;
  }

  _render() {
    const r = this.renderer;
    const layer = this.particles.material.uniforms.uLayer;

    r.setClearColor(0x000000, 0);
    layer.value = 0; // particles behind the hole → lensed by the ray tracer
    r.setRenderTarget(this.rtBack);
    r.clear();
    r.render(this.scene, this.camera);

    layer.value = 1; // particles in front → composited on top
    r.setRenderTarget(this.rtFront);
    r.clear();
    r.render(this.scene, this.camera);

    r.setRenderTarget(null);
    this.composer.render();
  }

  _frame = () => {
    const now = performance.now();
    const dt = Math.min((now - this.lastFrame) / 1000, MAX_FRAME_DT);
    this.lastFrame = now;
    this.quality.tick(dt);

    if (!this.paused) {
      this.simTime += dt * this.speed;
      this.particles.update(this.simTime);
    }

    this._updateCamera(dt);
    this._updateUniforms();
    this._render();
    this.annotations.update(this.camera, this.rs, this.lensing);

    if (this._screenshotPending) {
      this._screenshotPending = false;
      saveScreenshot(this.canvas);
    }
    this.onFrame?.();
  };

  start() {
    this.lastFrame = performance.now();
    this.renderer.setAnimationLoop(this._frame);
  }
}
