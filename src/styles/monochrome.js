/**
 * Style C: Clean Monochrome
 * Crisp studio silver-gelatin grayscale typography without CRT artifacts,
 * powered by the shared Portrait Fidelity Foundation (local opponent-chroma
 * identity separation, unclipped highlight headroom, single-pass multi-scale
 * structure, and optical ink-density compensation) with zero weight posterization.
 */

import { clamp } from "../utils/canvas.js";
import {
  analyzePortraitFidelity,
  compensateGlyphInkTone,
  getCellFidelityTone
} from "./portraitFidelity.js";

export const monochromeStyle = {
  id: "monochrome",
  name: "Clean Monochrome",
  description: "Crisp black & white studio typography without scanlines or flicker.",
  swatches: ["#000000", "#71717a", "#f4f4f5"],
  background: "#000000",
  backdropGlyphColor: "rgba(165, 165, 165, 0.72)",
  particleColor: "rgba(255, 255, 255, 0.22)",
  spotlightColor: "rgba(255, 255, 255, 0.09)",
  glowOverlayColor: "#ffffff",
  glowTint: null,
  glowBaseAlpha: 0.24,
  lidColor: "#1f1f1f",
  emojiMode: "mono",
  crt: false,
  flickerAmplitude: 0,
  grainAlpha: 0.025,
  vignetteAlpha: 0.52,
  usesPortraitFidelity: true,
  usesFacialDetail: false,
  usesAdaptiveGlyphs: false,
  fidelityUnderlayAlpha: 0.05,

  prepareContext(cells, cols, rows, textRenderer = null) {
    return analyzePortraitFidelity(cells, cols, rows, textRenderer);
  },

  mapCell(cell, _cols, _rows, context, textRenderer = null) {
    const fidelityTone = getCellFidelityTone(cell, context);
    cell.styleTone = fidelityTone;

    const compTone = compensateGlyphInkTone(
      fidelityTone,
      cell,
      context,
      textRenderer,
      1.0
    );

    const v = clamp(Math.round(34 + Math.pow(compTone, 0.84) * 221), 34, 255);
    const alphaScale = 0.48 + 0.52 * Math.pow(compTone, 0.74);

    cell.styleColor = `rgb(${v},${v},${v})`;
    cell.styleTintHex = "#ffffff";
    cell.styleAlpha = cell.isColorEmoji
      ? cell.fade * (0.28 + 0.72 * (v / 255))
      : cell.fade * alphaScale;
  }
};
