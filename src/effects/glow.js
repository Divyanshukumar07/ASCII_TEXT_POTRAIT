/**
 * Optimized screen-space bloom glow and cached cursor spotlight.
 * Eliminates expensive full-resolution ctx.filter blurs and per-frame radial gradient allocations.
 */

import { createOffscreenCanvas, supportsCanvasFilter } from "../utils/canvas.js";

const SPOT_CANVAS_SIZE = 128;

export class GlowEffect {
  constructor() {
    const a = createOffscreenCanvas(2, 2, false);
    const b = createOffscreenCanvas(2, 2, false);
    this.bloomA = a.canvas;
    this.bloomACtx = a.ctx;
    this.bloomB = b.canvas;
    this.bloomBCtx = b.ctx;
    this.canFilter = supportsCanvasFilter();

    // Cached radial spotlight sprite rebuilt only when style color changes
    const spot = createOffscreenCanvas(SPOT_CANVAS_SIZE, SPOT_CANVAS_SIZE, false);
    this.spotCanvas = spot.canvas;
    this.spotCtx = spot.ctx;
    this.spotColor = "";
  }

  _ensureSpotSprite(color) {
    if (this.spotColor === color) return;
    this.spotColor = color;
    const half = SPOT_CANVAS_SIZE * 0.5;
    const grad = this.spotCtx.createRadialGradient(half, half, 0, half, half, half);
    grad.addColorStop(0, color);
    grad.addColorStop(1, "rgba(0,0,0,0)");
    this.spotCtx.clearRect(0, 0, SPOT_CANVAS_SIZE, SPOT_CANVAS_SIZE);
    this.spotCtx.fillStyle = grad;
    this.spotCtx.fillRect(0, 0, SPOT_CANVAS_SIZE, SPOT_CANVAS_SIZE);
  }

  /**
   * Render pre-baked soft radial cursor spotlight in world coordinates (1 drawImage call).
   */
  renderSpotlight(ctx, mx, my, radius, presence, color) {
    if (presence <= 0.01 || radius <= 1) return;
    this._ensureSpotSprite(color);
    const outerR = radius * 1.35;
    ctx.save();
    ctx.globalAlpha = presence;
    ctx.drawImage(this.spotCanvas, mx - outerR, my - outerR, outerR * 2, outerR * 2);
    ctx.restore();
    return 1;
  }

  /**
   * Two-stage low-resolution bloom pyramid with zero full-screen blur filters.
   * Quality tier controls downscale factor (high: 5, balanced: 6, performance: 8).
   */
  renderBloom(ctx, sourceCanvas, width, height, intensity, style, qualityConfig) {
    const strength = style.glowBaseAlpha * intensity;
    if (strength <= 0.01 || width < 4 || height < 4) return 0;

    const downScale = qualityConfig?.bloomDownscale || 5;
    const aw = Math.max(4, Math.ceil(width / downScale));
    const ah = Math.max(4, Math.ceil(height / downScale));
    const bw = Math.max(2, Math.ceil(aw * 0.5));
    const bh = Math.max(2, Math.ceil(ah * 0.5));

    if (this.bloomA.width !== aw || this.bloomA.height !== ah) {
      this.bloomA.width = aw;
      this.bloomA.height = ah;
    }
    if (this.bloomB.width !== bw || this.bloomB.height !== bh) {
      this.bloomB.width = bw;
      this.bloomB.height = bh;
    }

    // Stage 1: downsample source to 1/5..1/8 res
    this.bloomACtx.clearRect(0, 0, aw, ah);
    this.bloomACtx.imageSmoothingEnabled = true;
    this.bloomACtx.imageSmoothingQuality = "medium";
    this.bloomACtx.drawImage(sourceCanvas, 0, 0, aw, ah);

    // Stage 2: downsample again to tiny buffer (optional tiny blur only on High tier)
    this.bloomBCtx.clearRect(0, 0, bw, bh);
    this.bloomBCtx.imageSmoothingEnabled = true;
    this.bloomBCtx.imageSmoothingQuality = "medium";
    if (this.canFilter && qualityConfig?.allowTinyBloomFilter) {
      this.bloomBCtx.filter = "blur(2px)";
    } else {
      this.bloomBCtx.filter = "none";
    }
    this.bloomBCtx.drawImage(this.bloomA, 0, 0, bw, bh);
    this.bloomBCtx.filter = "none";

    // Stage 3: composite soft bloom pyramid back onto main canvas using hardware bilinear filtering
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.globalAlpha = strength * 0.82;
    ctx.drawImage(this.bloomB, 0, 0, width, height);

    let draws = 3;
    if (style.glowTint && intensity > 0.1) {
      ctx.fillStyle = style.glowTint;
      ctx.globalAlpha = intensity * 0.22;
      ctx.fillRect(0, 0, width, height);
      draws += 1;
    }
    ctx.restore();
    return draws;
  }
}
