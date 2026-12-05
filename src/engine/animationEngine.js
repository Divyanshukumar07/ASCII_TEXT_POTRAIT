/**
 * Frame-rate-independent animation state, pointer smoothing, gaze tracking,
 * blink oscillator, and pre-allocated click ripple pool.
 */

import { clamp, easeOutCubic, hash2, smoothstep } from "../utils/canvas.js";

const MAX_RIPPLES = 12;
const RIPPLE_LIFETIME = 2.4;
const REVEAL_DURATION = 3.2;

export class AnimationEngine {
  constructor() {
    this.elapsed = 0;
    this.lastTimestamp = 0;
    this.reduceMotion =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    this.mouse = {
      x: 0,
      y: 0,
      sx: 0,
      sy: 0,
      active: false,
      presence: 0
    };

    this.gaze = { x: 0, y: 0 };

    // Fixed-size ripple pool avoids object allocation and array churn inside rAF
    this.ripples = Array.from({ length: MAX_RIPPLES }, () => ({
      active: false,
      x: 0,
      y: 0,
      wx: 0,
      wy: 0,
      startT: 0,
      age: 0
    }));
    this.rippleCursor = 0;
  }

  resetClock() {
    this.elapsed = 0;
    this.lastTimestamp = 0;
  }

  skipReveal() {
    this.elapsed = Math.max(this.elapsed, REVEAL_DURATION + 4);
  }

  setPointer(x, y) {
    if (!this.mouse.active && this.mouse.presence < 0.05) {
      this.mouse.sx = x;
      this.mouse.sy = y;
    }
    this.mouse.x = x;
    this.mouse.y = y;
    this.mouse.active = true;
  }

  clearPointer() {
    this.mouse.active = false;
  }

  triggerRipple(x, y) {
    const slot = this.ripples[this.rippleCursor];
    this.rippleCursor = (this.rippleCursor + 1) % MAX_RIPPLES;
    slot.active = true;
    slot.x = x;
    slot.y = y;
    slot.startT = this.elapsed;
    slot.age = 0;
  }

  /**
   * Advance clock and smoothed pointer/gaze states.
   */
  step(nowMs, playing, speed, isCalibrating) {
    if (this.lastTimestamp === 0) {
      this.lastTimestamp = nowMs;
    }
    const rawDt = clamp((nowMs - this.lastTimestamp) / 1000, 0, 0.05);
    this.lastTimestamp = nowMs;

    if (playing) {
      this.elapsed += rawDt * clamp(speed, 0.25, 2.0);
    }

    const dtNorm = clamp(rawDt * 60, 0.1, 2.5);
    const followRate = 1 - Math.pow(1 - 0.16, dtNorm);
    const presenceRate = 1 - Math.pow(1 - 0.08, dtNorm);

    this.mouse.sx += (this.mouse.x - this.mouse.sx) * followRate;
    this.mouse.sy += (this.mouse.y - this.mouse.sy) * followRate;
    this.mouse.presence +=
      ((this.mouse.active ? 1 : 0) - this.mouse.presence) * presenceRate;

    // Expire finished ripples without splicing arrays
    for (let i = 0; i < MAX_RIPPLES; i += 1) {
      const rp = this.ripples[i];
      if (!rp.active) continue;
      rp.age = this.elapsed - rp.startT;
      if (rp.age < 0 || rp.age > RIPPLE_LIFETIME) {
        rp.active = false;
      }
    }

    if (isCalibrating) return 0;
    if (!playing) return 0;
    return this.reduceMotion ? 0.25 : 1;
  }

  /**
   * Natural single & occasional double blink curve (0 = open, 1 = closed).
   */
  getBlinkAmount(t) {
    const period = 4.2;
    const n = Math.floor(t / period);
    const local = t - n * period - hash2(n, 3) * 1.4;
    const pulse = (x) =>
      x > 0 && x < 0.22 ? Math.sin((x / 0.22) * Math.PI) : 0;
    const second = hash2(n, 9) > 0.72 ? pulse(local - 0.3) : 0;
    return Math.max(pulse(local), second);
  }

  /**
   * Compute subtle intro camera pull-back, breathing drift, and gaze offsets.
   */
  computeCameraAndGaze(
    t,
    motion,
    layout,
    face,
    eyes,
    enableCursorEffects,
    enableEyeTracking,
    enableEyeBlink = false
  ) {
    const { cols, rows, cellW, cellH, offsetX, offsetY } = layout;
    const eyeY = eyes.length > 0 ? eyes[0].cy / rows : face.y;
    const intro = easeOutCubic(t / (REVEAL_DURATION + 1.2));

    const fx = offsetX + face.x * cols * cellW;
    const fy = offsetY + (eyeY + (face.y - eyeY) * intro) * rows * cellH;

    const zoom =
      (1 + (1 - intro) * 0.42 * motion) *
      (1 +
        motion *
          0.03 *
          smoothstep(REVEAL_DURATION, REVEAL_DURATION + 4, t) *
          (0.5 - 0.5 * Math.cos(t * 0.18)));

    const driftX = Math.sin(t * 0.22) * 5.5 * motion;
    const driftY = Math.cos(t * 0.17) * 3.8 * motion;
    const breathe = Math.sin(t * 1.25) * motion;

    // Transform pointer into portrait world space
    const mx = (this.mouse.sx - fx - driftX) / zoom + fx;
    const my = (this.mouse.sy - fy - driftY) / zoom + fy;

    for (let i = 0; i < MAX_RIPPLES; i += 1) {
      const rp = this.ripples[i];
      if (!rp.active) continue;
      rp.wx = (rp.x - fx - driftX) / zoom + fx;
      rp.wy = (rp.y - fy - driftY) / zoom + fy;
    }

    if (enableEyeTracking && eyes.length > 0) {
      const eyeMidX =
        offsetX +
        (eyes.reduce((acc, e) => acc + e.cx, 0) / eyes.length) * cellW;
      const eyeMidY = offsetY + eyes[0].cy * cellH;
      const wanderX = Math.sin(t * 0.45) * 0.35 * motion;
      const wanderY = Math.sin(t * 0.32) * 0.18 * motion;
      const pres = enableCursorEffects ? this.mouse.presence : 0;
      const targetX =
        wanderX + (clamp((mx - eyeMidX) / 260, -1, 1) - wanderX) * pres;
      const targetY =
        wanderY + (clamp((my - eyeMidY) / 260, -1, 1) - wanderY) * pres;

      this.gaze.x += (targetX - this.gaze.x) * 0.1;
      this.gaze.y += (targetY - this.gaze.y) * 0.1;
    } else {
      this.gaze.x = 0;
      this.gaze.y = 0;
    }

    return {
      fx,
      fy,
      zoom,
      driftX,
      driftY,
      breathe,
      mx,
      my,
      blink: enableEyeBlink && eyes.length > 0 ? this.getBlinkAmount(t) : 0
    };
  }
}
