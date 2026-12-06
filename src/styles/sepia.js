/**
 * Style E: Vintage Sepia
 * Natural archival silver-sepia palette powered by the shared Portrait Fidelity
 * Foundation: deep espresso darkroom shadows, restrained warm umber midtones,
 * and soft cream highlights without excessive yellow/orange clipping.
 */

import { clamp, lerp } from "../utils/canvas.js";
import {
  analyzePortraitFidelity,
  compensateGlyphInkTone,
  getCellFidelityTone
} from "./portraitFidelity.js";

const SEPIA_STOPS = [
  [0.0, [36, 25, 19]], // Deep darkroom espresso shadows (pupils, lashes, brows, hair)
  [0.26, [94, 69, 51]], // Rich dark umber (eye sockets, shaded cheeks, hair waves)
  [0.54, [162, 129, 101]], // Restrained warm sepia midtones (skin, lips, nose sides)
  [0.8, [214, 189, 160]], // Soft sunlit parchment (lit cheeks, forehead, nasal bridge)
  [1.0, [248, 238, 221]] // Archival cream highlights (sclera, catchlights, teeth)
];

function sampleSepiaPalette(tone) {
  const t = clamp(tone, 0, 1);
  for (let i = 0; i < SEPIA_STOPS.length - 1; i += 1) {
    const [t0, c0] = SEPIA_STOPS[i];
    const [t1, c1] = SEPIA_STOPS[i + 1];
    if (t <= t1 || i === SEPIA_STOPS.length - 2) {
      const k = clamp((t - t0) / Math.max(1e-5, t1 - t0), 0, 1);
      return [
        clamp(Math.round(lerp(c0[0], c1[0], k)), 0, 255),
        clamp(Math.round(lerp(c0[1], c1[1], k)), 0, 255),
        clamp(Math.round(lerp(c0[2], c1[2], k)), 0, 255)
      ];
    }
  }
  return SEPIA_STOPS[SEPIA_STOPS.length - 1][1];
}

export const sepiaStyle = {
  id: "sepia",
  name: "Vintage Sepia",
  description: "Warm brown and archival cream tones with subtle photographic film grain.",
  swatches: ["#4e301c", "#b88254", "#f5e4c6"],
  background: "#0d0907",
  backdropGlyphColor: "rgba(196, 152, 108, 0.78)",
  particleColor: "rgba(245, 224, 192, 0.28)",
  spotlightColor: "rgba(245, 218, 178, 0.13)",
  glowOverlayColor: "#f7e7cc",
  glowTint: null,
  glowBaseAlpha: 0.22,
  lidColor: "#2e1d12",
  emojiMode: "tint",
  crt: false,
  flickerAmplitude: 0,
  grainAlpha: 0.052,
  vignetteAlpha: 0.56,
  usesPortraitFidelity: true,
  usesFacialDetail: false,
  usesAdaptiveGlyphs: false,
  fidelityUnderlayAlpha: 0.045,
  tintedUnderlay: true,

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
      0.95
    );

    const [ri, gi, bi] = sampleSepiaPalette(compTone);

    cell.styleColor = `rgb(${ri},${gi},${bi})`;
    cell.underlayR = ri;
    cell.underlayG = gi;
    cell.underlayB = bi;
    cell.styleTintHex =
      compTone < 0.34 ? "#7a5338" : compTone < 0.72 ? "#b88b64" : "#f5e4c6";
    cell.styleAlpha = cell.fade * (0.48 + 0.52 * Math.pow(compTone, 0.74));
  }
};
