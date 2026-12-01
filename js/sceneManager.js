import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { ParticleSystem } from "./particleSystem.js";
import { LensingShader } from "./lensingShader.js";
import { createStarfield } from "./starfield.js";

const HORIZON_RADIUS = 4.7; // apparent shadow radius in world units (disk inner edge is 5)
const DEFAULT_CAMERA_POS = new THREE.Vector3(0, 7, 48);
const MAX_FRAME_DT = 0.1;

export class BlackHoleApp {
  constructor(canvas) {
    this.canvas = canvas;
    this.simTime = 0;
    this.speed = 1;
    this.paused = false;
    this.lastFrame = performance.now();

    this._origin = new THREE.Vector3();
    this._tmp = new THREE.Vector3();
    this._up = new THREE.Vector3();

    this._initRenderer();
    this._initScene();
    this._initPostprocessing();
    this._initUI();
    this._onResize();
    window.addEventListener("resize", () => this._onResize());
  }

  _initRenderer() {
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: false, powerPreference: "high-performance" });
    this.pixelRatio = Math.min(window.devicePixelRatio, 2);
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
  }

  _initScene() {
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 2000);
    this.camera.position.copy(DEFAULT_CAMERA_POS);

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.minDistance = 14;
    this.controls.maxDistance = 220;
    this.controls.rotateSpeed = 0.6;
    this.controls.target.set(0, 0, 0);
    this.controls.update();

    this.stars = createStarfield();
    this.stars.material.uniforms.uPixelRatio.value = this.pixelRatio;
    this.scene.add(this.stars);

    const isCoarse = window.matchMedia("(pointer: coarse)").matches;
    this.particleSystem = new ParticleSystem(isCoarse ? 15000 : 30000, this.scene, {
      horizonRadius: HORIZON_RADIUS,
    });
    this.particleSystem.material.uniforms.uPixelRatio.value = this.pixelRatio;
  }

  _initPostprocessing() {
    const rtOptions = { type: THREE.HalfFloatType };
    this.rtBack = new THREE.WebGLRenderTarget(1, 1, rtOptions);
    this.rtFront = new THREE.WebGLRenderTarget(1, 1, rtOptions);

    this.composer = new EffectComposer(this.renderer);

    this.lensPass = new ShaderPass(LensingShader);
    const u = this.lensPass.uniforms;
    u.tBack.value = this.rtBack.texture;
    u.tFront.value = this.rtFront.texture;
    u.uCenter.value = new THREE.Vector2(0.5, 0.5);
    u.uRingColor.value = new THREE.Vector3(1.0, 0.75, 0.45);
    this.composer.addPass(this.lensPass);

    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.65, 0.45, 0.3);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());
  }

  _initUI() {
    this.phaseLabel = document.getElementById("phaseLabel");
    const pauseBtn = document.getElementById("pauseBtn");
    const slider = document.getElementById("speedSlider");
    const speedValue = document.getElementById("speedValue");
    const lensBtn = document.getElementById("lensBtn");
    const bloomBtn = document.getElementById("bloomBtn");
    const resetBtn = document.getElementById("resetBtn");

    const togglePause = () => {
      this.paused = !this.paused;
      pauseBtn.textContent = this.paused ? "Play" : "Pause";
    };
    const toggleLens = () => {
      const on = this.lensPass.uniforms.uLensStrength.value === 0;
      this.lensPass.uniforms.uLensStrength.value = on ? 1 : 0;
      lensBtn.classList.toggle("on", on);
    };
    const toggleBloom = () => {
      this.bloomPass.enabled = !this.bloomPass.enabled;
      bloomBtn.classList.toggle("on", this.bloomPass.enabled);
    };
    const resetView = () => {
      this.camera.position.copy(DEFAULT_CAMERA_POS);
      this.controls.target.set(0, 0, 0);
      this.controls.update();
    };

    pauseBtn.addEventListener("click", togglePause);
    lensBtn.addEventListener("click", toggleLens);
    bloomBtn.addEventListener("click", toggleBloom);
    resetBtn.addEventListener("click", resetView);
    slider.addEventListener("input", () => {
      this.speed = parseFloat(slider.value);
      speedValue.textContent = `${this.speed.toFixed(1)}×`;
    });

    window.addEventListener("keydown", (e) => {
      if (e.target instanceof HTMLInputElement) return;
      switch (e.key.toLowerCase()) {
        case " ":
          e.preventDefault();
          togglePause();
          break;
        case "l":
          toggleLens();
          break;
        case "b":
          toggleBloom();
          break;
        case "r":
          resetView();
          break;
      }
    });
  }

  _onResize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    this.rtBack.setSize(w * this.pixelRatio, h * this.pixelRatio);
    this.rtFront.setSize(w * this.pixelRatio, h * this.pixelRatio);
    this.composer.setPixelRatio(this.pixelRatio);
    this.composer.setSize(w, h);
    this.lensPass.uniforms.uAspect.value = w / h;
  }

  /** Project the hole into screen space so the lensing shader knows where it is. */
  _updateLensUniforms() {
    const cam = this.camera;
    cam.updateMatrixWorld();
    const u = this.lensPass.uniforms;
    const aspect = u.uAspect.value;

    const c = this._tmp.copy(this._origin).project(cam);
    const cx = c.x * 0.5 + 0.5;
    const cy = c.y * 0.5 + 0.5;
    u.uCenter.value.set(cx, cy);

    this._up.setFromMatrixColumn(cam.matrixWorld, 1).multiplyScalar(HORIZON_RADIUS);
    const e = this._tmp.copy(this._up).project(cam);
    const dx = (e.x * 0.5 + 0.5 - cx) * aspect;
    const dy = e.y * 0.5 + 0.5 - cy;
    u.uShadowRadius.value = Math.hypot(dx, dy);

    // View-space depth of the hole, used to split the disk into front/back layers.
    this.particleSystem.material.uniforms.uBhViewZ.value = this._tmp
      .copy(this._origin)
      .applyMatrix4(cam.matrixWorldInverse).z;
  }

  _render() {
    const r = this.renderer;
    const layer = this.particleSystem.material.uniforms.uLayer;

    // Pass 1: stars + far side of the disk (gets lensed).
    layer.value = 0;
    this.stars.visible = true;
    r.setRenderTarget(this.rtBack);
    r.setClearColor(0x000000, 1);
    r.clear();
    r.render(this.scene, this.camera);

    // Pass 2: near side of the disk (drawn over the shadow, unlensed).
    layer.value = 1;
    this.stars.visible = false;
    r.setRenderTarget(this.rtFront);
    r.setClearColor(0x000000, 0);
    r.clear();
    r.render(this.scene, this.camera);

    this.stars.visible = true;
    layer.value = 0;
    r.setRenderTarget(null);

    this.composer.render();
  }

  _frame = () => {
    const now = performance.now();
    const dt = Math.min((now - this.lastFrame) / 1000, MAX_FRAME_DT);
    this.lastFrame = now;

    if (!this.paused) {
      this.simTime += dt * this.speed;
      this.particleSystem.update(this.simTime);
      if (this.phaseLabel.textContent !== this.particleSystem.phaseLabel) {
        this.phaseLabel.textContent = this.particleSystem.phaseLabel;
      }
    }

    this.controls.update();
    this._updateLensUniforms();
    this._render();
  };

  start() {
    this.lastFrame = performance.now();
    this.renderer.setAnimationLoop(this._frame);
  }
}
