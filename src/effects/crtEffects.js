/**
 * 80s Retro CRT post-processing effects:
 * Pure monochrome horizontal scanlines, subtle phosphor flicker, and CRT vignette.
 * Strictly isolated to the 80s Retro CRT style.
 */

import { createOffscreenCanvas } from "../utils/canvas.js";

export class CrtEffects {
  constructor() {
    // 1x4 tileable monochrome scanline pattern (dark scan gap every 4 device/CSS px)
    const { canvas, ctx } = createOffscreenCanvas(2, 4, false);
    ctx.clearRect(0, 0, 2, 4);
    ctx.fillStyle = "rgba(0, 0, 0, 0.42)";
    ctx.fillRect(0, 2, 2, 1);
    ctx.fillStyle = "rgba(0, 0, 0, 0.62)";
    ctx.fillRect(0, 3, 2, 1);
    this.scanTile = canvas;
    this.scanPattern = null;

    // Pre-cached 1x70 CRT phosphor refresh band to avoid per-frame gradient allocations
    const band = createOffscreenCanvas(2, 70, false);
    const bgrad = band.ctx.createLinearGradient(0, 0, 0, 70);
    bgrad.addColorStop(0, "rgba(255, 255, 255, 0)");
    bgrad.addColorStop(0.5, "rgba(255, 255, 255, 0.028)");
    bgrad.addColorStop(1, "rgba(255, 255, 255, 0)");
    band.ctx.fillStyle = bgrad;
    band.ctx.fillRect(0, 0, 2, 70);
    this.bandCanvas = band.canvas;
  }

  /**
   * Subtle high-frequency CRT phosphor brightness modulation (0.96 .. 1.0).
   */
  getFlickerFactor(t, style, motionFactor) {
    if (!style.crt || !style.flickerAmplitude || motionFactor <= 0) return 1;
    const wave =
      Math.sin(t * 53.0) * 0.5 +
      Math.sin(t * 19.7) * 0.3 +
      Math.sin(t * 7.3) * 0.2;
    return 1 - style.flickerAmplitude * motionFactor * (0.5 + 0.5 * wave);
  }

  /**
   * Render pure monochrome scanlines & CRT phosphor sweep line.
   */
  renderScanlines(ctx, width, height, t, enabled, motionFactor) {
    if (!enabled) return;

    if (!this.scanPattern) {
      this.scanPattern = ctx.createPattern(this.scanTile, "repeat");
    }

    if (this.scanPattern) {
      ctx.save();
      ctx.fillStyle = this.scanPattern;
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
    }

    // Very subtle moving monochrome CRT refresh band (uses pre-cached gradient strip)
    if (motionFactor > 0.05) {
      const bandY = ((t * 52) % (height + 120)) - 60;
      ctx.drawImage(this.bandCanvas, 0, bandY - 35, width, 70);
    }
  }
}
