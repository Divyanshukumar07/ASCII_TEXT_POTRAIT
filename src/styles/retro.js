/**
 * Style B: 80s Retro CRT
 * Authentic 1980s black-and-white monochrome phosphor terminal aesthetic.
 * Strictly pure black background, white/grey glyphs only, subtle phosphor glow,
 * vintage horizontal scanlines, subtle flicker, and optional film grain.
 */

import { clamp } from "../utils/canvas.js";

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
  glowBaseAlpha: 0.52,
  lidColor: "#1e1e1e",
  emojiMode: "mono",
  crt: true,
  flickerAmplitude: 0.028,
  grainAlpha: 0.06,
  vignetteAlpha: 0.72,

  mapCell(cell) {
    // High-contrast monochrome S-curve suitable for 80s phosphor displays
    const raw = clamp((cell.ink - 0.04) / 0.92, 0, 1);
    const boosted = raw * raw * (3 - 2 * raw);
    const v = clamp(Math.round(24 + boosted * 231), 22, 255);

    const alphaScale = 0.42 + 0.58 * Math.pow(clamp(cell.ink, 0, 1), 0.72);
    cell.styleColor = `rgb(${v},${v},${v})`;
    cell.styleTintHex = "#ffffff";
    // Modulate emoji alpha in mono mode using grayscale brightness
    cell.styleAlpha = cell.isColorEmoji ? cell.fade * (v / 255) : cell.fade * alphaScale;
  }
};
