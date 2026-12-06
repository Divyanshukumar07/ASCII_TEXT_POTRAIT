/**
 * Style B: 80s Retro CRT
 * Authentic 1980s P4 monochrome phosphor monitor aesthetic powered by the shared
 * Portrait Fidelity Foundation. Strictly pure black background and monochrome
 * grayscale (R === G === B) with horizontal CRT scanlines, subtle flicker,
 * controlled phosphor glow, and full facial recognition without square cell tiles.
 */

import { clamp } from "../utils/canvas.js";
import {
  analyzePortraitFidelity,
  compensateGlyphInkTone,
  getCellFidelityTone
} from "./portraitFidelity.js";

export const retroStyle = {
  id: "retro",
  name: "80s Retro CRT",
  description: "Pure black & white phosphor monitor with scanlines and subtle flicker.",
  swatches: ["#000000", "#9ca3af", "#ffffff"],
  background: "#000000",
  backdropGlyphColor: "rgba(180, 180, 180, 0.8)",
  particleColor: "rgba(255, 255, 255, 0.25)",
  spotlightColor: "rgba(255, 255, 255, 0.11)",
  glowOverlayColor: "#ffffff",
  glowTint: null,
  glowBaseAlpha: 0.34,
  lidColor: "#1e1e1e",
  emojiMode: "mono",
  crt: true,
  flickerAmplitude: 0.024,
  grainAlpha: 0.045,
  vignetteAlpha: 0.62,
  usesPortraitFidelity: true,
  usesFacialDetail: false,
  usesAdaptiveGlyphs: false,
  fidelityUnderlayAlpha: 0.04,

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
      0.92
    );

    // Gentle midtone phosphor curve compensating for ~26% CRT scanline attenuation
    const phosphorTone = clamp(
      compTone <= 0.18
        ? compTone * 0.92
        : compTone <= 0.78
          ? 0.1656 + ((compTone - 0.18) / 0.6) * 0.6544
          : 0.82 + ((compTone - 0.78) / 0.22) * 0.18,
      0,
      1
    );

    const v = clamp(Math.round(28 + Math.pow(phosphorTone, 0.78) * 227), 28, 255);
    const alphaScale = 0.46 + 0.54 * Math.pow(phosphorTone, 0.7);

    cell.styleColor = `rgb(${v},${v},${v})`;
    cell.styleTintHex = "#ffffff";
    cell.styleAlpha = cell.isColorEmoji
      ? cell.fade * (0.28 + 0.72 * (v / 255))
      : cell.fade * alphaScale;
  }
};
