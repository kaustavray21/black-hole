import "./style.css";
import { BlackHoleApp, CAMERA_PRESETS } from "./app.js";
import { LOOKS } from "./gradeShader.js";
import { VideoRecorder } from "./recorder.js";

const $ = (id) => document.getElementById(id);

function showError(message) {
  const el = $("error");
  el.textContent = message;
  el.hidden = false;
}

function hasWebGL2() {
  try {
    return !!document.createElement("canvas").getContext("webgl2");
  } catch {
    return false;
  }
}

function bindToggle(button, initial, onChange) {
  let state = initial;
  const set = (v) => {
    state = v;
    button.classList.toggle("on", v);
    button.setAttribute("aria-pressed", String(v));
    onChange(v);
  };
  button.setAttribute("aria-pressed", String(initial));
  button.addEventListener("click", () => set(!state));
  return () => set(!state);
}

function bindSlider(input, output, format, onChange) {
  const update = () => {
    const v = parseFloat(input.value);
    output.textContent = format(v);
    onChange(v);
  };
  input.addEventListener("input", update);
  output.textContent = format(parseFloat(input.value));
}

function initUI(app) {
  // Playback
  const pauseBtn = $("pauseBtn");
  const togglePause = () => {
    app.paused = !app.paused;
    pauseBtn.textContent = app.paused ? "Play" : "Pause";
  };
  pauseBtn.addEventListener("click", togglePause);
  bindSlider(
    $("speedSlider"),
    $("speedValue"),
    (v) => `${v.toFixed(1)}×`,
    (v) => (app.speed = v),
  );

  // Visual toggles
  const toggleLens = bindToggle($("lensBtn"), true, (v) => app.setLensing(v));
  const toggleGas = bindToggle($("gasBtn"), true, (v) => (app.gasEnabled = v));
  const toggleBloom = bindToggle($("bloomBtn"), true, (v) => (app.bloomPass.enabled = v));
  const toggleLabels = bindToggle($("labelsBtn"), false, (v) => app.annotations.setEnabled(v));
  app.annotations.setEnabled(false);

  // Camera
  const camSelect = $("cameraSelect");
  for (const [key, p] of Object.entries(CAMERA_PRESETS)) {
    camSelect.add(new Option(p.label, key));
  }
  camSelect.addEventListener("change", () => app.setCameraPreset(camSelect.value));
  const resetView = () => {
    camSelect.value = "cinematic";
    app.setCameraPreset("cinematic");
  };
  $("resetBtn").addEventListener("click", resetView);

  // Capture
  $("shotBtn").addEventListener("click", () => app.requestScreenshot());
  const recBtn = $("recBtn");
  const toggleRecord = () => {
    if (app.recorder.recording) {
      app.recorder.stop();
      recBtn.textContent = "Record";
      recBtn.classList.remove("recording");
    } else {
      app.recorder.start();
      recBtn.textContent = "Stop";
      recBtn.classList.add("recording");
    }
  };
  if (VideoRecorder.supported) recBtn.addEventListener("click", toggleRecord);
  else recBtn.hidden = true;

  // Settings panel
  const settings = $("settings");
  $("settingsBtn").addEventListener("click", () => (settings.hidden = !settings.hidden));
  bindSlider(
    $("massSlider"),
    $("massValue"),
    (v) => `${v.toFixed(2)} M`,
    (v) => app.setMass(v),
  );
  bindSlider(
    $("tempSlider"),
    $("tempValue"),
    (v) => `${v} K`,
    (v) => app.particles.setTemperature(v),
  );
  bindSlider(
    $("tiltSlider"),
    $("tiltValue"),
    (v) => `${v}°`,
    (v) => app.particles.setTilt((v * Math.PI) / 180),
  );
  bindSlider(
    $("bloomSlider"),
    $("bloomValue"),
    (v) => v.toFixed(2),
    (v) => (app.bloomPass.strength = v),
  );

  const countSelect = $("countSelect");
  countSelect.value = String(app.particles.count);
  countSelect.addEventListener("change", () =>
    app.particles.setCount(parseInt(countSelect.value, 10)),
  );

  // Colour grading
  const lookSelect = $("lookSelect");
  for (const [key, look] of Object.entries(LOOKS)) lookSelect.add(new Option(look.label, key));
  lookSelect.value = app.look;
  lookSelect.addEventListener("change", () => app.setLook(lookSelect.value));
  const cycleLook = () => {
    const keys = Object.keys(LOOKS);
    lookSelect.value = keys[(keys.indexOf(lookSelect.value) + 1) % keys.length];
    app.setLook(lookSelect.value);
  };
  bindSlider(
    $("exposureSlider"),
    $("exposureValue"),
    (v) => `${v >= 0 ? "+" : ""}${v.toFixed(2)} EV`,
    (v) => app.setExposure(v),
  );

  const qualitySelect = $("qualitySelect");
  qualitySelect.value = "auto";
  qualitySelect.addEventListener("change", () => {
    const v = qualitySelect.value;
    app.quality.auto = v === "auto";
    if (v !== "auto") app.applyQuality(v);
  });

  // Info dialog
  const dialog = $("infoDialog");
  const toggleInfo = () => (dialog.open ? dialog.close() : dialog.showModal());
  $("infoBtn").addEventListener("click", toggleInfo);

  // HUD readouts
  const phaseLabel = $("phaseLabel");
  const phaseProgress = $("phaseProgress");
  const stats = $("stats");
  let statsTimer = 0;
  app.onFrame = () => {
    const label = app.particles.phaseLabel;
    if (phaseLabel.textContent !== label) phaseLabel.textContent = label;
    phaseProgress.style.transform = `scaleX(${app.particles.phaseProgress})`;
    const now = performance.now();
    if (now - statsTimer > 500) {
      statsTimer = now;
      const q = app.quality;
      stats.textContent = `${Math.round(q.fps)} fps · ${q.level}${q.auto ? " (auto)" : ""} · ${Math.round(app.particles.count / 1000)}k particles`;
    }
  };

  // Keyboard
  const presets = Object.keys(CAMERA_PRESETS);
  window.addEventListener("keydown", (e) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === " ") {
      e.preventDefault();
      togglePause();
    } else if (k === "l") toggleLens();
    else if (k === "g") toggleGas();
    else if (k === "b") toggleBloom();
    else if (k === "h") toggleLabels();
    else if (k === "r") resetView();
    else if (k === "c") cycleLook();
    else if (k === "s") app.requestScreenshot();
    else if (k === "v" && VideoRecorder.supported) toggleRecord();
    else if (k === "?") toggleInfo();
    else if (/^[1-5]$/.test(k)) {
      camSelect.value = presets[+k - 1];
      app.setCameraPreset(camSelect.value);
    }
  });
}

if (!hasWebGL2()) {
  showError("Your browser or device does not support WebGL 2, which this simulation needs.");
} else {
  try {
    const app = new BlackHoleApp($("blackHoleCanvas"));
    initUI(app);
    app.start();
    window.__blackHole = app; // handy for debugging in the console
  } catch (err) {
    console.error(err);
    showError(`Failed to start the simulation: ${err.message}`);
  }
}
