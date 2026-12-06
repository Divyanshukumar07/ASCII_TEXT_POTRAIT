/**
 * Reusable offscreen Glyph & Emoji Texture Atlas.
 * Pre-rasterizes text graphemes, styled monochrome/tinted emojis, and native emojis
 * into shared sprite sheet pages so animation loops blit tiles via drawImage()
 * without invoking slow Canvas fillText() or measureText() per frame.
 */

import { clamp, createOffscreenCanvas } from "../utils/canvas.js";

const PAGE_SIZE = 1024;
const TILE_SIZE = 44;
const PADDING = 2;
const STRIDE = TILE_SIZE + PADDING;
const COLS_PER_PAGE = Math.floor(PAGE_SIZE / STRIDE);
const TILES_PER_PAGE = COLS_PER_PAGE * COLS_PER_PAGE;
const MAX_PAGES = 4;

export class GlyphAtlas {
  constructor(fontFamily) {
    this.fontFamily = fontFamily;
    this.pages = [];
    this.tiles = new Map();
    this.tileCount = 0;
  }

  clear() {
    this.pages.length = 0;
    this.tiles.clear();
    this.tileCount = 0;
  }

  /**
   * Retrieve or rasterize a sprite tile for (grapheme, weightOrBold, mode, colorHex).
   * Accepts boolean bold flag or explicit numeric font weight (300/500/700).
   * Returns null only if atlas reaches max VRAM page limit (caller falls back safely).
   */
  getTile(grapheme, weightOrBold, mode, colorStr, isColorEmoji) {
    const fontWeight =
      typeof weightOrBold === "number" ? weightOrBold : weightOrBold ? 700 : 500;
    const colorKey =
      isColorEmoji && mode === "native" ? "native" : colorStr || "#ffffff";
    const key = `${grapheme}|${fontWeight}|${mode}|${colorKey}`;
    const existing = this.tiles.get(key);
    if (existing) return existing;

    if (this.tileCount >= TILES_PER_PAGE * MAX_PAGES) {
      return null;
    }

    const pageIdx = Math.floor(this.tileCount / TILES_PER_PAGE);
    if (!this.pages[pageIdx]) {
      this.pages[pageIdx] = createOffscreenCanvas(PAGE_SIZE, PAGE_SIZE, false);
    }

    const slotInPage = this.tileCount % TILES_PER_PAGE;
    const gx = slotInPage % COLS_PER_PAGE;
    const gy = Math.floor(slotInPage / COLS_PER_PAGE);
    const sx = gx * STRIDE + PADDING * 0.5;
    const sy = gy * STRIDE + PADDING * 0.5;

    const { canvas, ctx } = this.pages[pageIdx];
    const cx = sx + TILE_SIZE * 0.5;
    const cy = sy + TILE_SIZE * 0.5;
    const rasterFontPx = Math.round(TILE_SIZE * 0.68);

    ctx.save();
    ctx.clearRect(sx, sy, TILE_SIZE, TILE_SIZE);
    ctx.font = `${fontWeight} ${rasterFontPx}px ${this.fontFamily}`;
    ctx.textBaseline = "middle";
    ctx.textAlign = "center";

    // Fit wide graphemes cleanly inside tile box so multi-codepoint emojis never clip
    const metrics = ctx.measureText(grapheme);
    const maxW = TILE_SIZE * 0.86;
    const measuredW = metrics.width || rasterFontPx * 0.6;
    const fit = measuredW > maxW ? maxW / measuredW : 1;

    if (isColorEmoji && mode !== "native") {
      // Rasterize color emoji then luminance-tint onto isolated scratch pixel buffer
      this._drawTintedEmojiIntoTile(ctx, grapheme, cx, cy, rasterFontPx, fit, colorKey);
    } else {
      ctx.fillStyle = colorKey === "native" ? "#ffffff" : colorKey;
      if (fit < 0.98) {
        ctx.translate(cx, cy);
        ctx.scale(fit, fit);
        ctx.fillText(grapheme, 0, 0);
      } else {
        ctx.fillText(grapheme, cx, cy);
      }
    }
    ctx.restore();

    const tile = {
      canvas,
      sx,
      sy,
      sw: TILE_SIZE,
      sh: TILE_SIZE,
      rasterFontPx,
      fit,
      glyphWidthRatio: (measuredW * fit) / rasterFontPx
    };

    this.tiles.set(key, tile);
    this.tileCount += 1;
    return tile;
  }

  _drawTintedEmojiIntoTile(targetCtx, grapheme, cx, cy, rasterFontPx, fit, tintColor) {
    if (!this._scratch) {
      this._scratch = createOffscreenCanvas(TILE_SIZE, TILE_SIZE, true);
    }
    const { canvas: sc, ctx: sctx } = this._scratch;
    sctx.save();
    sctx.clearRect(0, 0, TILE_SIZE, TILE_SIZE);
    sctx.font = `700 ${rasterFontPx}px ${this.fontFamily}`;
    sctx.textBaseline = "middle";
    sctx.textAlign = "center";
    sctx.fillStyle = "#ffffff";
    if (fit < 0.98) {
      sctx.translate(TILE_SIZE * 0.5, TILE_SIZE * 0.5);
      sctx.scale(fit, fit);
      sctx.fillText(grapheme, 0, 0);
    } else {
      sctx.fillText(grapheme, TILE_SIZE * 0.5, TILE_SIZE * 0.5);
    }
    sctx.restore();

    const img = sctx.getImageData(0, 0, TILE_SIZE, TILE_SIZE);
    const px = img.data;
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
    sctx.putImageData(img, 0, 0);
    targetCtx.drawImage(sc, cx - TILE_SIZE * 0.5, cy - TILE_SIZE * 0.5);
  }
}

/**
 * Quantize an RGB/hex string to a compact step-24 palette key for fast dynamic atlas lookup.
 */
export function quantizeRgbColor(r, g, b, step = 24) {
  const qr = clamp(Math.round(r / step) * step, 0, 255);
  const qg = clamp(Math.round(g / step) * step, 0, 255);
  const qb = clamp(Math.round(b / step) * step, 0, 255);
  return `rgb(${qr},${qg},${qb})`;
}

export function parseColorTuple(colorStr) {
  if (!colorStr) return [255, 255, 255];
  if (colorStr.startsWith("#")) {
    const hex = colorStr.slice(1);
    if (hex.length === 3) {
      return [
        parseInt(hex[0] + hex[0], 16),
        parseInt(hex[1] + hex[1], 16),
        parseInt(hex[2] + hex[2], 16)
      ];
    }
    if (hex.length >= 6) {
      return [
        parseInt(hex.slice(0, 2), 16),
        parseInt(hex.slice(2, 4), 16),
        parseInt(hex.slice(4, 6), 16)
      ];
    }
  }
  const m = colorStr.match(/(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  if (m) {
    return [Number(m[1]), Number(m[2]), Number(m[3])];
  }
  return [255, 255, 255];
}
