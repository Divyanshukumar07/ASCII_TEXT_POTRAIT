/**
 * High-performance Layered Portrait Renderer.
 * Combines:
 *  - Precomputed static portrait cache (head layer + breathing torso slice cache)
 *  - Reusable GlyphAtlas texture blitting for dynamic hair, eyes, reveal & ripples
 *  - Downsampled multi-stage bloom without full-screen blur filters
 *  - Cached vignette and diagonal light beam
 *  - Adaptive rendering quality & idle/visibility pause
 */

import {
  DEFAULT_FACE_SETTINGS,
  DEFAULT_PORTRAIT_TEXT,
  MOSAIC_POSITIONS
} from "../config/defaults.js";
import { CrtEffects } from "../effects/crtEffects.js";
import { DecorationEngine } from "../effects/decorations.js";
import { GlowEffect } from "../effects/glow.js";
import { GrainEffect } from "../effects/grain.js";
import { ParticleField } from "../effects/particles.js";
import { applyStyleToCells, getStyleById } from "../styles/registry.js";
import {
  clamp,
  createOffscreenCanvas,
  smoothstep
} from "../utils/canvas.js";
import { isWhitespaceGrapheme, parsePortraitText } from "../utils/unicode.js";
import { AnimationEngine } from "./animationEngine.js";
import { distributeCharacters } from "./characterDistributor.js";
import { EmojiMosaic } from "./emojiMosaic.js";
import { processPortraitImage } from "./imageProcessor.js";
import { QualityManager } from "./qualityManager.js";
import { STUDIO_FONT_FAMILY, TextRenderer } from "./textRenderer.js";

const FALLBACK_SCRAMBLE = ["*", "+", ":", "·", "/", "0", "1", "•"];
const TORSO_BREATH_SLICES = 14;
const TIER_SCALES = [0.82, 1.0, 1.14];
const ADAPTIVE_SCALES = [0.90, 1.0, 1.08];

export class PortraitRenderer {
  constructor(canvas, initialSettings) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d", { alpha: false });
    this.settings = initialSettings;

    this.textRenderer = new TextRenderer();
    this.animation = new AnimationEngine();
    this.quality = new QualityManager();
    this.glowEffect = new GlowEffect();
    this.grainEffect = new GrainEffect();
    this.crtEffects = new CrtEffects();
    this.particles = new ParticleField();
    this.decorations = new DecorationEngine();
    this.emojiMosaic = new EmojiMosaic(STUDIO_FONT_FAMILY);

    this.stageW = 800;
    this.stageH = 600;
    this.dpr = 1;

    this.imageData = null;
    this.faceSettings = structuredCloneCompat(DEFAULT_FACE_SETTINGS);
    this.parsedText = parsePortraitText(this.settings.text, DEFAULT_PORTRAIT_TEXT);
    this.glyphAspect = this.textRenderer.computeRecommendedAspect(
      this.parsedText.uniqueGlyphs
    );
    this.scramblePool = this.buildScramblePool(this.parsedText);
    this.scrambleTiles = [];

    this.portrait = null;
    this.activeStyle = getStyleById(this.settings.style);
    this.calibrating = false;
    this.calibrationPoints = [];
    this.calibrationPreview = null;
    this.showDebugOverlay = false;

    // Partitioned cell lists for layered rendering
    this.staticHeadCells = [];
    this.torsoCells = [];
    this.hairCells = [];
    this.eyeCells = [];
    this.visibleCells = [];
    this.shimmerCells = [];
    this.maxRevealTime = 0;

    // Cached offscreen static portrait layers (Layer 1 & Layer 2a)
    this.staticHeadLayer = createOffscreenCanvas(2, 2, false);
    this.torsoLayer = createOffscreenCanvas(2, 2, false);
    this.compositeLayer = createOffscreenCanvas(2, 2, false);
    this.layerScale = 1;
    this.torsoSlices = [];

    // Cached vignette overlay & reusable low-res bilinear fidelity underlay buffer
    this.vignetteLayer = createOffscreenCanvas(2, 2, false);
    this.vignetteKey = "";
    this.underlayLayer = createOffscreenCanvas(2, 2, true);

    // Pre-allocated glow overlay buffers for dynamic ripples
    this.glowCapacity = 0;
    this.glowIdx = new Int32Array(0);
    this.glowX = new Float32Array(0);
    this.glowY = new Float32Array(0);
    this.glowAlpha = new Float32Array(0);
    this.glowScale = new Float32Array(0);

    this.rafId = null;
    this.disposed = false;
    this.hidden = false;
    this.dirty = true;
    this.onStatsUpdate = null;
  }

  markDirty() {
    this.dirty = true;
  }

  start() {
    if (this.rafId !== null || this.hidden || this.disposed) return;
    if (typeof requestAnimationFrame !== "function") return;
    const tick = (now) => {
      if (this.disposed || this.hidden) {
        this.rafId = null;
        return;
      }
      this.renderFrame(now);
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  setVisibilityHidden(isHidden) {
    this.hidden = Boolean(isHidden);
    if (this.hidden) {
      if (this.rafId !== null) {
        if (typeof cancelAnimationFrame === "function") {
          cancelAnimationFrame(this.rafId);
        }
        this.rafId = null;
      }
    } else if (!this.disposed) {
      this.animation.lastTimestamp = 0;
      this.dirty = true;
      this.start();
    }
  }

  dispose() {
    this.disposed = true;
    if (this.rafId !== null) {
      if (typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(this.rafId);
      }
      this.rafId = null;
    }
  }

  resize(width, height) {
    const w = Math.max(100, Math.floor(width));
    const h = Math.max(100, Math.floor(height));
    const dpr = this.quality.getDprLimit(w, h);
    const sizeChanged = w !== this.stageW || h !== this.stageH || dpr !== this.dpr;

    this.stageW = w;
    this.stageH = h;
    this.dpr = dpr;

    const backingW = Math.round(w * dpr);
    const backingH = Math.round(h * dpr);
    if (this.canvas.width !== backingW || this.canvas.height !== backingH) {
      this.canvas.width = backingW;
      this.canvas.height = backingH;
      this.canvas.style.width = `${w}px`;
      this.canvas.style.height = `${h}px`;
    }

    if (sizeChanged && this.imageData) {
      this.rebuildPortraitPipeline();
    }
    this.dirty = true;
  }

  _syncBackingDpr() {
    const targetDpr = this.quality.getDprLimit(this.stageW, this.stageH);
    if (Math.abs(targetDpr - this.dpr) < 0.05) return;
    this.dpr = targetDpr;
    this.canvas.width = Math.round(this.stageW * targetDpr);
    this.canvas.height = Math.round(this.stageH * targetDpr);
    this.dirty = true;
  }

  setImage(imageResult, replayReveal = true) {
    this.imageData = imageResult;
    if (imageResult?.presetCalibration) {
      this.faceSettings = structuredCloneCompat(imageResult.presetCalibration);
    } else {
      this.faceSettings = structuredCloneCompat(DEFAULT_FACE_SETTINGS);
    }
    this.calibrating = false;
    this.rebuildPortraitPipeline();
    if (replayReveal) {
      this.animation.resetClock();
    }
    this.dirty = true;
  }

  clearImage() {
    this.imageData = null;
    this.portrait = null;
    this.staticHeadCells = [];
    this.torsoCells = [];
    this.hairCells = [];
    this.eyeCells = [];
    this.visibleCells = [];
    this.shimmerCells = [];
    this.decorations.clear();
    this.emojiMosaic.clear();
    this.calibrating = false;
    this.calibrationPoints = [];
    this.calibrationPreview = null;
    this.faceSettings = structuredCloneCompat(DEFAULT_FACE_SETTINGS);
    this.dirty = true;
  }

  hasImage() {
    return Boolean(this.imageData && this.portrait);
  }

  isCalibrated() {
    return Boolean(this.faceSettings?.calibrated);
  }

  replayReveal() {
    this.animation.resetClock();
    this.dirty = true;
  }

  setCalibration(faceSettings) {
    this.faceSettings = {
      ...this.faceSettings,
      ...faceSettings,
      calibrated: true
    };
    this.calibrating = false;
    this.calibrationPoints = [];
    this.calibrationPreview = null;
    this.rebuildPortraitPipeline();
    this.animation.skipReveal();
    this.dirty = true;
  }

  resetCalibration() {
    this.faceSettings = structuredCloneCompat(DEFAULT_FACE_SETTINGS);
    this.calibrationPoints = [];
    this.calibrationPreview = null;
    if (this.settings.effects) {
      this.settings.effects.eyeBlink = false;
      this.settings.effects.eyeTracking = false;
    }
    this.rebuildPortraitPipeline();
    this.dirty = true;
  }

  setCalibrationPreview(points, previewRegions = null) {
    this.calibrationPoints = points ? [...points] : [];
    this.calibrationPreview = previewRegions;
    this.dirty = true;
  }

  setCalibrating(active) {
    this.calibrating = active;
    if (active) {
      this.animation.skipReveal();
    } else {
      this.calibrationPoints = [];
      this.calibrationPreview = null;
    }
    this.dirty = true;
  }

  updateText(rawText) {
    this.settings.text = rawText;
    this.parsedText = parsePortraitText(rawText, DEFAULT_PORTRAIT_TEXT);
    this.scramblePool = this.buildScramblePool(this.parsedText);
    const nextAspect = this.textRenderer.computeRecommendedAspect(
      this.parsedText.uniqueGlyphs
    );
    const aspectDelta = Math.abs(nextAspect - this.glyphAspect);
    this.glyphAspect = nextAspect;

    if (!this.portrait) {
      this.dirty = true;
      return;
    }

    if (aspectDelta > 0.06) {
      this.rebuildPortraitPipeline();
    } else {
      this.redistributeAndStyle();
    }
    this.dirty = true;
  }

  setStyle(styleId) {
    this.settings.style = styleId;
    this.activeStyle = getStyleById(styleId);
    if (this.portrait) {
      applyStyleToCells(
        this.portrait.cells,
        this.activeStyle,
        this.portrait.layout.cols,
        this.portrait.layout.rows,
        this.textRenderer
      );
      this.rebuildLayerCaches();
    }
    this.dirty = true;
  }

  setDistributionMode(mode) {
    this.settings.distributionMode = mode;
    if (this.portrait) {
      this.redistributeAndStyle();
    }
    this.dirty = true;
  }

  updateImageSettings(partial) {
    Object.assign(this.settings, partial);
    if (this.imageData) {
      this.rebuildPortraitPipeline();
    }
    this.dirty = true;
  }

  updateAnimationSettings(partial) {
    if (partial.effects) {
      Object.assign(this.settings.effects, partial.effects);
    }
    const { effects: _ignored, ...rest } = partial;
    Object.assign(this.settings, rest);
    this.dirty = true;
  }

  updateCompositionSettings(partial) {
    const needsPipelineRebuild =
      (partial.portraitQuality !== undefined &&
        partial.portraitQuality !== this.settings.portraitQuality) ||
      (partial.mosaicEnabled !== undefined &&
        partial.mosaicEnabled !== this.settings.mosaicEnabled) ||
      (partial.mosaicPosition !== undefined &&
        partial.mosaicPosition !== this.settings.mosaicPosition);

    const needsRedistribute = partial.distributionIntensity !== undefined;

    const needsDecorationRebuild =
      (partial.decorationDensity !== undefined &&
        partial.decorationDensity !== this.settings.decorationDensity) ||
      (partial.decorationSize !== undefined &&
        partial.decorationSize !== this.settings.decorationSize);

    const needsMosaicRebuild =
      partial.mosaicEmoji !== undefined ||
      partial.mosaicShape !== undefined ||
      partial.mosaicSize !== undefined ||
      partial.mosaicDensity !== undefined ||
      partial.mosaicCustomX !== undefined ||
      partial.mosaicCustomY !== undefined;

    Object.assign(this.settings, partial);

    if (needsPipelineRebuild && this.imageData) {
      this.rebuildPortraitPipeline();
    } else if (needsRedistribute && this.portrait) {
      this.redistributeAndStyle();
    } else {
      if (needsDecorationRebuild && this.portrait) {
        this.rebuildDecorations();
      }
      if (needsMosaicRebuild && this.portrait) {
        this.rebuildMosaic();
      }
    }
    this.dirty = true;
  }

  rebuildDecorations() {
    if (!this.portrait) return;
    this.decorations.rebuild({
      decorations: this.parsedText.decorations,
      layout: this.portrait.layout,
      stageW: this.stageW,
      stageH: this.stageH,
      activeFace: this.portrait.activeFace,
      style: this.activeStyle,
      atlas: this.textRenderer.atlas,
      density: this.settings.decorationDensity,
      sizeScale: this.settings.decorationSize
    });
  }

  rebuildMosaic() {
    if (!this.portrait) return;
    this.emojiMosaic.rebuild({
      parsedText: this.parsedText,
      settings: this.settings,
      layout: this.portrait.layout,
      stageW: this.stageW,
      stageH: this.stageH,
      activeFace: this.portrait.activeFace,
      style: this.activeStyle,
      atlas: this.textRenderer.atlas
    });
  }

  _getReserveTopRatio() {
    if (
      this.settings.mosaicEnabled &&
      (this.settings.mosaicPosition || MOSAIC_POSITIONS.UPPER_LEFT) === MOSAIC_POSITIONS.ABOVE
    ) {
      return this.stageW < 640 ? 0.19 : 0.21;
    }
    return 0;
  }

  rebuildPortraitPipeline() {
    if (!this.imageData) return;

    this.portrait = processPortraitImage({
      imageSource: this.imageData.source,
      imageWidth: this.imageData.width,
      imageHeight: this.imageData.height,
      stageW: this.stageW,
      stageH: this.stageH,
      settings: this.settings,
      faceSettings: this.faceSettings,
      glyphAspect: this.glyphAspect,
      reserveTopRatio: this._getReserveTopRatio()
    });

    this.ensureGlowCapacity(this.portrait.cells.length);
    this.redistributeAndStyle();
  }

  redistributeAndStyle() {
    if (!this.portrait) return;
    distributeCharacters({
      grid: this.portrait.grid,
      cells: this.portrait.cells,
      rows: this.portrait.layout.rows,
      cols: this.portrait.layout.cols,
      parsedText: this.parsedText,
      textRenderer: this.textRenderer,
      mode: this.settings.distributionMode,
      density: this.settings.density,
      distributionIntensity: this.settings.distributionIntensity,
      qualityPreset: this.settings.portraitQuality
    });
    applyStyleToCells(
      this.portrait.cells,
      this.activeStyle,
      this.portrait.layout.cols,
      this.portrait.layout.rows,
      this.textRenderer
    );
    this.rebuildLayerCaches();
  }

  /**
   * Partition cells, bind GlyphAtlas tiles, and pre-bake Static Head & Breathing Torso canvases.
   */
  rebuildLayerCaches() {
    if (!this.portrait) return;

    if (this.textRenderer.atlas.tileCount > 1200) {
      this.textRenderer.atlas.clear();
    }

    const { layout, cells } = this.portrait;
    const { cellW, cellH, portraitW, portraitH, offsetX, offsetY } = layout;
    const style = this.activeStyle;

    this.staticHeadCells = [];
    this.torsoCells = [];
    this.hairCells = [];
    this.eyeCells = [];
    this.visibleCells = [];
    this.shimmerCells = [];
    let maxDelay = 0;

    const useUnderlay = (style.fidelityUnderlayAlpha || 0) > 0;
    const headUnderlayCells = useUnderlay ? [] : null;
    const torsoUnderlayCells = useUnderlay ? [] : null;

    for (let i = 0; i < cells.length; i += 1) {
      const cell = cells[i];
      if (cell.delay > maxDelay) maxDelay = cell.delay;

      if (useUnderlay) {
        if (cell.lower > 0) {
          torsoUnderlayCells.push(cell);
        } else {
          headUnderlayCells.push(cell);
        }
      }

      const isSpace = isWhitespaceGrapheme(cell.glyph);
      if (!isSpace) {
        this.textRenderer.bindCellAtlasTile(cell, style);
        this.visibleCells.push(cell);
        if (i % 16 === 0) {
          this.shimmerCells.push(cell);
        }
      } else {
        cell.atlasTile = null;
      }

      if (cell.eye) {
        this.eyeCells.push(cell);
      } else if (cell.hair > 0) {
        if (!isSpace) this.hairCells.push(cell);
      } else if (!isSpace) {
        if (cell.lower > 0) {
          this.torsoCells.push(cell);
        } else {
          this.staticHeadCells.push(cell);
        }
      }
    }

    this.maxRevealTime = maxDelay + 0.7;

    // Pre-cache scramble tiles for fast reveal playback
    this.scrambleTiles = [];
    const scrambleColor = style.glowOverlayColor || "#ffffff";
    for (let i = 0; i < this.scramblePool.length; i += 1) {
      const tile = this.textRenderer.atlas.getTile(
        this.scramblePool[i],
        false,
        style.emojiMode === "mono" ? "mono" : "native",
        scrambleColor,
        false
      );
      this.scrambleTiles.push(tile);
    }

    // Bake high-DPI Static Head Layer & Breathing Torso Layer
    this.layerScale = clamp(this.dpr * 1.15, 1.25, 2.0);
    const layerW = Math.max(4, Math.ceil(portraitW * this.layerScale));
    const layerH = Math.max(4, Math.ceil(portraitH * this.layerScale));

    this._bakeCellLayer(
      this.staticHeadLayer,
      this.staticHeadCells,
      layerW,
      layerH,
      offsetX,
      offsetY,
      cellW,
      cellH,
      headUnderlayCells
    );

    this._bakeCellLayer(
      this.torsoLayer,
      this.torsoCells,
      layerW,
      layerH,
      offsetX,
      offsetY,
      cellW,
      cellH,
      torsoUnderlayCells
    );

    if (
      this.compositeLayer.canvas.width !== layerW ||
      this.compositeLayer.canvas.height !== layerH
    ) {
      this.compositeLayer.canvas.width = layerW;
      this.compositeLayer.canvas.height = layerH;
    }

    // Precompute torso slice coordinates for breathing strip blits (with 1-cell top margin so top row never clips)
    this.torsoSlices = [];
    const splitY = Math.max(0, portraitH * 0.45 - cellH);
    const spanY = Math.max(2, portraitH - splitY);
    const sliceH = spanY / TORSO_BREATH_SLICES;

    for (let s = 0; s < TORSO_BREATH_SLICES; s += 1) {
      const dy = splitY + s * sliceH;
      const midNorm = (dy + sliceH * 0.5) / portraitH;
      const lower = smoothstep(0.45, 1, midNorm);
      this.torsoSlices.push({
        sy: dy * this.layerScale,
        sh: sliceH * this.layerScale,
        dy,
        dh: sliceH + 0.6, // slight subpixel overlap avoids hairline seams during breathing
        lower
      });
    }

    this.rebuildDecorations();
    this.rebuildMosaic();
  }

  _drawFidelityUnderlay(ctx, cellList, drawX, drawY, portraitW, portraitH, cols, rows, style) {
    const maxUnderlayAlpha = style.fidelityUnderlayAlpha || 0;
    if (
      maxUnderlayAlpha <= 0 ||
      !cellList ||
      cellList.length === 0 ||
      cols <= 0 ||
      rows <= 0
    ) {
      return;
    }

    const { canvas: uCanvas, ctx: uCtx } = this.underlayLayer;
    if (uCanvas.width !== cols || uCanvas.height !== rows) {
      uCanvas.width = cols;
      uCanvas.height = rows;
    }
    const imgData = uCtx.createImageData(cols, rows);
    const data = imgData.data;

    for (let i = 0; i < cellList.length; i += 1) {
      const cell = cellList[i];
      if (cell.c < 0 || cell.r < 0 || cell.c >= cols || cell.r >= rows) continue;
      const tone = clamp(cell.styleTone ?? cell.lum ?? 0, 0, 1);
      if (tone < 0.16) continue;

      const alpha = clamp(
        cell.fade * maxUnderlayAlpha * Math.pow(tone, 1.35),
        0,
        0.25
      );
      if (alpha <= 0.008) continue;

      const p = (cell.r * cols + cell.c) * 4;
      if (style.tintedUnderlay && cell.underlayR !== undefined) {
        data[p] = cell.underlayR;
        data[p + 1] = cell.underlayG;
        data[p + 2] = cell.underlayB;
      } else {
        const lumByte = clamp(Math.round(tone * 255), 0, 255);
        data[p] = lumByte;
        data[p + 1] = lumByte;
        data[p + 2] = lumByte;
      }
      data[p + 3] = clamp(Math.round(alpha * 255), 0, 255);
    }

    uCtx.putImageData(imgData, 0, 0);
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(uCanvas, drawX, drawY, portraitW, portraitH);
    ctx.restore();
  }

  _bakeCellLayer(
    layerObj,
    cellList,
    layerW,
    layerH,
    offsetX,
    offsetY,
    cellW,
    cellH,
    underlayCells = null
  ) {
    const { canvas, ctx } = layerObj;
    canvas.width = layerW;
    canvas.height = layerH;
    ctx.setTransform(this.layerScale, 0, 0, this.layerScale, 0, 0);
    ctx.clearRect(0, 0, layerW / this.layerScale, layerH / this.layerScale);

    const style = this.activeStyle;
    if (underlayCells && (style.fidelityUnderlayAlpha || 0) > 0 && this.portrait) {
      const { portraitW, portraitH, cols, rows } = this.portrait.layout;
      this._drawFidelityUnderlay(
        ctx,
        underlayCells,
        0,
        0,
        portraitW,
        portraitH,
        cols,
        rows,
        style
      );
    }

    if (cellList.length === 0) return;

    const baseFontSize = clamp(cellH * 1.02, 5, 36);
    const adaptive = Boolean(style.usesAdaptiveGlyphs);
    const scales = adaptive ? ADAPTIVE_SCALES : TIER_SCALES;
    const lightFonts = adaptive
      ? scales.map((s) => `300 ${(baseFontSize * s).toFixed(2)}px ${STUDIO_FONT_FAMILY}`)
      : null;
    const regularFonts = scales.map(
      (s) => `500 ${(baseFontSize * s).toFixed(2)}px ${STUDIO_FONT_FAMILY}`
    );
    const boldFonts = scales.map(
      (s) => `700 ${(baseFontSize * s).toFixed(2)}px ${STUDIO_FONT_FAMILY}`
    );

    ctx.textBaseline = "middle";
    ctx.textAlign = "center";

    let lastFont = "";
    let lastFill = "";
    let lastAlpha = -1;

    for (let i = 0; i < cellList.length; i += 1) {
      const cell = cellList[i];
      let targetFont;
      let cellScale;
      if (adaptive) {
        const tIdx = cell.styleTierIdx ?? 1;
        const w = cell.styleWeight || 500;
        targetFont =
          w <= 350 ? lightFonts[tIdx] : w >= 650 ? boldFonts[tIdx] : regularFonts[tIdx];
        cellScale = cell.styleScale ?? 1;
      } else {
        targetFont = cell.isBold
          ? boldFonts[cell.tierIdx]
          : regularFonts[cell.tierIdx];
        cellScale = cell.tierScale;
      }

      if (targetFont !== lastFont) {
        ctx.font = targetFont;
        lastFont = targetFont;
      }
      if (cell.styleColor !== lastFill) {
        ctx.fillStyle = cell.styleColor;
        lastFill = cell.styleColor;
      }
      if (Math.abs(cell.styleAlpha - lastAlpha) > 0.015) {
        ctx.globalAlpha = clamp(cell.styleAlpha, 0, 1);
        lastAlpha = cell.styleAlpha;
      }

      this.textRenderer.drawCellGlyph(
        ctx,
        cell.glyph,
        cell.x - offsetX,
        cell.y - offsetY,
        cellW,
        cellH,
        baseFontSize,
        cellScale,
        style.emojiMode,
        cell.styleTintHex,
        cell.isColorEmoji,
        cell.widthRatio
      );
    }
    ctx.globalAlpha = 1;
  }

  _ensureVignetteCache(W, H, vignetteAlpha) {
    const key = `${W}|${H}|${vignetteAlpha}`;
    if (this.vignetteKey === key) return;
    this.vignetteKey = key;

    const vw = Math.max(4, Math.round(W * 0.5));
    const vh = Math.max(4, Math.round(H * 0.5));
    const { canvas, ctx } = this.vignetteLayer;
    canvas.width = vw;
    canvas.height = vh;

    const cx = vw * 0.5;
    const cy = vh * 0.5;
    const vig = ctx.createRadialGradient(
      cx,
      cy,
      Math.min(vw, vh) * 0.32,
      cx,
      cy,
      Math.max(vw, vh) * 0.72
    );
    vig.addColorStop(0, "rgba(0,0,0,0)");
    vig.addColorStop(1, `rgba(0,0,0,${vignetteAlpha})`);
    ctx.clearRect(0, 0, vw, vh);
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, vw, vh);
  }

  ensureGlowCapacity(count) {
    if (count <= this.glowCapacity) return;
    this.glowCapacity = count;
    this.glowIdx = new Int32Array(count);
    this.glowX = new Float32Array(count);
    this.glowY = new Float32Array(count);
    this.glowAlpha = new Float32Array(count);
    this.glowScale = new Float32Array(count);
  }

  buildScramblePool(parsedText) {
    const out = [];
    for (const g of parsedText.uniqueGlyphs) {
      if (!isWhitespaceGrapheme(g)) out.push(g);
    }
    for (const f of FALLBACK_SCRAMBLE) {
      out.push(f);
    }
    return out;
  }

  screenToPhotoNormalized(sx, sy) {
    if (!this.portrait) return null;
    const { offsetX, offsetY, portraitW, portraitH } = this.portrait.layout;
    return [
      clamp((sx - offsetX) / portraitW, 0, 1),
      clamp((sy - offsetY) / portraitH, 0, 1)
    ];
  }

  /**
   * Render one animation frame onto the primary canvas.
   */
  renderFrame(nowMs) {
    const motion = this.animation.step(
      nowMs,
      this.settings.playing,
      this.settings.animationSpeed,
      this.calibrating
    );

    const hasActiveRipples = this._hasActiveClickRipples();
    const pointerIdle = this.animation.mouse.presence < 0.005;

    // Skip redundant full redraws when paused, settled, and pointer is idle
    if (!this.settings.playing && !this.dirty && !hasActiveRipples && pointerIdle) {
      return;
    }
    this.dirty = false;

    const frameStart = performance.now();
    const ctx = this.ctx;
    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    const metrics = this.drawScene(ctx, this.canvas, this.stageW, this.stageH, motion, false);

    ctx.restore();
    const renderDurationMs = performance.now() - frameStart;

    const tierChanged = this.quality.recordFrame(
      nowMs,
      renderDurationMs,
      metrics.renderedChars,
      metrics.drawCalls,
      this.particles.lastActiveCount,
      metrics.modeLabel
    );

    if (tierChanged) {
      this._syncBackingDpr();
    }
    if (this.onStatsUpdate) {
      this.onStatsUpdate(this.quality.stats);
    }
  }

  _hasActiveClickRipples() {
    const ripples = this.animation.ripples;
    for (let i = 0; i < ripples.length; i += 1) {
      if (ripples[i].active) return true;
    }
    return false;
  }

  renderExportCanvas(targetMaxDim = 1800) {
    if (!this.portrait) return null;
    const scale = clamp(
      targetMaxDim / Math.max(this.stageW, this.stageH),
      1,
      2.75
    );
    const exportW = Math.round(this.stageW * scale);
    const exportH = Math.round(this.stageH * scale);

    const { canvas: expCanvas, ctx: expCtx } = createOffscreenCanvas(
      exportW,
      exportH,
      false
    );

    expCtx.save();
    expCtx.setTransform(scale, 0, 0, scale, 0, 0);
    this.drawScene(expCtx, expCanvas, this.stageW, this.stageH, 0, true);
    expCtx.restore();

    return expCanvas;
  }

  /**
   * Core layered scene renderer shared by live rAF playback and crisp PNG export.
   */
  drawScene(ctx, targetCanvas, W, H, motion, isExport) {
    const style = this.activeStyle;
    const t = this.animation.elapsed;
    const fxSettings = this.settings.effects;
    const qualityCfg = this.quality.getConfig();
    let drawCalls = 0;
    let renderedChars = 0;

    // 1. Background fill
    ctx.fillStyle = style.background;
    ctx.fillRect(0, 0, W, H);
    drawCalls += 1;

    // 2. Layer 4: Ambient particles & cached light beam
    drawCalls += this.particles.render(
      ctx,
      W,
      H,
      t,
      motion || (this.settings.playing ? 0.5 : 0),
      style,
      fxSettings.particles,
      isExport ? 56 : qualityCfg.particleCap
    );

    if (!this.portrait) {
      return { drawCalls, renderedChars, modeLabel: "idle" };
    }

    const { layout, grid, eyes, activeFace, wind, calibrated } = this.portrait;
    const { cols, rows, cellW, cellH, portraitW, portraitH, offsetX, offsetY } = layout;

    const activeEyeTracking = Boolean(calibrated && fxSettings.eyeTracking);
    const activeEyeBlink = Boolean(calibrated && fxSettings.eyeBlink);

    const cam = this.animation.computeCameraAndGaze(
      t,
      motion,
      layout,
      activeFace,
      eyes,
      fxSettings.cursorEffects && !isExport,
      activeEyeTracking,
      activeEyeBlink
    );

    const flicker =
      !isExport && style.crt
        ? this.crtEffects.getFlickerFactor(t, style, motion)
        : 1;

    ctx.save();
    if (!this.calibrating && !isExport) {
      ctx.translate(cam.fx + cam.driftX, cam.fy + cam.driftY);
      ctx.scale(cam.zoom, cam.zoom);
      ctx.translate(-cam.fx, -cam.fy);
    }

    // Layer 5a: Cached Cursor Spotlight
    const cursorPres =
      fxSettings.cursorEffects && !isExport ? this.animation.mouse.presence : 0;
    const spotRadius = Math.max(95, H * 0.17) / cam.zoom;
    if (cursorPres > 0.01) {
      drawCalls +=
        this.glowEffect.renderSpotlight(
          ctx,
          cam.mx,
          cam.my,
          spotRadius,
          cursorPres,
          style.spotlightColor
        ) || 0;
    }

    const baseFontSize = clamp(cellH * 1.02, 5, 36);
    const activeMotion = fxSettings.breathingAndHair ? motion : 0;
    const chestX = offsetX + cols * cellW * 0.5;
    const settled = isExport || t >= this.maxRevealTime;
    const hasClickRipples = !isExport && fxSettings.cursorEffects && this._hasActiveClickRipples();
    const cursorOverPortrait =
      cursorPres > 0.01 &&
      qualityCfg.allowCursorWaveCells &&
      motion > 0 &&
      cam.mx >= offsetX - spotRadius &&
      cam.mx <= offsetX + portraitW + spotRadius &&
      cam.my >= offsetY - spotRadius &&
      cam.my <= offsetY + portraitH + spotRadius;

    let modeLabel = "cached-layers";

    if (isExport) {
      // Exact 24-bit full-resolution crisp render for PNG export
      const res = this._drawExactExportCells(
        ctx,
        baseFontSize,
        cellW,
        cellH,
        cam,
        style,
        activeEyeTracking,
        activeEyeBlink
      );
      drawCalls += res.drawCalls;
      renderedChars += res.renderedChars;
      modeLabel = "export";
    } else if (settled && !hasClickRipples) {
      // Compute localized cursor grid region if hovering over portrait
      let useLocalPatch = false;
      let c0 = 0;
      let c1 = -1;
      let r0 = 0;
      let r1 = -1;

      if (cursorOverPortrait) {
        c0 = clamp(Math.floor((cam.mx - spotRadius - offsetX) / cellW), 0, cols - 1);
        c1 = clamp(Math.ceil((cam.mx + spotRadius - offsetX) / cellW), 0, cols - 1);
        r0 = clamp(Math.floor((cam.my - spotRadius - offsetY) / cellH), 0, rows - 1);
        r1 = clamp(Math.ceil((cam.my + spotRadius - offsetY) / cellH), 0, rows - 1);
        const patchCount = Math.max(0, (c1 - c0 + 1) * (r1 - r0 + 1));
        useLocalPatch = patchCount > 0 && patchCount < cols * rows * 0.45;
      }

      if (!cursorOverPortrait || useLocalPatch) {
        // FAST LAYERED PATH (also supports localized cursor ripple patch!):
        if (useLocalPatch) {
          modeLabel = "cached-local-ripple";
          const comp = this.compositeLayer;
          const cctx = comp.ctx;
          cctx.setTransform(this.layerScale, 0, 0, this.layerScale, 0, 0);
          cctx.clearRect(0, 0, portraitW, portraitH);

          if (this.staticHeadCells.length > 0) {
            cctx.drawImage(this.staticHeadLayer.canvas, 0, 0, portraitW, portraitH);
            drawCalls += 1;
          }
          if (this.torsoCells.length > 0) {
            if (activeMotion > 0) {
              const swayBase = Math.sin(t * 0.55) * 1.4 * activeMotion;
              for (let s = 0; s < this.torsoSlices.length; s += 1) {
                const sl = this.torsoSlices[s];
                const lower = sl.lower;
                const dy = sl.dy - cam.breathe * 3.0 * lower;
                const scaleX = 1 + 0.006 * cam.breathe * lower;
                const sliceW = portraitW * scaleX;
                const dx = portraitW * 0.5 - sliceW * 0.5 + swayBase * lower;
                cctx.drawImage(
                  this.torsoLayer.canvas,
                  0,
                  sl.sy,
                  this.torsoLayer.canvas.width,
                  sl.sh,
                  dx,
                  dy,
                  sliceW,
                  sl.dh
                );
                drawCalls += 1;
              }
            } else {
              cctx.drawImage(this.torsoLayer.canvas, 0, 0, portraitW, portraitH);
              drawCalls += 1;
            }
          }

          // Clear exact cell-aligned local patch on compositeLayer to avoid double-drawing
          const patchLower = smoothstep(0.45, 1, r0 / Math.max(1, rows));
          const patchDy = activeMotion > 0 ? -cam.breathe * 3.0 * patchLower : 0;
          const patchDx = activeMotion > 0 ? Math.sin(t * 0.55) * 1.4 * patchLower * activeMotion : 0;
          cctx.clearRect(
            c0 * cellW + patchDx,
            r0 * cellH + patchDy,
            (c1 - c0 + 1) * cellW,
            (r1 - r0 + 1) * cellH
          );

          ctx.globalAlpha = flicker;
          ctx.drawImage(comp.canvas, offsetX, offsetY, portraitW, portraitH);
          drawCalls += 1;
          renderedChars += this.staticHeadCells.length + this.torsoCells.length;

          // Draw displaced cells inside local patch [c0..c1, r0..r1] via GlyphAtlas
          const resPatch = this._drawLocalPatchCells(
            ctx,
            grid,
            c0,
            c1,
            r0,
            r1,
            t,
            motion,
            activeMotion,
            cam,
            chestX,
            cellW,
            cellH,
            baseFontSize,
            spotRadius,
            cursorPres,
            flicker,
            style
          );
          drawCalls += resPatch.drawCalls;
        } else {
          ctx.globalAlpha = flicker;
          if (this.staticHeadCells.length > 0) {
            ctx.drawImage(
              this.staticHeadLayer.canvas,
              offsetX,
              offsetY,
              portraitW,
              portraitH
            );
            drawCalls += 1;
            renderedChars += this.staticHeadCells.length;
          }

          if (this.torsoCells.length > 0) {
            if (activeMotion > 0) {
              const swayBase = Math.sin(t * 0.55) * 1.4 * activeMotion;
              for (let s = 0; s < this.torsoSlices.length; s += 1) {
                const sl = this.torsoSlices[s];
                const lower = sl.lower;
                const dy = sl.dy - cam.breathe * 3.0 * lower;
                const scaleX = 1 + 0.006 * cam.breathe * lower;
                const sliceW = portraitW * scaleX;
                const dx = chestX - sliceW * 0.5 + swayBase * lower;
                ctx.drawImage(
                  this.torsoLayer.canvas,
                  0,
                  sl.sy,
                  this.torsoLayer.canvas.width,
                  sl.sh,
                  dx,
                  offsetY + dy,
                  sliceW,
                  sl.dh
                );
                drawCalls += 1;
              }
            } else {
              ctx.drawImage(
                this.torsoLayer.canvas,
                offsetX,
                offsetY,
                portraitW,
                portraitH
              );
              drawCalls += 1;
            }
            renderedChars += this.torsoCells.length;
          }
        }

        // Layer 2b: Hair strand sway via GlyphAtlas
        if (this.hairCells.length > 0) {
          const resHair = this._drawHairCellsAtlas(
            ctx,
            t,
            motion,
            activeMotion,
            cam,
            chestX,
            wind,
            cellW,
            cellH,
            baseFontSize,
            spotRadius,
            cursorOverPortrait ? cursorPres : 0,
            flicker,
            style
          );
          drawCalls += resHair.drawCalls;
          renderedChars += resHair.renderedChars;
        }

        // Layer 3: Eye blink & gaze tracking via GlyphAtlas
        if (this.eyeCells.length > 0) {
          const resEyes = this._drawEyeCellsAtlas(
            ctx,
            grid,
            cam,
            activeEyeTracking,
            activeEyeBlink,
            cellW,
            cellH,
            baseFontSize,
            flicker,
            style
          );
          drawCalls += resEyes.drawCalls;
          renderedChars += resEyes.renderedChars;
        }

        // Lightweight shimmer accents
        if (motion > 0 && this.settings.glowIntensity > 0.03 && this.shimmerCells.length > 0) {
          const activeSlot = Math.floor(t * 4) & 63;
          for (let i = 0; i < this.shimmerCells.length; i += 1) {
            const cell = this.shimmerCells[i];
            if (cell.shimmerSlot !== activeSlot || !cell.atlasTile) continue;
            ctx.globalAlpha = clamp(0.45 * cell.fade * this.settings.glowIntensity, 0, 1);
            this.textRenderer.drawAtlasTile(
              ctx,
              cell.atlasTile,
              cell.cx,
              cell.cy,
              baseFontSize,
              style.usesAdaptiveGlyphs ? (cell.styleScale ?? 1) : cell.tierScale,
              cellW
            );
            drawCalls += 1;
          }
        }
        ctx.globalAlpha = 1;
      } else {
        // Fallback when spotlight covers >45% of small portrait (mobile)
        modeLabel = "atlas-interactive";
        const resDyn = this._drawDynamicCellsAtlas(
          ctx,
          t,
          motion,
          activeMotion,
          cam,
          grid,
          wind,
          chestX,
          cellW,
          cellH,
          baseFontSize,
          spotRadius,
          cursorPres,
          false,
          flicker,
          activeEyeTracking,
          activeEyeBlink,
          style
        );
        drawCalls += resDyn.drawCalls;
        renderedChars += resDyn.renderedChars;
      }
    } else {
      // FAST GLYPH-ATLAS INTERACTIVE / REVEAL PATH
      modeLabel = settled ? "atlas-interactive" : "atlas-reveal";
      const resDyn = this._drawDynamicCellsAtlas(
        ctx,
        t,
        motion,
        activeMotion,
        cam,
        grid,
        wind,
        chestX,
        cellW,
        cellH,
        baseFontSize,
        spotRadius,
        cursorOverPortrait ? cursorPres : 0,
        hasClickRipples,
        flicker,
        activeEyeTracking,
        activeEyeBlink,
        style
      );
      drawCalls += resDyn.drawCalls;
      renderedChars += resDyn.renderedChars;
    }

    // Calibration / Debug guide overlay with visible point markers and preview ellipses
    if ((this.calibrating || this.showDebugOverlay) && !isExport) {
      ctx.save();
      ctx.globalAlpha = 0.42;
      ctx.drawImage(
        this.imageData.source,
        offsetX,
        offsetY,
        portraitW,
        portraitH
      );
      ctx.globalAlpha = 0.92;

      const previewFace = this.calibrationPreview?.face || activeFace;
      const previewEyes = this.calibrationPreview?.eyes || (calibrated ? this.portrait.activeEyes : []);

      ctx.strokeStyle = "#38bdf8";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.ellipse(
        offsetX + previewFace.x * portraitW,
        offsetY + previewFace.y * portraitH,
        previewFace.w * portraitW,
        previewFace.h * portraitH,
        0,
        0,
        Math.PI * 2
      );
      for (let ei = 0; ei < previewEyes.length; ei += 1) {
        const pe = previewEyes[ei];
        const ex = offsetX + pe.x * portraitW;
        const ey = offsetY + pe.y * portraitH;
        const erx = pe.w * portraitW * 0.5;
        const ery = pe.h * portraitH * 0.5;
        ctx.moveTo(ex + erx, ey);
        ctx.ellipse(ex, ey, erx, ery, 0, 0, Math.PI * 2);
      }
      ctx.stroke();

      // Draw crisp crosshairs & numbered labels for clicked calibration landmarks
      const markerLabels = ["L Eye", "R Eye", "Chin"];
      for (let pi = 0; pi < this.calibrationPoints.length; pi += 1) {
        const [nx, ny] = this.calibrationPoints[pi];
        const mx = offsetX + nx * portraitW;
        const my = offsetY + ny * portraitH;
        ctx.strokeStyle = "#22d3ee";
        ctx.fillStyle = "#082f49";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(mx, my, 7, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(mx - 12, my);
        ctx.lineTo(mx + 12, my);
        ctx.moveTo(mx, my - 12);
        ctx.lineTo(mx, my + 12);
        ctx.stroke();

        ctx.font = "600 11px sans-serif";
        ctx.fillStyle = "#e0f2fe";
        ctx.textAlign = "center";
        ctx.textBaseline = "bottom";
        ctx.fillText(markerLabels[pi] || `#${pi + 1}`, mx, my - 11);
      }

      ctx.restore();
      drawCalls += 4;
    }

    ctx.restore(); // end camera transform

    // Layer 3.5a: Primary Emoji Mosaic Shape (rendered cleanly above/beside portrait, outside face)
    drawCalls += this.emojiMosaic.render(
      ctx,
      t,
      motion,
      this.settings,
      isExport
    );

    // Layer 3.5b: Optional secondary decorative accents
    drawCalls += this.decorations.render(
      ctx,
      t,
      motion,
      style,
      this.settings.decorationsEnabled,
      this.settings.decorationAnimation,
      isExport
    );

    // Layer 5b: Optimized Downsampled Bloom Pyramid (no full-screen blur filter)
    if (this.settings.glowIntensity > 0.03 && !this.calibrating) {
      drawCalls += this.glowEffect.renderBloom(
        ctx,
        targetCanvas,
        W,
        H,
        this.settings.glowIntensity,
        style,
        qualityCfg
      );
    }

    // Layer 6a: CRT Scanlines (strictly ONLY for 80s Retro CRT style)
    if (style.crt) {
      this.crtEffects.renderScanlines(
        ctx,
        W,
        H,
        t,
        fxSettings.crtScanlines,
        motion
      );
      drawCalls += 2;
    }

    // Layer 6b: Cached Vignette (1 drawImage blit)
    this._ensureVignetteCache(W, H, style.vignetteAlpha);
    ctx.drawImage(this.vignetteLayer.canvas, 0, 0, W, H);
    drawCalls += 1;

    // Layer 6c: Film Grain
    if (fxSettings.grain) {
      drawCalls += this.grainEffect.render(
        ctx,
        W,
        H,
        style.grainAlpha,
        !isExport && motion > 0,
        qualityCfg.grainInterval
      );
    }

    return { drawCalls, renderedChars, modeLabel };
  }

  _drawLocalPatchCells(
    ctx,
    grid,
    c0,
    c1,
    r0,
    r1,
    t,
    motion,
    activeMotion,
    cam,
    chestX,
    cellW,
    cellH,
    baseFontSize,
    spotRadius,
    cursorPres,
    flicker,
    style
  ) {
    let drawCalls = 0;
    let glowCount = 0;
    let lastAlpha = -1;
    const spotR2 = spotRadius * spotRadius;
    const swayBase = Math.sin(t * 0.55) * 1.4 * activeMotion;

    for (let r = r0; r <= r1; r += 1) {
      const row = grid[r];
      if (!row) continue;
      for (let c = c0; c <= c1; c += 1) {
        const cell = row[c];
        if (!cell || cell.hair > 0 || cell.eye || isWhitespaceGrapheme(cell.glyph)) {
          continue;
        }
        let cx = cell.cx;
        let cy = cell.cy;
        if (activeMotion > 0 && cell.lower > 0) {
          cy -= cam.breathe * 3.0 * cell.lower;
          cx += (cx - chestX) * 0.006 * cam.breathe * cell.lower + swayBase * cell.lower;
        }

        let cellGlow = 0;
        const dx = cx - cam.mx;
        const dy = cy - cam.my;
        const d2 = dx * dx + dy * dy;
        if (d2 < spotR2) {
          const d = Math.sqrt(d2) || 1;
          const u = 1 - d2 / spotR2;
          const falloff = u * u * cursorPres;
          const wave = Math.sin(d * 0.09 - t * 6.0);
          const push = wave * falloff * 4.2 * motion;
          cx += (dx / d) * push;
          cy += (dy / d) * push;
          if (wave > 0) cellGlow = wave * falloff * 0.55;
        }

        const alpha = cell.styleAlpha * flicker;
        if (Math.abs(alpha - lastAlpha) > 0.02) {
          ctx.globalAlpha = clamp(alpha, 0, 1);
          lastAlpha = alpha;
        }

        if (cell.atlasTile) {
          this.textRenderer.drawAtlasTile(
            ctx,
            cell.atlasTile,
            cx,
            cy,
            baseFontSize,
            style.usesAdaptiveGlyphs ? (cell.styleScale ?? 1) : cell.tierScale,
            cellW
          );
        } else {
          ctx.fillStyle = cell.styleColor;
          ctx.fillText(cell.glyph, cx, cy);
        }
        drawCalls += 1;

        if (cellGlow > 0.05 && !cell.isColorEmoji && glowCount < this.glowCapacity) {
          this.glowIdx[glowCount] = c * 10000 + r;
          this.glowX[glowCount] = cx;
          this.glowY[glowCount] = cy;
          this.glowAlpha[glowCount] = cellGlow * cell.fade;
          glowCount += 1;
        }
      }
    }

    if (glowCount > 0 && this.settings.glowIntensity > 0.02) {
      for (let g = 0; g < glowCount; g += 1) {
        const packed = this.glowIdx[g];
        const c = (packed / 10000) | 0;
        const r = packed % 10000;
        const cell = grid[r]?.[c];
        if (!cell) continue;
        const gTile = this.textRenderer.atlas.getTile(
          cell.glyph,
          true,
          "mono",
          style.glowOverlayColor,
          false
        );
        if (gTile) {
          ctx.globalAlpha = clamp(
            this.glowAlpha[g] * 0.72 * this.settings.glowIntensity,
            0,
            1
          );
          this.textRenderer.drawAtlasTile(
            ctx,
            gTile,
            this.glowX[g],
            this.glowY[g],
            baseFontSize,
            style.usesAdaptiveGlyphs ? (cell.styleScale ?? 1) : cell.tierScale,
            cellW
          );
          drawCalls += 1;
        }
      }
    }
    return { drawCalls };
  }

  _drawHairCellsAtlas(
    ctx,
    t,
    motion,
    activeMotion,
    cam,
    chestX,
    wind,
    cellW,
    cellH,
    baseFontSize,
    spotRadius,
    cursorPres,
    flicker,
    style
  ) {
    let drawCalls = 0;
    let renderedChars = 0;
    let lastAlpha = -1;
    const swayBase = Math.sin(t * 0.55) * 1.4 * activeMotion;
    const spotR2 = spotRadius * spotRadius;
    const breathe = cam.breathe;

    for (let i = 0; i < this.hairCells.length; i += 1) {
      const cell = this.hairCells[i];
      let cx = cell.cx;
      let cy = cell.cy;

      if (activeMotion > 0) {
        const lower = cell.lower;
        cy -= breathe * 3.0 * lower;
        cx += (cx - chestX) * 0.006 * breathe * lower + swayBase * lower;

        const w = cell.hair * activeMotion * cell.sAmp;
        const sp = cell.sSpeed;
        const ph = cell.sPhase;
        const s = 0.5 + 0.5 * Math.sin(t * sp + ph - cell.r * 0.09);
        const gust = s * s;
        const flutter = Math.sin(t * sp * 3.1 + cell.r * 0.35 + ph * 2) * 0.24;
        cx += (wind.x * gust * 2.2 + flutter) * w * cellW;
        cy += wind.y * gust * 2.2 * w * cellH * 0.6;
      }

      if (cursorPres > 0.01) {
        const dx = cx - cam.mx;
        const dy = cy - cam.my;
        const d2 = dx * dx + dy * dy;
        if (d2 < spotR2) {
          const d = Math.sqrt(d2) || 1;
          const u = 1 - d2 / spotR2;
          const falloff = u * u * cursorPres;
          const wave = Math.sin(d * 0.09 - t * 6.0);
          const push = wave * falloff * 4.2 * motion;
          cx += (dx / d) * push;
          cy += (dy / d) * push;
        }
      }

      const alpha = cell.styleAlpha * flicker;
      if (Math.abs(alpha - lastAlpha) > 0.02) {
        ctx.globalAlpha = clamp(alpha, 0, 1);
        lastAlpha = alpha;
      }

      if (cell.atlasTile) {
        this.textRenderer.drawAtlasTile(
          ctx,
          cell.atlasTile,
          cx,
          cy,
          baseFontSize,
          style.usesAdaptiveGlyphs ? (cell.styleScale ?? 1) : cell.tierScale,
          cellW
        );
      } else {
        ctx.fillStyle = cell.styleColor;
        ctx.fillText(cell.glyph, cx, cy);
      }
      drawCalls += 1;
      renderedChars += 1;
    }
    return { drawCalls, renderedChars };
  }

  _drawEyeCellsAtlas(
    ctx,
    grid,
    cam,
    enableTracking,
    enableBlink,
    cellW,
    cellH,
    baseFontSize,
    flicker,
    style
  ) {
    let drawCalls = 0;
    let renderedChars = 0;
    const gaze = this.animation.gaze;
    const blink = cam.blink;
    const gazeRowShift = enableTracking ? Math.round(gaze.y) : 0;
    const gazeColShift = enableTracking ? Math.round(gaze.x * 1.8) : 0;
    const lidLine = -1 + 2.25 * blink;

    for (let i = 0; i < this.eyeCells.length; i += 1) {
      const cell = this.eyeCells[i];
      let ch = cell.glyph;
      let tile = cell.atlasTile;
      let color = cell.styleColor;
      let scale = style.usesAdaptiveGlyphs ? (cell.styleScale ?? 1) : cell.tierScale;

      if (enableTracking) {
        const src = grid[cell.r - gazeRowShift]?.[cell.c - gazeColShift];
        if (src && src.eye && Math.abs(cell.eye.u) < 0.85) {
          ch = src.glyph;
          tile = src.atlasTile;
          color = src.styleColor;
          if (style.usesAdaptiveGlyphs) {
            scale = src.styleScale ?? scale;
          }
        }
      }
      if (enableBlink && blink > 0.04) {
        if (cell.eye.v < lidLine - 0.32 && cell.eye.lid) {
          ch = isWhitespaceGrapheme(cell.eye.lid.glyph) ? "·" : cell.eye.lid.glyph;
          tile = cell.eye.lid.atlasTile;
          color = cell.eye.lid.styleColor;
        } else if (cell.eye.v < lidLine + 0.32) {
          ch = "-";
          color = style.lidColor;
          tile = this.textRenderer.atlas.getTile("-", false, "mono", color, false);
        }
      }

      if (isWhitespaceGrapheme(ch)) continue;

      ctx.globalAlpha = clamp(cell.styleAlpha * flicker, 0, 1);
      if (tile) {
        this.textRenderer.drawAtlasTile(
          ctx,
          tile,
          cell.cx,
          cell.cy,
          baseFontSize,
          scale,
          cellW
        );
      } else {
        ctx.fillStyle = color;
        ctx.fillText(ch, cell.cx, cell.cy);
      }
      drawCalls += 1;
      renderedChars += 1;
    }

    return { drawCalls, renderedChars };
  }

  _drawDynamicCellsAtlas(
    ctx,
    t,
    motion,
    activeMotion,
    cam,
    grid,
    wind,
    chestX,
    cellW,
    cellH,
    baseFontSize,
    spotRadius,
    cursorPres,
    hasClickRipples,
    flicker,
    enableEyeTracking,
    enableEyeBlink,
    style
  ) {
    const cells = this.portrait.cells;
    const ripples = this.animation.ripples;
    const spotR2 = spotRadius * spotRadius;
    const scrambleLen = this.scramblePool.length;
    const gaze = this.animation.gaze;
    const blink = cam.blink;
    const gazeRowShift = enableEyeTracking ? Math.round(gaze.y) : 0;
    const gazeColShift = enableEyeTracking ? Math.round(gaze.x * 1.8) : 0;
    const lidLine = -1 + 2.25 * blink;
    const swayBase = Math.sin(t * 0.55) * 1.4 * activeMotion;

    let drawCalls = 0;
    let renderedChars = 0;
    let glowCount = 0;
    let lastAlpha = -1;

    for (let i = 0; i < cells.length; i += 1) {
      const cell = cells[i];
      const p = (t - cell.delay) / 0.65;
      if (p <= 0) continue;

      let ch = cell.glyph;
      let tile = cell.atlasTile;
      let color = cell.styleColor;
      let alpha = cell.styleAlpha * flicker;
      let cellScale = style.usesAdaptiveGlyphs ? (cell.styleScale ?? 1) : cell.tierScale;

      if (p < 1) {
        alpha *= p;
        const sIdx = Math.floor(t * 26 + cell.seed * 97) % scrambleLen;
        ch = this.scramblePool[sIdx];
        tile = this.scrambleTiles[sIdx];
      }

      let cx = cell.cx;
      let cy = cell.cy;
      let cellGlow = 0;

      if (activeMotion > 0) {
        const lower = cell.lower;
        if (lower > 0) {
          cy -= cam.breathe * 3.0 * lower;
          cx += (cx - chestX) * 0.006 * cam.breathe * lower + swayBase * lower;
        }
        if (cell.hair > 0) {
          const w = cell.hair * activeMotion * cell.sAmp;
          const sp = cell.sSpeed;
          const ph = cell.sPhase;
          const s = 0.5 + 0.5 * Math.sin(t * sp + ph - cell.r * 0.09);
          const gust = s * s;
          const flutter = Math.sin(t * sp * 3.1 + cell.r * 0.35 + ph * 2) * 0.24;
          cx += (wind.x * gust * 2.2 + flutter) * w * cellW;
          cy += wind.y * gust * 2.2 * w * cellH * 0.6;
        }
      }

      if (cell.eye && p >= 1) {
        if (enableEyeTracking) {
          const src = grid[cell.r - gazeRowShift]?.[cell.c - gazeColShift];
          if (src && src.eye && Math.abs(cell.eye.u) < 0.85) {
            ch = src.glyph;
            tile = src.atlasTile;
            color = src.styleColor;
            if (style.usesAdaptiveGlyphs) {
              cellScale = src.styleScale ?? cellScale;
            }
          }
        }
        if (enableEyeBlink && blink > 0.04) {
          if (cell.eye.v < lidLine - 0.32 && cell.eye.lid) {
            ch = isWhitespaceGrapheme(cell.eye.lid.glyph) ? "·" : cell.eye.lid.glyph;
            tile = cell.eye.lid.atlasTile;
            color = cell.eye.lid.styleColor;
          } else if (cell.eye.v < lidLine + 0.32) {
            ch = "-";
            color = style.lidColor;
            tile = this.textRenderer.atlas.getTile("-", false, "mono", color, false);
          }
        }
      }

      if (isWhitespaceGrapheme(ch)) continue;

      if (cursorPres > 0.01) {
        const dx = cx - cam.mx;
        const dy = cy - cam.my;
        const d2 = dx * dx + dy * dy;
        if (d2 < spotR2) {
          const d = Math.sqrt(d2) || 1;
          const u = 1 - d2 / spotR2;
          const falloff = u * u * cursorPres;
          const wave = Math.sin(d * 0.09 - t * 6.0);
          const push = wave * falloff * 4.2 * motion;
          cx += (dx / d) * push;
          cy += (dy / d) * push;
          if (wave > 0) cellGlow = wave * falloff * 0.55;
        }
      }

      if (hasClickRipples) {
        for (let ri = 0; ri < ripples.length; ri += 1) {
          const rp = ripples[ri];
          if (!rp.active) continue;
          const radius = rp.age * 410;
          const rdx = cx - rp.wx;
          const rdy = cy - rp.wy;
          const rd = Math.hypot(rdx, rdy);
          const band = 1 - Math.abs(rd - radius) / 52;
          if (band > 0) {
            const k = band * band * (1 - rp.age / 2.4);
            cx += (rdx / (rd || 1)) * k * 9.5;
            cy += (rdy / (rd || 1)) * k * 9.5;
            if (k > cellGlow) cellGlow = k;
          }
        }
      }

      if (Math.abs(alpha - lastAlpha) > 0.02) {
        ctx.globalAlpha = clamp(alpha, 0, 1);
        lastAlpha = alpha;
      }

      if (tile) {
        this.textRenderer.drawAtlasTile(
          ctx,
          tile,
          cx,
          cy,
          baseFontSize,
          cellScale,
          cellW
        );
      } else {
        ctx.fillStyle = color;
        ctx.fillText(ch, cx, cy);
      }
      drawCalls += 1;
      renderedChars += 1;

      if (cellGlow > 0.05 && !cell.isColorEmoji && glowCount < this.glowCapacity) {
        this.glowIdx[glowCount] = i;
        this.glowX[glowCount] = cx;
        this.glowY[glowCount] = cy;
        this.glowAlpha[glowCount] = cellGlow * cell.fade;
        glowCount += 1;
      }
    }

    if (glowCount > 0 && this.settings.glowIntensity > 0.02) {
      for (let g = 0; g < glowCount; g += 1) {
        const cell = cells[this.glowIdx[g]];
        const gTile = this.textRenderer.atlas.getTile(
          cell.glyph,
          true,
          "mono",
          style.glowOverlayColor,
          false
        );
        ctx.globalAlpha = clamp(
          this.glowAlpha[g] * 0.72 * this.settings.glowIntensity,
          0,
          1
        );
        if (gTile) {
          this.textRenderer.drawAtlasTile(
            ctx,
            gTile,
            this.glowX[g],
            this.glowY[g],
            baseFontSize,
            style.usesAdaptiveGlyphs ? (cell.styleScale ?? 1) : cell.tierScale,
            cellW
          );
          drawCalls += 1;
        }
      }
    }

    ctx.globalAlpha = 1;
    return { drawCalls, renderedChars };
  }

  _drawExactExportCells(
    ctx,
    baseFontSize,
    cellW,
    cellH,
    cam,
    style,
    enableEyeTracking,
    enableEyeBlink
  ) {
    const { cells, grid, layout } = this.portrait;
    if ((style.fidelityUnderlayAlpha || 0) > 0) {
      this._drawFidelityUnderlay(
        ctx,
        cells,
        layout.offsetX,
        layout.offsetY,
        layout.portraitW,
        layout.portraitH,
        layout.cols,
        layout.rows,
        style
      );
    }

    const adaptive = Boolean(style.usesAdaptiveGlyphs);
    const scales = adaptive ? ADAPTIVE_SCALES : TIER_SCALES;
    const lightFonts = adaptive
      ? scales.map((s) => `300 ${(baseFontSize * s).toFixed(2)}px ${STUDIO_FONT_FAMILY}`)
      : null;
    const regularFonts = scales.map(
      (s) => `500 ${(baseFontSize * s).toFixed(2)}px ${STUDIO_FONT_FAMILY}`
    );
    const boldFonts = scales.map(
      (s) => `700 ${(baseFontSize * s).toFixed(2)}px ${STUDIO_FONT_FAMILY}`
    );

    ctx.textBaseline = "middle";
    ctx.textAlign = "center";

    let lastFont = "";
    let lastFill = "";
    let lastAlpha = -1;
    let drawCalls = 0;
    let renderedChars = 0;
    const gaze = this.animation.gaze;
    const blink = cam.blink;
    const gazeRowShift = enableEyeTracking ? Math.round(gaze.y) : 0;
    const gazeColShift = enableEyeTracking ? Math.round(gaze.x * 1.8) : 0;
    const lidLine = -1 + 2.25 * blink;

    for (let i = 0; i < cells.length; i += 1) {
      const cell = cells[i];
      let ch = cell.glyph;
      let color = cell.styleColor;
      let tintHex = cell.styleTintHex;
      let isColorEmoji = cell.isColorEmoji;
      let expWeight = cell.styleWeight || 500;
      let expTierIdx = cell.styleTierIdx ?? 1;
      let expScale = adaptive ? (cell.styleScale ?? 1) : cell.tierScale;

      if (cell.eye) {
        if (enableEyeTracking) {
          const src = grid[cell.r - gazeRowShift]?.[cell.c - gazeColShift];
          if (src && src.eye && Math.abs(cell.eye.u) < 0.85) {
            ch = src.glyph;
            color = src.styleColor;
            tintHex = src.styleTintHex;
            isColorEmoji = src.isColorEmoji;
            if (adaptive) {
              expWeight = src.styleWeight || 500;
              expTierIdx = src.styleTierIdx ?? 1;
              expScale = src.styleScale ?? expScale;
            }
          }
        }
        if (enableEyeBlink && blink > 0.04) {
          if (cell.eye.v < lidLine - 0.32 && cell.eye.lid) {
            ch = isWhitespaceGrapheme(cell.eye.lid.glyph) ? "·" : cell.eye.lid.glyph;
            color = cell.eye.lid.styleColor;
            tintHex = cell.eye.lid.styleTintHex;
            isColorEmoji = cell.eye.lid.isColorEmoji;
          } else if (cell.eye.v < lidLine + 0.32) {
            ch = "-";
            color = style.lidColor;
            isColorEmoji = false;
          }
        }
      }

      if (isWhitespaceGrapheme(ch)) continue;

      const targetFont = adaptive
        ? expWeight <= 350
          ? lightFonts[expTierIdx]
          : expWeight >= 650
            ? boldFonts[expTierIdx]
            : regularFonts[expTierIdx]
        : cell.isBold
          ? boldFonts[cell.tierIdx]
          : regularFonts[cell.tierIdx];
      if (targetFont !== lastFont) {
        ctx.font = targetFont;
        lastFont = targetFont;
      }
      if (color !== lastFill) {
        ctx.fillStyle = color;
        lastFill = color;
      }
      if (Math.abs(cell.styleAlpha - lastAlpha) > 0.015) {
        ctx.globalAlpha = clamp(cell.styleAlpha, 0, 1);
        lastAlpha = cell.styleAlpha;
      }

      this.textRenderer.drawCellGlyph(
        ctx,
        ch,
        cell.x,
        cell.y,
        cellW,
        cellH,
        baseFontSize,
        expScale,
        style.emojiMode,
        tintHex,
        isColorEmoji,
        cell.widthRatio
      );
      drawCalls += 1;
      renderedChars += 1;
    }

    ctx.globalAlpha = 1;
    return { drawCalls, renderedChars };
  }
}

function structuredCloneCompat(obj) {
  return JSON.parse(JSON.stringify(obj));
}
