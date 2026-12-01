import { BlackHoleApp } from "./sceneManager.js";

function showError(message) {
  const el = document.getElementById("error");
  el.textContent = message;
  el.hidden = false;
}

function isWebGL2Available() {
  try {
    const canvas = document.createElement("canvas");
    return !!canvas.getContext("webgl2");
  } catch {
    return false;
  }
}

if (!isWebGL2Available()) {
  showError("Your browser or device does not support WebGL 2, which this simulation needs.");
} else {
  try {
    const app = new BlackHoleApp(document.getElementById("blackHoleCanvas"));
    app.start();
  } catch (err) {
    console.error(err);
    showError(`Failed to start the simulation: ${err.message}`);
  }
}
