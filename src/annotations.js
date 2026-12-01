import * as THREE from "three";

const SVG_NS = "http://www.w3.org/2000/svg";
const B_CRIT = 2.598; // critical impact parameter (3√3/2 Rs): apparent shadow radius

/**
 * Educational overlay: labelled guides for the shadow / photon ring, the event
 * horizon and the ISCO, drawn in an SVG layer positioned from the 3D camera.
 */
export class Annotations {
  constructor(svg) {
    this.svg = svg;
    this.enabled = false;
    this._v = new THREE.Vector3();
    this._up = new THREE.Vector3();
    this._right = new THREE.Vector3();

    this.shadowCircle = this._el("circle", { class: "guide guide-ring" });
    this.horizonCircle = this._el("circle", { class: "guide guide-horizon" });
    this.isco = this._el("polyline", { class: "guide guide-isco" });
    this.labels = {
      ring: this._label("Photon ring · light orbiting at 1.5 Rs"),
      shadow: this._label("Shadow · apparent radius ≈ 2.6 Rs"),
      horizon: this._label("Event horizon · Rs"),
      isco: this._label("ISCO · innermost stable orbit, 3 Rs"),
    };
  }

  _el(tag, attrs) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    this.svg.appendChild(el);
    return el;
  }

  _label(text) {
    const g = this._el("g", { class: "guide-label" });
    const line = document.createElementNS(SVG_NS, "line");
    const t = document.createElementNS(SVG_NS, "text");
    t.textContent = text;
    g.append(line, t);
    return { g, line, t };
  }

  _place(label, ax, ay, tx, ty, anchor) {
    label.line.setAttribute("x1", ax);
    label.line.setAttribute("y1", ay);
    label.line.setAttribute("x2", tx);
    label.line.setAttribute("y2", ty);
    label.t.setAttribute("x", tx + (anchor === "start" ? 6 : -6));
    label.t.setAttribute("y", ty + 4);
    label.t.setAttribute("text-anchor", anchor);
  }

  setEnabled(on) {
    this.enabled = on;
    this.svg.style.display = on ? "block" : "none";
  }

  _toScreen(p, camera, w, h) {
    const v = this._v.copy(p).project(camera);
    return [(v.x * 0.5 + 0.5) * w, (-v.y * 0.5 + 0.5) * h, v.z];
  }

  update(camera, rs, lensing) {
    if (!this.enabled) return;
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.svg.setAttribute("viewBox", `0 0 ${w} ${h}`);

    const [cx, cy] = this._toScreen(new THREE.Vector3(), camera, w, h);
    this._up.setFromMatrixColumn(camera.matrixWorld, 1);
    const radiusAt = (r) => {
      const [, ey] = this._toScreen(this._v.copy(this._up).multiplyScalar(r), camera, w, h);
      return Math.abs(cy - ey);
    };
    const shadowPx = radiusAt((lensing ? B_CRIT : 1) * rs);
    const horizonPx = radiusAt(rs);

    this.shadowCircle.setAttribute("cx", cx);
    this.shadowCircle.setAttribute("cy", cy);
    this.shadowCircle.setAttribute("r", shadowPx);
    this.horizonCircle.setAttribute("cx", cx);
    this.horizonCircle.setAttribute("cy", cy);
    this.horizonCircle.setAttribute("r", horizonPx);

    // ISCO ring in the disk plane (not lensed: a geometric guide).
    const pts = [];
    const p = new THREE.Vector3();
    for (let i = 0; i <= 96; i++) {
      const a = (i / 96) * Math.PI * 2;
      p.set(Math.cos(a) * 3 * rs, 0, Math.sin(a) * 3 * rs);
      const [x, y] = this._toScreen(p, camera, w, h);
      pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
    }
    this.isco.setAttribute("points", pts.join(" "));

    const d = Math.SQRT1_2;
    const pad = Math.max(60, shadowPx * 0.9);
    this._place(
      this.labels.ring,
      cx + shadowPx * d,
      cy - shadowPx * d,
      cx + shadowPx + pad,
      cy - shadowPx - 30,
      "start",
    );
    this._place(
      this.labels.shadow,
      cx - shadowPx * d,
      cy - shadowPx * d,
      cx - shadowPx - pad,
      cy - shadowPx - 30,
      "end",
    );
    this._place(
      this.labels.horizon,
      cx - horizonPx * d,
      cy + horizonPx * d,
      cx - shadowPx - pad,
      cy + shadowPx + 40,
      "end",
    );

    const [ix, iy] = this._toScreen(p.set(3 * rs, 0, 0), camera, w, h);
    this._place(this.labels.isco, ix, iy, ix + pad, iy + shadowPx + 60, "start");
  }
}
