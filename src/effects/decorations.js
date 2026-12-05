/**
 * Separate Emoji-Aware Decoration Layer.
 *
 * Parses decorative emoji intent (hearts, stars, butterflies, flowers, moon, fire),
 * places intentional motifs and subtle floating accents harmoniously around the
 * portrait framing, excludes the face & central facial zone, caches styled sprites
 * in GlyphAtlas, and animates smoothly with zero per-frame allocations.
 */

import { clamp, hash2 } from "../utils/canvas.js";
import { DECORATION_CATEGORIES } from "../utils/unicode.js";

const STYLE_DECORATION_PALETTES = {
  normal: {
    mode: "native",
    colors: ["#ffffff"]
  },
  retro: {
    mode: "mono",
    colors: ["#ffffff", "#d4d4d8", "#a1a1aa"]
  },
  monochrome: {
    mode: "mono",
    colors: ["#ffffff", "#e4e4e7", "#a1a1aa"]
  },
  cyberpunk: {
    mode: "tint",
    colors: ["#00f0ff", "#ff2a85", "#a855f7"]
  },
  sepia: {
    mode: "tint",
    colors: ["#f5e4c6", "#cfa276", "#9a6840"]
  }
};

const CATEGORY_LABELS = {
  [DECORATION_CATEGORIES.HEARTS]: "Hearts",
  [DECORATION_CATEGORIES.STARS]: "Stars & Sparkles",
  [DECORATION_CATEGORIES.BUTTERFLIES]: "Butterflies",
  [DECORATION_CATEGORIES.FLOWERS]: "Floral",
  [DECORATION_CATEGORIES.MOON]: "Crescent Moon",
  [DECORATION_CATEGORIES.FIRE]: "Ember & Fire"
};

export function describeDecorationIntent(decorations) {
  if (!decorations || !decorations.hasDecorations) {
    return "No decorative emojis";
  }
  return decorations.categories
    .slice(0, 3)
    .map((cat) => CATEGORY_LABELS[cat] || cat)
    .join(" · ");
}

export class DecorationEngine {
  constructor() {
    this.items = [];
    this.lastActiveCount = 0;
  }

  clear() {
    this.items.length = 0;
    this.lastActiveCount = 0;
  }

  /**
   * Precompute intentional decorative motifs around the portrait silhouette.
   * Called ONLY when text, portrait geometry, density, size, or style changes.
   */
  rebuild({
    decorations,
    layout,
    stageW,
    stageH,
    activeFace,
    style,
    atlas,
    density = 65,
    sizeScale = 1.0
  }) {
    this.items.length = 0;
    this.lastActiveCount = 0;

    if (!decorations || !decorations.hasDecorations || !layout) {
      return;
    }

    const { offsetX, offsetY, portraitW, portraitH } = layout;
    const baseUnit = clamp(Math.min(portraitW, portraitH) * 0.055, 16, 40) * clamp(sizeScale, 0.55, 1.7);
    const densityFactor = clamp(density, 20, 100) / 100;
    const pad = Math.max(20, baseUnit * 0.75);
    const maxStageX = Math.max(pad + 1, (stageW || offsetX + portraitW) - pad);
    const maxStageY = Math.max(pad + 1, (stageH || offsetY + portraitH) - pad);

    // Face safe-exclusion ellipse in stage coordinates (keeps face completely unobstructed)
    const faceCx = offsetX + (activeFace?.x ?? 0.5) * portraitW;
    const faceCy = offsetY + (activeFace?.y ?? 0.42) * portraitH;
    const safeRx = Math.max(portraitW * 0.28, (activeFace?.w ?? 0.2) * portraitW * 1.48);
    const safeRy = Math.max(portraitH * 0.30, (activeFace?.h ?? 0.26) * portraitH * 1.42);

    const isInsideFaceSafeZone = (px, py) => {
      const dx = (px - faceCx) / safeRx;
      const dy = (py - faceCy) / safeRy;
      return dx * dx + dy * dy < 1.0;
    };

    const categories = decorations.categories;
    const secondarySlots = [
      { nx: 0.88, ny: 0.16, scale: 0.54, drift: "float" },
      { nx: 0.10, ny: 0.54, scale: 0.48, drift: "float" },
      { nx: 0.90, ny: 0.52, scale: 0.46, drift: "float" },
      { nx: 0.16, ny: 0.84, scale: 0.42, drift: "rise" },
      { nx: 0.84, ny: 0.82, scale: 0.44, drift: "rise" },
      { nx: 0.24, ny: 0.10, scale: 0.36, drift: "twinkle" },
      { nx: 0.76, ny: 0.11, scale: 0.38, drift: "twinkle" },
      { nx: 0.06, ny: 0.34, scale: 0.36, drift: "float" },
      { nx: 0.94, ny: 0.36, scale: 0.36, drift: "float" }
    ];

    const maxSecondary = Math.round(2 + densityFactor * 6);
    let slotCursor = 0;

    // 1. Primary Hero Motif(s): intentional corner anchor (upper-left first, then upper-right)
    for (let ci = 0; ci < categories.length; ci += 1) {
      const cat = categories[ci];
      const glyph = decorations.glyphs[cat]?.[0];
      if (!glyph) continue;

      const anchor =
        ci === 0
          ? { nx: 0.11, ny: 0.15, scale: 1.0 }
          : ci === 1
          ? { nx: 0.88, ny: 0.17, scale: 0.82 }
          : secondarySlots[slotCursor++ % secondarySlots.length];

      const pos = this._projectSafePoint(
        offsetX,
        offsetY,
        portraitW,
        portraitH,
        anchor.nx,
        anchor.ny,
        faceCx,
        faceCy,
        safeRx,
        safeRy,
        isInsideFaceSafeZone,
        pad,
        maxStageX,
        maxStageY
      );

      this.items.push(
        this._createItem({
          category: cat,
          glyph,
          x: pos.x,
          y: pos.y,
          size: baseUnit * anchor.scale * (cat === DECORATION_CATEGORIES.MOON ? 1.15 : 1.0),
          alpha: ci === 0 ? 0.88 : 0.74,
          motionType: this._motionForCategory(cat),
          seed: hash2(ci + 1, glyph.codePointAt(0) || 7),
          colorIndex: ci
        })
      );
    }

    // 2. Supporting secondary accents proportional to density and category intent
    const accentCount = clamp(
      Math.round((maxSecondary - Math.max(0, categories.length - 1))),
      1,
      secondarySlots.length
    );

    for (let si = 0; si < accentCount; si += 1) {
      const cat = categories[si % categories.length];
      const glyphs = decorations.glyphs[cat] || [];
      const glyph = glyphs[si % glyphs.length];
      if (!glyph) continue;

      const slot = secondarySlots[(slotCursor + si) % secondarySlots.length];
      const pos = this._projectSafePoint(
        offsetX,
        offsetY,
        portraitW,
        portraitH,
        slot.nx,
        slot.ny,
        faceCx,
        faceCy,
        safeRx,
        safeRy,
        isInsideFaceSafeZone,
        pad,
        maxStageX,
        maxStageY
      );

      const useSparkleAccent =
        cat === DECORATION_CATEGORIES.STARS ||
        cat === DECORATION_CATEGORIES.MOON ||
        (cat === DECORATION_CATEGORIES.HEARTS && si % 2 === 1 && densityFactor > 0.55);

      this.items.push(
        this._createItem({
          category: cat,
          glyph: cat === DECORATION_CATEGORIES.MOON ? "✨" : glyph,
          x: pos.x,
          y: pos.y,
          size: baseUnit * slot.scale,
          alpha: clamp(0.42 + hash2(si, 11) * 0.32, 0.35, 0.78),
          motionType: useSparkleAccent ? "twinkle" : this._motionForCategory(cat),
          seed: hash2(si + 13, (glyph.codePointAt(0) || 17) + si),
          colorIndex: si + 1
        })
      );
    }

    this.rebindStyleTiles(style, atlas);
  }

  _motionForCategory(cat) {
    switch (cat) {
      case DECORATION_CATEGORIES.STARS:
        return "twinkle";
      case DECORATION_CATEGORIES.BUTTERFLIES:
        return "flutter";
      case DECORATION_CATEGORIES.FIRE:
        return "rise";
      case DECORATION_CATEGORIES.MOON:
        return "breathe";
      default:
        return "float";
    }
  }

  _projectSafePoint(
    offsetX,
    offsetY,
    portraitW,
    portraitH,
    nx,
    ny,
    faceCx,
    faceCy,
    safeRx,
    safeRy,
    isInsideFaceSafeZone,
    pad,
    maxStageX,
    maxStageY
  ) {
    let x = offsetX + nx * portraitW;
    let y = offsetY + ny * portraitH;

    // Push outside the facial safe zone along radial direction if portrait fills frame
    if (isInsideFaceSafeZone(x, y)) {
      const dx = x - faceCx || (nx < 0.5 ? -1 : 1);
      const dy = y - faceCy || -0.3;
      const len = Math.hypot(dx / safeRx, dy / safeRy) || 1;
      const push = 1.12 / len;
      x = faceCx + dx * push;
      y = faceCy + dy * push;
    }

    return {
      x: clamp(x, pad, maxStageX),
      y: clamp(y, pad, maxStageY)
    };
  }

  _createItem({ category, glyph, x, y, size, alpha, motionType, seed, colorIndex }) {
    return {
      category,
      glyph,
      x,
      y,
      size,
      alpha,
      motionType,
      phase: seed * Math.PI * 2,
      speed: 0.65 + seed * 0.7,
      tilt: (seed - 0.5) * 0.24,
      colorIndex,
      tile: null,
      accentColor: "#ffffff"
    };
  }

  /**
   * Re-bind cached GlyphAtlas tiles when visual style switches live.
   */
  rebindStyleTiles(style, atlas) {
    if (!style || !atlas || this.items.length === 0) return;
    const palette = STYLE_DECORATION_PALETTES[style.id] || STYLE_DECORATION_PALETTES.normal;

    for (let i = 0; i < this.items.length; i += 1) {
      const item = this.items[i];
      const color = palette.colors[item.colorIndex % palette.colors.length];
      item.accentColor = color;
      item.tile = atlas.getTile(
        item.glyph,
        true,
        palette.mode,
        color,
        true
      );
    }
  }

  /**
   * Render precomputed decorative motifs using cached atlas tiles.
   * Zero object allocations per frame.
   */
  render(ctx, t, motionFactor, style, enabled, animateDecorations, isExport = false) {
    if (!enabled || this.items.length === 0) {
      this.lastActiveCount = 0;
      return 0;
    }

    const activeMotion = animateDecorations && !isExport ? motionFactor : 0;
    const revealFade = isExport ? 1 : clamp((t - 0.35) / 1.1, 0, 1);
    if (revealFade <= 0.01) {
      this.lastActiveCount = 0;
      return 0;
    }

    ctx.save();
    let draws = 0;
    let rendered = 0;

    for (let i = 0; i < this.items.length; i += 1) {
      const item = this.items[i];
      if (!item.tile) continue;

      let x = item.x;
      let y = item.y;
      let scale = 1;
      let alpha = item.alpha * revealFade;

      if (activeMotion > 0) {
        const tm = t * item.speed * activeMotion;
        if (item.motionType === "float") {
          x += Math.sin(tm * 0.9 + item.phase) * 5.5;
          y += Math.cos(tm * 1.15 + item.phase) * 7.0;
        } else if (item.motionType === "twinkle") {
          const tw = 0.5 + 0.5 * Math.sin(tm * 2.4 + item.phase);
          scale = 0.86 + tw * 0.24;
          alpha *= 0.65 + tw * 0.35;
        } else if (item.motionType === "flutter") {
          x += Math.sin(tm * 1.1 + item.phase) * 8.0;
          y += Math.sin(tm * 2.1 + item.phase) * 4.5;
          scale = 0.9 + 0.14 * Math.sin(tm * 5.2 + item.phase);
        } else if (item.motionType === "rise") {
          const cycle = ((tm * 0.22 + item.phase) % 1 + 1) % 1;
          y -= cycle * 16;
          x += Math.sin(tm * 1.5 + item.phase) * 3.5;
          alpha *= Math.sin(cycle * Math.PI);
        } else if (item.motionType === "breathe") {
          y += Math.sin(tm * 0.7 + item.phase) * 3.5;
          scale = 0.96 + 0.06 * Math.sin(tm * 0.9 + item.phase);
        }
      }

      if (alpha <= 0.02) continue;

      const drawBox = (item.size / item.tile.rasterFontPx) * item.tile.sw * scale;
      ctx.globalAlpha = clamp(alpha, 0, 1);
      ctx.drawImage(
        item.tile.canvas,
        item.tile.sx,
        item.tile.sy,
        item.tile.sw,
        item.tile.sh,
        x - drawBox * 0.5,
        y - drawBox * 0.5,
        drawBox,
        drawBox
      );
      draws += 1;
      rendered += 1;
    }

    ctx.restore();
    this.lastActiveCount = rendered;
    return draws;
  }
}
