/**
 * Reusable tiled photographic film grain overlay.
 */

import { createOffscreenCanvas } from "../utils/canvas.js";

export class GrainEffect {
  constructor(size = 160) {
    this.size = size;
    const { canvas, ctx } = createOffscreenCanvas(size, size, false);
    const img = ctx.createImageData(size, size);
    const data = img.data;
    for (let i = 0; i < data.length; i += 4) {
      const v = Math.floor(Math.random() * 255);
      data[i] = v;
      data[i + 1] = v;
      data[i + 2] = v;
      data[i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    this.tileCanvas = canvas;
    this.pattern = null;
    this.frameCounter = 0;
    this.lastOx = 0;
    this.lastOy = 0;
  }

  render(ctx, width, height, alpha, animated = true, jitterInterval = 1) {
    if (!alpha || alpha <= 0.005) return 0;
    if (!this.pattern) {
      this.pattern = ctx.createPattern(this.tileCanvas, "repeat");
    }
    if (!this.pattern) return 0;

    this.frameCounter += 1;
    if (animated && (jitterInterval <= 1 || this.frameCounter % jitterInterval === 0)) {
      this.lastOx = Math.random() * this.size;
      this.lastOy = Math.random() * this.size;
    }

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.globalCompositeOperation = "overlay";
    ctx.translate(this.lastOx, this.lastOy);
    ctx.fillStyle = this.pattern;
    ctx.fillRect(-this.size, -this.size, width + this.size * 2, height + this.size * 2);
    ctx.restore();
    return 1;
  }
}
