/**
 * Style A: Original Colors
 * Preserves authentic RGB tones sampled from the photograph with balanced contrast.
 */

import { clamp } from "../utils/canvas.js";

export const normalStyle = {
  id: "normal",
  name: "Original Colors",
  description: "Natural RGB colors sampled directly from your photo.",
  swatches: ["#f8fafc", "#f59e0b", "#60a5fa"],
  background: "#06070a",
  backdropGlyphColor: "rgba(210, 215, 225, 0.9)",
  particleColor: "rgba(255, 255, 255, 0.34)",
  spotlightColor: "rgba(255, 255, 255, 0.12)",
  glowOverlayColor: "#ffffff",
  glowTint: null,
  glowBaseAlpha: 0.48,
  lidColor: "#26262b",
  emojiMode: "native",
  crt: false,
  flickerAmplitude: 0,
  grainAlpha: 0.04,
  vignetteAlpha: 0.56,

  mapCell(cell) {
    const { R, G, B, ink, fade } = cell;
    const grey = (R + G + B) / 3;
    const sat = 1.28;
    let r = grey + (R - grey) * sat;
    let g = grey + (G - grey) * sat;
    let b = grey + (B - grey) * sat;

    const maxC = Math.max(r, g, b, 1);
    const kInk = clamp(ink, 0, 1);
    const value = 48 + Math.pow(kInk, 0.72) * 207;
    r = clamp(Math.round((r / maxC) * value), 0, 255);
    g = clamp(Math.round((g / maxC) * value), 0, 255);
    b = clamp(Math.round((b / maxC) * value), 0, 255);

    cell.styleColor = `rgb(${r},${g},${b})`;
    cell.styleTintHex = cell.styleColor;
    cell.styleAlpha = fade * (0.54 + 0.46 * Math.pow(kInk, 0.70));
  }
};
