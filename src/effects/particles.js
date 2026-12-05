/**
 * Ambient floating background particles and cached diagonal studio light beam.
 * Pre-allocates particles, caches the light beam offscreen, and batches particle draws
 * by discrete opacity buckets to minimize Canvas2D state changes.
 */

import { clamp, createOffscreenCanvas, smoothstep } from "../utils/canvas.js";

const MAX_PARTICLES = 56;
const ALPHA_BUCKETS = [0.28, 0.52, 0.76, 1.0];

export class ParticleField {
  constructor() {
    this.motes = Array.from({ length: MAX_PARTICLES }, (_, idx) => ({
      x: Math.random(),
      y: Math.random(),
      speed: 0.25 + Math.random() * 0.85,
      size: 1.0 + Math.random() * 1.4,
      phase: Math.random() * Math.PI * 2,
      bucket: idx & 3
    }));

    this.beamCache = createOffscreenCanvas(2, 2, false);
    this.beamW = 0;
    this.beamH = 0;
    this.lastActiveCount = 0;
  }

  _ensureBeam(width, height) {
    const bw = Math.max(4, Math.round(width * 0.5));
    const bh = Math.max(4, Math.round(height * 0.5));
    if (this.beamW === bw && this.beamH === bh) return;

    this.beamW = bw;
    this.beamH = bh;
    const { canvas, ctx } = this.beamCache;
    canvas.width = bw;
    canvas.height = bh;

    const grad = ctx.createLinearGradient(0, 0, bw * 0.75, bh * 0.9);
    grad.addColorStop(0, "rgba(255, 255, 255, 0.036)");
    grad.addColorStop(0.5, "rgba(255, 255, 255, 0.012)");
    grad.addColorStop(1, "rgba(255, 255, 255, 0)");

    ctx.clearRect(0, 0, bw, bh);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(bw * 0.48, 0);
    ctx.lineTo(bw * 0.92, bh);
    ctx.lineTo(bw * 0.18, bh);
    ctx.closePath();
    ctx.fill();
  }

  /**
   * Render cached beam and batched dust motes capped by quality tier.
   * Returns approximate draw call count.
   */
  render(ctx, width, height, t, motionFactor, style, enabled, maxCount = 56) {
    if (!enabled) {
      this.lastActiveCount = 0;
      return 0;
    }

    const fade = smoothstep(0, 1.4, t);
    const activeCount = clamp(Math.round(maxCount), 0, MAX_PARTICLES);
    this.lastActiveCount = activeCount;

    this._ensureBeam(width, height);

    ctx.save();
    ctx.globalAlpha = fade;
    ctx.drawImage(this.beamCache.canvas, 0, 0, width, height);

    ctx.fillStyle = style.particleColor;
    const tm = t * motionFactor;
    let drawCalls = 1;

    // Draw batched by opacity bucket (at most 4 globalAlpha changes total)
    for (let b = 0; b < 4; b += 1) {
      const bucketAlpha = clamp(fade * ALPHA_BUCKETS[b], 0, 1);
      if (bucketAlpha <= 0.01) continue;
      ctx.globalAlpha = bucketAlpha;

      for (let i = b; i < activeCount; i += 4) {
        const m = this.motes[i];
        const px = ((m.x + tm * 0.005 * m.speed) % 1) * width;
        const py =
          (((m.y - tm * 0.007 * m.speed) % 1 + 1) % 1) * height +
          Math.sin(tm * 0.6 + m.phase) * 6;
        ctx.fillRect(px, py, m.size, m.size);
        drawCalls += 1;
      }
    }

    ctx.restore();
    return drawCalls;
  }
}
