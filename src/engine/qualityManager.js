/**
 * Adaptive rendering quality manager and lightweight performance telemetry.
 * Monitors frame execution & rAF cadence with hysteresis so devices select
 * High, Balanced, or Performance tiers without destroying portrait character density.
 */

import { clamp } from "../utils/canvas.js";

export const QUALITY_TIERS = {
  HIGH: "high",
  BALANCED: "balanced",
  PERFORMANCE: "performance"
};

const TIER_CONFIGS = {
  [QUALITY_TIERS.HIGH]: {
    id: QUALITY_TIERS.HIGH,
    label: "High",
    maxDpr: 1.75,
    maxBackingPixels: 2800000,
    bloomDownscale: 5,
    allowTinyBloomFilter: true,
    particleCap: 56,
    grainInterval: 1,
    allowCursorWaveCells: true
  },
  [QUALITY_TIERS.BALANCED]: {
    id: QUALITY_TIERS.BALANCED,
    label: "Balanced",
    maxDpr: 1.35,
    maxBackingPixels: 1850000,
    bloomDownscale: 6,
    allowTinyBloomFilter: false,
    particleCap: 32,
    grainInterval: 2,
    allowCursorWaveCells: true
  },
  [QUALITY_TIERS.PERFORMANCE]: {
    id: QUALITY_TIERS.PERFORMANCE,
    label: "Performance",
    maxDpr: 1.0,
    maxBackingPixels: 1100000,
    bloomDownscale: 8,
    allowTinyBloomFilter: false,
    particleCap: 16,
    grainInterval: 3,
    allowCursorWaveCells: false
  }
};

export class QualityManager {
  constructor() {
    this.tier = this.detectInitialTier();
    this.emaFrameMs = 8.0;
    this.emaRenderMs = 3.0;
    this.fps = 60;
    this.lastAdaptAt = 0;
    this.lastRafTs = 0;
    this.frameCounter = 0;

    // Telemetry snapshot (updated with zero allocation)
    this.stats = {
      fps: 60,
      avgFrameMs: 0,
      renderedChars: 0,
      drawCalls: 0,
      activeParticles: 0,
      quality: TIER_CONFIGS[this.tier].label,
      mode: "cached"
    };
  }

  detectInitialTier() {
    if (typeof window === "undefined") return QUALITY_TIERS.HIGH;
    const isNarrow = window.innerWidth > 0 && window.innerWidth < 768;
    const cores = typeof navigator !== "undefined" ? navigator.hardwareConcurrency || 8 : 8;
    if (isNarrow || cores <= 4) {
      return QUALITY_TIERS.BALANCED;
    }
    return QUALITY_TIERS.HIGH;
  }

  getConfig() {
    return TIER_CONFIGS[this.tier] || TIER_CONFIGS[QUALITY_TIERS.HIGH];
  }

  getDprLimit(cssWidth, cssHeight) {
    const cfg = this.getConfig();
    const rawDpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
    const capped = Math.min(rawDpr, cfg.maxDpr);
    const area = Math.max(1, cssWidth * cssHeight);
    const maxForArea = Math.sqrt(cfg.maxBackingPixels / area);
    return clamp(Math.min(capped, maxForArea), 1, cfg.maxDpr);
  }

  /**
   * Record frame duration & adjust adaptive quality tier with cooldown hysteresis.
   * Returns true if tier changed and caller should evaluate DPR resize.
   */
  recordFrame(nowMs, renderDurationMs, renderedChars, drawCalls, activeParticles, modeLabel) {
    this.frameCounter += 1;

    if (this.lastRafTs > 0) {
      const interval = clamp(nowMs - this.lastRafTs, 4, 150);
      this.emaFrameMs = this.emaFrameMs * 0.92 + interval * 0.08;
      this.fps = clamp(Math.round(1000 / Math.max(1, this.emaFrameMs)), 1, 240);
    }
    this.lastRafTs = nowMs;

    this.emaRenderMs = this.emaRenderMs * 0.9 + renderDurationMs * 0.1;

    this.stats.fps = this.fps;
    this.stats.avgFrameMs = this.emaRenderMs;
    this.stats.renderedChars = renderedChars;
    this.stats.drawCalls = drawCalls;
    this.stats.activeParticles = activeParticles;
    this.stats.quality = this.getConfig().label;
    this.stats.mode = modeLabel;

    // Evaluate tier adaptation every ~45 frames with 2.2s cooldown
    if (this.frameCounter < 35 || nowMs - this.lastAdaptAt < 2200) {
      return false;
    }

    let nextTier = this.tier;
    if (this.emaFrameMs > 24 || this.emaRenderMs > 16) {
      nextTier =
        this.tier === QUALITY_TIERS.HIGH
          ? QUALITY_TIERS.BALANCED
          : QUALITY_TIERS.PERFORMANCE;
    } else if (this.emaFrameMs < 13 && this.emaRenderMs < 5.5) {
      nextTier =
        this.tier === QUALITY_TIERS.PERFORMANCE
          ? QUALITY_TIERS.BALANCED
          : QUALITY_TIERS.HIGH;
    }

    if (nextTier !== this.tier) {
      this.tier = nextTier;
      this.lastAdaptAt = nowMs;
      this.stats.quality = this.getConfig().label;
      return true;
    }
    return false;
  }
}
