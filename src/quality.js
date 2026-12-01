/** Render quality presets and an FPS-driven auto-adjuster. */
export const QUALITY_PRESETS = {
  low: { pixelRatio: 0.5, maxPixelRatio: 0.75, steps: 140, stepScale: 0.09 },
  medium: { pixelRatio: 0.75, maxPixelRatio: 1.25, steps: 220, stepScale: 0.065 },
  high: { pixelRatio: 1.0, maxPixelRatio: 2.0, steps: 320, stepScale: 0.045 },
};
const ORDER = ["low", "medium", "high"];

export function presetPixelRatio(name) {
  const p = QUALITY_PRESETS[name];
  return Math.min(window.devicePixelRatio * p.pixelRatio, p.maxPixelRatio);
}

/**
 * Tracks frame time. In auto mode, steps quality down when FPS stays low and
 * back up when there's sustained headroom. Hysteresis + cooldown avoid flapping.
 */
export class FpsMonitor {
  constructor(onChange) {
    this.onChange = onChange;
    this.fps = 60;
    this.auto = true;
    this.level = "medium";
    this._acc = 0;
    this._frames = 0;
    this._low = 0;
    this._high = 0;
    this._cooldown = 3;
  }

  tick(dt) {
    this._acc += dt;
    this._frames += 1;
    if (this._acc < 0.5) return;
    this.fps = this._frames / this._acc;
    const elapsed = this._acc;
    this._acc = 0;
    this._frames = 0;
    if (!this.auto) return;

    this._cooldown -= elapsed;
    if (this._cooldown > 0) return;
    this._low = this.fps < 40 ? this._low + elapsed : 0;
    this._high = this.fps > 57 ? this._high + elapsed : 0;

    const i = ORDER.indexOf(this.level);
    if (this._low > 2 && i > 0) this._set(ORDER[i - 1]);
    else if (this._high > 6 && i < ORDER.length - 1) this._set(ORDER[i + 1]);
  }

  _set(level) {
    this.level = level;
    this._low = 0;
    this._high = 0;
    this._cooldown = 4;
    this.onChange(level);
  }
}
