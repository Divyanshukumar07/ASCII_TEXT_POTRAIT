/**
 * Style D: Cyberpunk
 * Cyan, electric purple, and neon pink palette with controlled neon glow on a dark void.
 */

import { clamp, lerp } from "../utils/canvas.js";

const CYAN = [0, 240, 255];
const PINK = [255, 42, 133];
const PURPLE = [155, 77, 255];

export const cyberpunkStyle = {
  id: "cyberpunk",
  name: "Cyberpunk",
  description: "Cyan, violet, and neon pink gradients with controlled neon bloom.",
  swatches: ["#00f0ff", "#9b4dff", "#ff2a85"],
  background: "#05030b",
  backdropGlyphColor: "rgba(140, 92, 255, 0.75)",
  particleColor: "rgba(0, 240, 255, 0.35)",
  spotlightColor: "rgba(0, 240, 255, 0.14)",
  glowOverlayColor: "#8be9fd",
  glowTint: "rgba(168, 85, 247, 0.18)",
  glowBaseAlpha: 0.62,
  lidColor: "#241238",
  emojiMode: "tint",
  crt: false,
  flickerAmplitude: 0,
  grainAlpha: 0.035,
  vignetteAlpha: 0.64,

  mapCell(cell, cols, rows) {
    const t = clamp(cell.ink, 0, 1);
    const spatial = clamp((cell.c / Math.max(1, cols)) * 0.5 + (cell.r / Math.max(1, rows)) * 0.5, 0, 1);
    const edgeBoost = clamp(cell.edge * 0.5, 0, 0.4);
    const tone = clamp(t + edgeBoost * 0.35, 0, 1);

    let r;
    let g;
    let b;
    let bucketHex;

    if (tone < 0.45) {
      const k = tone / 0.45;
      r = lerp(PURPLE[0] * 0.65, PINK[0], k);
      g = lerp(PURPLE[1] * 0.65, PINK[1], k);
      b = lerp(PURPLE[2] * 0.75, PINK[2], k);
      bucketHex = k < 0.5 ? "#9b4dff" : "#ff2a85";
    } else if (tone < 0.78) {
      const k = (tone - 0.45) / 0.33;
      const mixSpatial = clamp(k * 0.75 + (1 - spatial) * 0.25, 0, 1);
      r = lerp(PINK[0], CYAN[0], mixSpatial);
      g = lerp(PINK[1], CYAN[1], mixSpatial);
      b = lerp(PINK[2], CYAN[2], mixSpatial);
      bucketHex = mixSpatial > 0.5 ? "#00f0ff" : "#ff2a85";
    } else {
      const k = (tone - 0.78) / 0.22;
      r = lerp(CYAN[0], 220, k * 0.65);
      g = lerp(CYAN[1], 252, k * 0.65);
      b = lerp(CYAN[2], 255, k * 0.65);
      bucketHex = "#00f0ff";
    }

    const ri = clamp(Math.round(r), 0, 255);
    const gi = clamp(Math.round(g), 0, 255);
    const bi = clamp(Math.round(b), 0, 255);

    cell.styleColor = `rgb(${ri},${gi},${bi})`;
    cell.styleTintHex = bucketHex;
    cell.styleAlpha = cell.fade * (0.42 + 0.58 * Math.pow(t, 0.72));
  }
};
