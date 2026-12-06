/**
 * Unicode & emoji text measurement, ink-density analysis,
 * and atlas-backed sprite drawing.
 */

import { clamp, createOffscreenCanvas } from "../utils/canvas.js";
import { isEmojiGrapheme, isWhitespaceGrapheme } from "../utils/unicode.js";
import { GlyphAtlas, parseColorTuple, quantizeRgbColor } from "./glyphAtlas.js";

export const STUDIO_FONT_FAMILY =
  "'JetBrains Mono', 'Cascadia Mono', 'SFMono-Regular', 'Consolas', 'Menlo', 'Apple Color Emoji', 'Segoe UI Emoji', 'Noto Color Emoji', ui-monospace, monospace";

const MEASURE_SIZE = 32;
const SPRITE_SIZE = 56;

export class TextRenderer {
  constructor() {
    this.measureCanvas = createOffscreenCanvas(48, 48, true);
    this.profileCache = new Map();
    this.spriteCache = new Map();
    this.atlas = new GlyphAtlas(STUDIO_FONT_FAMILY);
  }

  /**
   * Measure advance width, visual ink density, and color presentation of a grapheme.
   */
  getProfile(grapheme) {
    if (this.profileCache.has(grapheme)) {
      return this.profileCache.get(grapheme);
    }

    if (!grapheme || isWhitespaceGrapheme(grapheme)) {
      const spaceProfile = {
        grapheme: " ",
        widthRatio: 0.6,
        inkDensity: 0,
        isColorEmoji: false,
        isEmoji: false
      };
      this.profileCache.set(grapheme, spaceProfile);
      return spaceProfile;
    }

    const { canvas, ctx } = this.measureCanvas;
    const size = MEASURE_SIZE;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.font = `700 ${size}px ${STUDIO_FONT_FAMILY}`;
    ctx.textBaseline = "middle";
    ctx.textAlign = "center";

    const metrics = ctx.measureText(grapheme);
    const widthRatio = clamp((metrics.width || size * 0.6) / size, 0.35, 1.8);

    ctx.fillStyle = "#ffffff";
    ctx.fillText(grapheme, canvas.width / 2, canvas.height / 2);

    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    let alphaSum = 0;
    let chromaPixels = 0;
    let opaquePixels = 0;

    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3];
      if (a > 12) {
        alphaSum += a / 255;
        opaquePixels += 1;
        const maxC = Math.max(data[i], data[i + 1], data[i + 2]);
        const minC = Math.min(data[i], data[i + 1], data[i + 2]);
        if (maxC - minC > 18) {
          chromaPixels += 1;
        }
      }
    }

    const boxPixels = size * size * 0.68;
    const inkDensity = clamp(alphaSum / boxPixels, 0.08, 1);
    const isColorEmoji =
      opaquePixels > 0 &&
      (chromaPixels / opaquePixels > 0.12 || isEmojiGrapheme(grapheme));

    const profile = {
      grapheme,
      widthRatio,
      inkDensity,
      isColorEmoji,
      isEmoji: isEmojiGrapheme(grapheme)
    };

    this.profileCache.set(grapheme, profile);
    return profile;
  }

  /**
   * Estimate ideal cell aspect ratio (cellW / cellH) for active custom text.
   */
  computeRecommendedAspect(uniqueGlyphs) {
    if (!uniqueGlyphs || uniqueGlyphs.length === 0) return 0.62;
    let total = 0;
    let count = 0;
    for (const g of uniqueGlyphs) {
      if (isWhitespaceGrapheme(g)) continue;
      const p = this.getProfile(g);
      total += p.widthRatio;
      count += 1;
    }
    if (count === 0) return 0.62;
    return clamp(total / count, 0.62, 1.05);
  }

  /**
   * Return unique non-whitespace glyphs sorted from lightest ink density to heaviest.
   */
  rankGlyphsByDensity(uniqueGlyphs) {
    return [...uniqueGlyphs]
      .filter((g) => !isWhitespaceGrapheme(g))
      .map((g) => this.getProfile(g))
      .sort((a, b) => a.inkDensity - b.inkDensity);
  }

  /**
   * Precompute quantized atlas color string & fetch cached atlas tile for a cell.
   * Called once when distribution or style changes — zero per-frame lookups.
   */
  bindCellAtlasTile(cell, style) {
    if (!cell || isWhitespaceGrapheme(cell.glyph)) {
      cell.atlasTile = null;
      return;
    }

    let atlasColor = cell.styleTintHex || "#ffffff";
    if (style.id === "normal" && !cell.isColorEmoji) {
      const m = cell.styleColor.match(/(\d+),(\d+),(\d+)/);
      if (m) {
        atlasColor = quantizeRgbColor(Number(m[1]), Number(m[2]), Number(m[3]), 28);
      }
    } else if (style.usesPortraitFidelity && !cell.isColorEmoji) {
      const m = cell.styleColor.match(/(\d+),(\d+),(\d+)/);
      if (m) {
        atlasColor = quantizeRgbColor(Number(m[1]), Number(m[2]), Number(m[3]), 16);
      }
    } else if (style.emojiMode === "mono") {
      atlasColor = "#ffffff";
    }

    cell.atlasColor = atlasColor;
    const weightArg = style.usesAdaptiveGlyphs
      ? cell.styleWeight || 500
      : cell.isBold;
    cell.atlasTile = this.atlas.getTile(
      cell.glyph,
      weightArg,
      style.emojiMode,
      atlasColor,
      cell.isColorEmoji
    );
  }

  /**
   * Draw a pre-cached atlas tile centered at (cx, cy).
   */
  drawAtlasTile(ctx, tile, cx, cy, baseFontSize, scaleFactor, cellW) {
    const drawSize = baseFontSize * scaleFactor;
    const glyphW = drawSize * (tile.glyphWidthRatio || 0.6);
    const maxW = cellW * 1.18;
    const fitW = glyphW > maxW ? maxW / glyphW : 1;
    const box = (drawSize / tile.rasterFontPx) * tile.sw * fitW;
    ctx.drawImage(
      tile.canvas,
      tile.sx,
      tile.sy,
      tile.sw,
      tile.sh,
      cx - box * 0.5,
      cy - box * 0.5,
      box,
      box
    );
  }

  /**
   * Legacy/static-baking helper for full 24-bit static layer baking and export.
   * Uses cached sprite for color emojis and fillText for exact 24-bit static text.
   */
  getStyledEmojiSprite(grapheme, mode, tintColor) {
    const key = `${grapheme}|${mode}|${tintColor}`;
    if (this.spriteCache.has(key)) {
      return this.spriteCache.get(key);
    }

    const { canvas, ctx } = createOffscreenCanvas(SPRITE_SIZE, SPRITE_SIZE, true);
    ctx.clearRect(0, 0, SPRITE_SIZE, SPRITE_SIZE);
    ctx.font = `700 ${SPRITE_SIZE * 0.72}px ${STUDIO_FONT_FAMILY}`;
    ctx.textBaseline = "middle";
    ctx.textAlign = "center";
    ctx.fillStyle = "#ffffff";
    ctx.fillText(grapheme, SPRITE_SIZE / 2, SPRITE_SIZE / 2);

    const imgData = ctx.getImageData(0, 0, SPRITE_SIZE, SPRITE_SIZE);
    const px = imgData.data;
    const [tr, tg, tb] = parseColorTuple(tintColor);

    for (let i = 0; i < px.length; i += 4) {
      const a = px[i + 3];
      if (a === 0) continue;
      const lum = (0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2]) / 255;
      const shade = 0.42 + 0.58 * lum;
      px[i] = clamp(Math.round(tr * shade), 0, 255);
      px[i + 1] = clamp(Math.round(tg * shade), 0, 255);
      px[i + 2] = clamp(Math.round(tb * shade), 0, 255);
    }

    ctx.putImageData(imgData, 0, 0);

    if (this.spriteCache.size > 400) {
      this.spriteCache.clear();
    }
    this.spriteCache.set(key, canvas);
    return canvas;
  }

  /**
   * Exact static/export glyph renderer (also uses cached emoji sprites so emojis never repeat measure/raster).
   */
  drawCellGlyph(
    ctx,
    grapheme,
    x,
    y,
    cellW,
    cellH,
    fontSize,
    scaleFactor,
    emojiStyleMode,
    tintColor,
    isColorEmoji,
    precomputedWidthRatio = null
  ) {
    const widthRatio =
      precomputedWidthRatio !== null
        ? precomputedWidthRatio
        : this.getProfile(grapheme).widthRatio;
    const drawSize = fontSize * scaleFactor;
    const estWidth = widthRatio * drawSize;
    const maxAllowedW = cellW * 1.18;
    const fitScale = estWidth > maxAllowedW ? maxAllowedW / estWidth : 1;

    const cx = x + cellW * 0.5;
    const cy = y + cellH * 0.5;

    if (isColorEmoji) {
      const mode = emojiStyleMode === "native" ? "native" : emojiStyleMode;
      const tile = this.atlas.getTile(grapheme, true, mode, tintColor, true);
      if (tile) {
        this.drawAtlasTile(ctx, tile, cx, cy, fontSize, scaleFactor * 1.05, cellW);
        return;
      }
      if (emojiStyleMode !== "native") {
        const sprite = this.getStyledEmojiSprite(grapheme, emojiStyleMode, tintColor);
        const box = drawSize * 1.08 * fitScale;
        ctx.drawImage(sprite, cx - box * 0.5, cy - box * 0.5, box, box);
        return;
      }
    }

    if (fitScale < 0.97) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(fitScale, fitScale);
      ctx.fillText(grapheme, 0, 0);
      ctx.restore();
    } else {
      ctx.fillText(grapheme, cx, cy);
    }
  }
}
