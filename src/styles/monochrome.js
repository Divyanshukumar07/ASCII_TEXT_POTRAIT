/**
 * Style C: Clean Monochrome
 * Crisp pure-black and white/grey editorial typography with zero CRT effects or flicker.
 */

import { clamp } from "../utils/canvas.js";

export const monochromeStyle = {
  id: "monochrome",
  name: "Clean Monochrome",
  description: "Crisp black & white studio typography without scanlines or flicker.",
  swatches: ["#000000", "#71717a", "#f4f4f5"],
  background: "#000000",
  backdropGlyphColor: "rgba(165, 165, 165, 0.75)",
  particleColor: "rgba(255, 255, 255, 0.22)",
  spotlightColor: "rgba(255, 255, 255, 0.10)",
  glowOverlayColor: "#ffffff",
  glowTint: null,
  glowBaseAlpha: 0.28,
  lidColor: "#1f1f1f",
  emojiMode: "mono",
  crt: false,
  flickerAmplitude: 0,
  grainAlpha: 0.025,
  vignetteAlpha: 0.5,

  mapCell(cell) {
    const t = clamp(Math.pow(cell.ink, 0.88), 0, 1);
    const v = clamp(Math.round(26 + t * 229), 24, 255);

    const alphaScale = 0.42 + 0.58 * Math.pow(clamp(cell.ink, 0, 1), 0.72);
    cell.styleColor = `rgb(${v},${v},${v})`;
    cell.styleTintHex = "#ffffff";
    cell.styleAlpha = cell.isColorEmoji ? cell.fade * (v / 255) : cell.fade * alphaScale;
  }
};
