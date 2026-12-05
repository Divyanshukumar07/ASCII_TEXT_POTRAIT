/**
 * Emoji Mosaic Shape Generator.
 *
 * Constructs large recognizable shapes (Heart, Star, Butterfly, Flower, Circle,
 * or Custom Emoji Silhouette) from dozens/hundreds of smaller copies of a chosen emoji,
 * using hexagonal staggered sampling, GlyphAtlas sprite caching, visual style integration,
 * facial safe-zone exclusion, and smooth lightweight animation.
 */

import { MOSAIC_POSITIONS, MOSAIC_SHAPES } from "../config/defaults.js";
import { clamp, createOffscreenCanvas, hash2, pointInPoly } from "../utils/canvas.js";
import { DECORATION_CATEGORIES, getDecorativeEmojiCategory } from "../utils/unicode.js";

const STYLE_MOSAIC_PALETTES = {
  normal: { mode: "native", colors: ["#ffffff"] },
  retro: { mode: "mono", colors: ["#ffffff", "#d4d4d8", "#a1a1aa"] },
  monochrome: { mode: "mono", colors: ["#ffffff", "#e4e4e7", "#a1a1aa"] },
  cyberpunk: { mode: "tint", colors: ["#00f0ff", "#ff2a85", "#a855f7"] },
  sepia: { mode: "tint", colors: ["#f5e4c6", "#cfa276", "#9a6840"] }
};

// Precomputed 5-pointed star polygon in normalized [-1..1] coordinates (upright)
const STAR_POLYGON = Array.from({ length: 10 }, (_, i) => {
  const angle = -Math.PI / 2 + (i * Math.PI) / 5;
  const r = i % 2 === 0 ? 0.98 : 0.41;
  return [Math.cos(angle) * r, Math.sin(angle) * r + 0.05];
});

const MASK_SIZE = 64;

/**
 * Resolve default mosaic emoji and shape from parsed portrait text.
 */
export function resolveAutoMosaicSpec(parsedText, manualEmoji, manualShape) {
  let emoji = manualEmoji && manualEmoji.trim().length > 0 ? manualEmoji.trim() : "";

  if (!emoji && parsedText?.decorations?.hasDecorations) {
    const firstCat = parsedText.decorations.categories[0];
    emoji = parsedText.decorations.glyphs[firstCat]?.[0] || "";
  }
  if (!emoji && parsedText?.hasEmoji && parsedText.allUniqueGlyphs) {
    emoji =
      parsedText.allUniqueGlyphs.find((g) => getDecorativeEmojiCategory(g)) ||
      "";
  }
  if (!emoji) {
    emoji = "❤️";
  }

  let shape = manualShape || MOSAIC_SHAPES.AUTO;
  if (shape === MOSAIC_SHAPES.AUTO) {
    const cat = getDecorativeEmojiCategory(emoji);
    if (cat === DECORATION_CATEGORIES.HEARTS) shape = MOSAIC_SHAPES.HEART;
    else if (cat === DECORATION_CATEGORIES.STARS) shape = MOSAIC_SHAPES.STAR;
    else if (cat === DECORATION_CATEGORIES.BUTTERFLIES) shape = MOSAIC_SHAPES.BUTTERFLY;
    else if (cat === DECORATION_CATEGORIES.FLOWERS) shape = MOSAIC_SHAPES.FLOWER;
    else if (cat === DECORATION_CATEGORIES.MOON || cat === DECORATION_CATEGORIES.FIRE) {
      shape = MOSAIC_SHAPES.CUSTOM;
    } else {
      shape = MOSAIC_SHAPES.HEART;
    }
  }

  return { emoji, shape };
}

export class EmojiMosaic {
  constructor(fontFamily) {
    this.fontFamily = fontFamily;
    this.maskCanvas = createOffscreenCanvas(MASK_SIZE, MASK_SIZE, true);
    this.customMaskEmoji = "";
    this.customMaskAlpha = null;

    this.points = [];
    this.tiles = [];
    this.activeEmoji = "❤️";
    this.resolvedShape = MOSAIC_SHAPES.HEART;
    this.centerX = 0;
    this.centerY = 0;
    this.radiusX = 60;
    this.radiusY = 60;
    this.glyphSize = 10;
    this.lastActiveCount = 0;
  }

  clear() {
    this.points.length = 0;
    this.tiles.length = 0;
    this.lastActiveCount = 0;
  }

  _ensureCustomEmojiMask(emoji) {
    if (this.customMaskEmoji === emoji && this.customMaskAlpha) {
      return this.customMaskAlpha;
    }
    this.customMaskEmoji = emoji;
    const { ctx } = this.maskCanvas;
    ctx.clearRect(0, 0, MASK_SIZE, MASK_SIZE);
    ctx.font = `700 ${Math.round(MASK_SIZE * 0.78)}px ${this.fontFamily}`;
    ctx.textBaseline = "middle";
    ctx.textAlign = "center";
    ctx.fillStyle = "#ffffff";
    ctx.fillText(emoji, MASK_SIZE / 2, MASK_SIZE / 2 + 1);

    const data = ctx.getImageData(0, 0, MASK_SIZE, MASK_SIZE).data;
    const alpha = new Uint8Array(MASK_SIZE * MASK_SIZE);
    for (let i = 0; i < MASK_SIZE * MASK_SIZE; i += 1) {
      alpha[i] = data[i * 4 + 3];
    }
    this.customMaskAlpha = alpha;
    return alpha;
  }

  /**
   * Evaluate whether normalized point (nx, ny) in [-1..1] lies inside the selected shape mask.
   */
  _insideShape(nx, ny, shape, customAlpha) {
    switch (shape) {
      case MOSAIC_SHAPES.HEART: {
        // Classic parametric implicit heart with y pointing up
        const x = nx * 1.18;
        const y = -ny * 1.18 + 0.12;
        const a = x * x + y * y - 1;
        return a * a * a - x * x * y * y * y <= 0;
      }
      case MOSAIC_SHAPES.STAR:
        return pointInPoly(nx, ny, STAR_POLYGON);

      case MOSAIC_SHAPES.BUTTERFLY: {
        // Slim central body + symmetric upper & lower wing lobes
        const inBody = (nx * nx) / 0.012 + (ny * ny) / 0.34 <= 1;
        if (inBody) return true;
        const ax = Math.abs(nx);
        if (ax < 0.08) return false;
        // Upper wing lobe
        const ux = (ax - 0.50) / 0.46;
        const uy = (ny + 0.25 - ax * 0.28) / 0.42;
        const upperWing = ux * ux + uy * uy <= 1;
        // Lower wing lobe
        const lx = (ax - 0.36) / 0.34;
        const ly = (ny - 0.38 + ax * 0.15) / 0.36;
        const lowerWing = lx * lx + ly * ly <= 1;
        return upperWing || lowerWing;
      }

      case MOSAIC_SHAPES.FLOWER: {
        const r = Math.hypot(nx, ny);
        if (r < 0.32) return true;
        const theta = Math.atan2(ny, nx);
        const boundary = 0.40 + 0.56 * Math.pow(Math.abs(Math.cos(theta * 2.5)), 0.72);
        return r <= boundary;
      }

      case MOSAIC_SHAPES.CIRCLE:
        return nx * nx + ny * ny <= 0.88 * 0.88;

      case MOSAIC_SHAPES.CUSTOM: {
        if (!customAlpha) return nx * nx + ny * ny <= 0.8;
        const px = Math.round(((nx + 1) * 0.5) * (MASK_SIZE - 1));
        const py = Math.round(((ny + 1) * 0.5) * (MASK_SIZE - 1));
        if (px < 0 || py < 0 || px >= MASK_SIZE || py >= MASK_SIZE) return false;
        return customAlpha[py * MASK_SIZE + px] > 78;
      }

      default:
        return nx * nx + ny * ny <= 0.85;
    }
  }

  /**
   * Precompute mosaic geometry, coordinates, facial safe-zone exclusion, and cached sprites.
   */
  rebuild({
    parsedText,
    settings,
    layout,
    stageW,
    stageH,
    activeFace,
    style,
    atlas
  }) {
    this.points.length = 0;
    this.lastActiveCount = 0;

    if (!settings.mosaicEnabled || !layout) return;

    const { emoji, shape } = resolveAutoMosaicSpec(
      parsedText,
      settings.mosaicEmoji,
      settings.mosaicShape
    );
    this.activeEmoji = emoji;
    this.resolvedShape = shape;

    const customAlpha =
      shape === MOSAIC_SHAPES.CUSTOM ? this._ensureCustomEmojiMask(emoji) : null;

    const sizeScale = clamp(settings.mosaicSize ?? 1.0, 0.5, 1.5);
    const densityNorm = clamp(settings.mosaicDensity ?? 72, 25, 100) / 100;

    // Determine bounding dimensions of the mosaic relative to stage and portrait
    const { offsetX, offsetY, portraitW, portraitH } = layout;
    const minDim = Math.min(stageW, stageH);
    const baseRadius =
      settings.mosaicPosition === MOSAIC_POSITIONS.ABOVE
        ? clamp(Math.min(stageH * 0.095, minDim * 0.14), 38, 105) * sizeScale
        : clamp(minDim * 0.125, 42, 118) * sizeScale;

    this.radiusX = baseRadius;
    this.radiusY = baseRadius * (shape === MOSAIC_SHAPES.HEART ? 0.94 : 0.96);

    // Position mosaic without overlapping eyes, nose, or mouth
    const posMode = settings.mosaicPosition || MOSAIC_POSITIONS.UPPER_LEFT;
    const padX = this.radiusX + 14;
    const padY = this.radiusY + (stageW < 640 ? 18 : 12);

    if (posMode === MOSAIC_POSITIONS.ABOVE) {
      this.centerX = clamp(offsetX + portraitW * 0.5, padX, Math.max(padX, stageW - padX));
      this.centerY = clamp(
        Math.max(padY, offsetY * 0.54),
        padY,
        Math.max(padY, stageH * 0.25)
      );
    } else if (posMode === MOSAIC_POSITIONS.UPPER_LEFT) {
      const leftMarginCenter = offsetX > baseRadius * 2.1 ? offsetX * 0.52 : stageW * 0.14;
      this.centerX = clamp(leftMarginCenter, padX, Math.max(padX, stageW * 0.36));
      this.centerY = clamp(stageH * 0.2, padY, Math.max(padY, stageH * 0.42));
    } else if (posMode === MOSAIC_POSITIONS.UPPER_RIGHT) {
      const rightGap = stageW - (offsetX + portraitW);
      const rightMarginCenter =
        rightGap > baseRadius * 2.1
          ? offsetX + portraitW + rightGap * 0.48
          : stageW * 0.86;
      this.centerX = clamp(rightMarginCenter, Math.min(stageW - padX, stageW * 0.64), Math.max(padX, stageW - padX));
      this.centerY = clamp(stageH * 0.2, padY, Math.max(padY, stageH * 0.42));
    } else {
      this.centerX = clamp((settings.mosaicCustomX ?? 0.5) * stageW, padX, Math.max(padX, stageW - padX));
      this.centerY = clamp((settings.mosaicCustomY ?? 0.16) * stageH, padY, Math.max(padY, stageH - padY));
    }

    // Face safe-exclusion ellipse keeps eyes, nose, and lips unobstructed
    const faceCx = offsetX + (activeFace?.x ?? 0.5) * portraitW;
    const faceCy = offsetY + (activeFace?.y ?? 0.44) * portraitH;
    const safeRx = Math.max(portraitW * 0.24, (activeFace?.w ?? 0.2) * portraitW * 1.32);
    const safeRy = Math.max(portraitH * 0.25, (activeFace?.h ?? 0.26) * portraitH * 1.25);

    // Hexagonal lattice step controls number of repeated emojis filling the silhouette
    const gridSteps = Math.round(8 + densityNorm * 10); // ~8..18 across diameter -> ~45..210 emojis
    const step = 2.0 / gridSteps;
    const rowStep = step * 0.866;

    this.glyphSize = clamp(baseRadius * step * 0.98, 7, 22);

    let rowIndex = 0;
    for (let ny = -1.0; ny <= 1.0; ny += rowStep) {
      const xOffset = (rowIndex & 1) ? step * 0.5 : 0;
      rowIndex += 1;

      for (let nx = -1.0 + xOffset; nx <= 1.0; nx += step) {
        if (!this._insideShape(nx, ny, shape, customAlpha)) continue;

        const worldX = this.centerX + nx * this.radiusX;
        const worldY = this.centerY + ny * this.radiusY;

        // Protect eyes, nose, and mouth from overlap even in tight/custom positions
        const fdx = (worldX - faceCx) / safeRx;
        const fdy = (worldY - faceCy) / safeRy;
        if (fdx * fdx + fdy * fdy < 0.96) continue;

        const seed = hash2(Math.round((nx + 2) * 100), Math.round((ny + 2) * 100));
        this.points.push({
          rx: nx * this.radiusX,
          ry: ny * this.radiusY,
          nx,
          ny,
          scale: 0.86 + seed * 0.24,
          phase: seed * Math.PI * 2,
          colorIdx: Math.floor(seed * 3)
        });
      }
    }

    this.rebindStyleTiles(style, atlas);
  }

  /**
   * Re-bind cached GlyphAtlas tiles when visual style switches live.
   */
  rebindStyleTiles(style, atlas) {
    if (!style || !atlas) return;
    const palette = STYLE_MOSAIC_PALETTES[style.id] || STYLE_MOSAIC_PALETTES.normal;
    this.tiles = palette.colors.map((color) =>
      atlas.getTile(this.activeEmoji, true, palette.mode, color, true)
    );
  }

  /**
   * Render precomputed Emoji Mosaic Shape onto the main canvas.
   * Zero object allocations per frame.
   */
  render(ctx, t, motionFactor, settings, isExport = false) {
    if (!settings.mosaicEnabled || this.points.length === 0 || this.tiles.length === 0) {
      this.lastActiveCount = 0;
      return 0;
    }

    const animate = settings.mosaicAnimation && !isExport ? motionFactor : 0;
    const revealAlpha = isExport ? 1 : clamp((t - 0.2) / 1.0, 0, 1);
    if (revealAlpha <= 0.01) {
      this.lastActiveCount = 0;
      return 0;
    }

    const breathScale = animate > 0 ? 1 + Math.sin(t * 1.15) * 0.025 * animate : 1;
    const floatY = animate > 0 ? Math.sin(t * 0.85) * 3.5 * animate : 0;
    const floatX = animate > 0 ? Math.cos(t * 0.55) * 2.2 * animate : 0;

    ctx.save();
    let draws = 0;
    const tileLen = this.tiles.length;

    for (let i = 0; i < this.points.length; i += 1) {
      const pt = this.points[i];
      const tile = this.tiles[pt.colorIdx % tileLen];
      if (!tile) continue;

      const x = this.centerX + floatX + pt.rx * breathScale;
      const y = this.centerY + floatY + pt.ry * breathScale;
      const twinkle =
        animate > 0 ? 0.86 + 0.14 * Math.sin(t * 1.8 + pt.phase) : 1;

      const drawBox =
        (this.glyphSize / tile.rasterFontPx) * tile.sw * pt.scale;

      ctx.globalAlpha = clamp(0.92 * revealAlpha * twinkle, 0, 1);
      ctx.drawImage(
        tile.canvas,
        tile.sx,
        tile.sy,
        tile.sw,
        tile.sh,
        x - drawBox * 0.5,
        y - drawBox * 0.5,
        drawBox,
        drawBox
      );
      draws += 1;
    }

    ctx.restore();
    this.lastActiveCount = draws;
    return draws;
  }

  /**
   * Render a crisp live miniature preview of the active mosaic shape into the panel widget.
   */
  renderMiniPreview(previewCanvas, settings, style, atlas) {
    if (!previewCanvas) return;
    const w = previewCanvas.width;
    const h = previewCanvas.height;
    const ctx = previewCanvas.getContext("2d");
    if (!ctx) return;

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = style?.background || "#08090c";
    ctx.fillRect(0, 0, w, h);

    if (!settings.mosaicEnabled) {
      ctx.fillStyle = "#64748b";
      ctx.font = "500 11px sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("Disabled", w / 2, h / 2);
      return;
    }

    const { emoji, shape } = resolveAutoMosaicSpec(
      null,
      settings.mosaicEmoji || this.activeEmoji,
      settings.mosaicShape
    );
    const activeEmoji = this.activeEmoji || emoji;
    const activeShape = settings.mosaicShape === MOSAIC_SHAPES.AUTO ? this.resolvedShape : shape;
    const customAlpha =
      activeShape === MOSAIC_SHAPES.CUSTOM ? this._ensureCustomEmojiMask(activeEmoji) : null;

    const palette = STYLE_MOSAIC_PALETTES[style?.id] || STYLE_MOSAIC_PALETTES.normal;
    const tiles = palette.colors.map((c) =>
      atlas.getTile(activeEmoji, true, palette.mode, c, true)
    );

    const densityNorm = clamp(settings.mosaicDensity ?? 72, 25, 100) / 100;
    const steps = Math.round(7 + densityNorm * 7);
    const step = 2.0 / steps;
    const rowStep = step * 0.866;
    const rad = Math.min(w, h) * 0.39;
    const gSize = clamp(rad * step * 0.96, 4.5, 11);

    let rowIdx = 0;
    for (let ny = -1; ny <= 1; ny += rowStep) {
      const xOff = (rowIdx & 1) ? step * 0.5 : 0;
      rowIdx += 1;
      for (let nx = -1 + xOff; nx <= 1; nx += step) {
        if (!this._insideShape(nx, ny, activeShape, customAlpha)) continue;
        const seed = hash2(Math.round((nx + 2) * 50), Math.round((ny + 2) * 50));
        const tile = tiles[Math.floor(seed * tiles.length) % tiles.length];
        if (!tile) continue;
        const px = w * 0.5 + nx * rad;
        const py = h * 0.5 + ny * rad;
        const box = (gSize / tile.rasterFontPx) * tile.sw;
        ctx.drawImage(
          tile.canvas,
          tile.sx,
          tile.sy,
          tile.sw,
          tile.sh,
          px - box * 0.5,
          py - box * 0.5,
          box,
          box
        );
      }
    }
  }
}
