import * as THREE from "https://cdn.skypack.dev/three@0.128.0";
import { ParticleSystem } from "./particleSystem.js";

let scene, camera, renderer, particleSystem;
let cameraPivot;
let isDragging = false;
let previousMousePosition = {
  x: 0,
  y: 0,
};
const canvas = document.getElementById("blackHoleCanvas");
let startTime;

export function setupScene() {
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(
    75,
    window.innerWidth / window.innerHeight,
    0.1,
    1000
  );
  renderer = new THREE.WebGLRenderer({
    canvas: canvas,
    antialias: true,
    alpha: true,
  });
  renderer.setSize(window.innerWidth, window.innerHeight);

  cameraPivot = new THREE.Object3D();
  scene.add(cameraPivot);
  cameraPivot.add(camera);

  const blackHoleGeometry = new THREE.SphereGeometry(5, 64, 64);
  const blackHoleMaterial = new THREE.MeshBasicMaterial({
    color: 0x000000,
    transparent: true,
    opacity: 0.95,
  });
  const blackHole = new THREE.Mesh(blackHoleGeometry, blackHoleMaterial);
  scene.add(blackHole);

  particleSystem = new ParticleSystem(30000, scene);
  camera.position.set(0, 15, 45);
  camera.lookAt(0, 0, 0);

  startTime = performance.now();

  window.addEventListener("resize", onResize, false);
  canvas.addEventListener("mousedown", onMouseDown, false);
  canvas.addEventListener("mousemove", onMouseMove, false);
  canvas.addEventListener("mouseup", onMouseUp, false);
}

export function animate() {
  requestAnimationFrame(animate);
  const time = (performance.now() - startTime) * 0.001;
  particleSystem.update(time);
  renderer.render(scene, camera);
}

function onResize() {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
}

function onMouseDown(event) {
  isDragging = true;
  previousMousePosition.x = event.clientX;
  previousMousePosition.y = event.clientY;
}

function onMouseMove(event) {
  if (!isDragging) return;
  const deltaX = event.clientX - previousMousePosition.x;
  const deltaY = event.clientY - previousMousePosition.y;
  const sensitivity = 0.005;

  cameraPivot.rotation.y += deltaX * sensitivity;
  cameraPivot.rotation.x += deltaY * sensitivity;

  const maxTilt = Math.PI / 2 - 0.1;
  cameraPivot.rotation.x = Math.max(
    -maxTilt,
    Math.min(maxTilt, cameraPivot.rotation.x)
  );

  previousMousePosition.x = event.clientX;
  previousMousePosition.y = event.clientY;
}

function onMouseUp() {
  isDragging = false;
}
