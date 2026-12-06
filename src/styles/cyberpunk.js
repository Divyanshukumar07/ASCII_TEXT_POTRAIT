/**
 * Style D: Cyberpunk
 * Dual-track luminance-locked violet, neon pink, and selective cyan palette
 * powered by the shared Portrait Fidelity Foundation:
 *  - Deep violet anchors shadows, hair regions, background walls, and outer garments.
 *  - Neon pink models lips and warm facial midtone transitions.
 *  - Luminous cyan highlights appear selectively on bright facial planes
 *    (eye catchlights, nose bridge, cheekbones, forehead ridge, teeth).
 */

import { clamp, lerp, smoothstep } from "../utils/canvas.js";
import {
  analyzePortraitFidelity,
  compensateGlyphInkTone,
  getCellFidelityTone
} from "./portraitFidelity.js";

const BG_VIOLET_STOPS = [
  [0.0, [24, 10, 56]],
  [0.28, [78, 32, 152]],
  [0.55, [128, 72, 206]],
  [0.8, [166, 124, 232]],
  [1.0, [212, 198, 248]]
];

const FACE_CYBER_STOPS = [
  [0.0, [26, 10, 60]], // Deep dark violet (pupils, lashes, brows, deep creases)
  [0.24, [108, 36, 186]], // Rich electric violet (eye sockets, shaded cheeks)
  [0.46, [234, 56, 148]], // Neon pink-magenta (lips, warm facial midtones)
  [0.66, [226, 118, 206]], // Luminous rose-orchid transition
  [0.8, [68, 224, 248]], // Selective cyan highlights (cheekbones, nose bridge, brow)
  [1.0, [224, 252, 255]] // Ice-cyan specular peaks (sclera, catchlights, teeth)
];

function sampleStops(stops, tone) {
  const t = clamp(tone, 0, 1);
  for (let i = 0; i < stops.length - 1; i += 1) {
    const [t0, c0] = stops[i];
    const [t1, c1] = stops[i + 1];
    if (t <= t1 || i === stops.length - 2) {
      const k = clamp((t - t0) / Math.max(1e-5, t1 - t0), 0, 1);
      return [
        lerp(c0[0], c1[0], k),
        lerp(c0[1], c1[1], k),
        lerp(c0[2], c1[2], k)
      ];
    }
  }
  return stops[stops.length - 1][1];
}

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
  glowTint: "rgba(130, 52, 235, 0.02)",
  glowBaseAlpha: 0.2,
  lidColor: "#241238",
  emojiMode: "tint",
  crt: false,
  flickerAmplitude: 0,
  grainAlpha: 0.028,
  vignetteAlpha: 0.58,
  usesPortraitFidelity: true,
  usesFacialDetail: false,
  usesAdaptiveGlyphs: false,
  fidelityUnderlayAlpha: 0.035,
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

    const sw = cell.subjectWeight ?? 1;
    const fd = cell.fd ?? 1.0;
    const hairSuppress = 1 - clamp((cell.hair ?? 0) * 1.15, 0, 1);
    const faceZone = 1 - smoothstep(0.95, 1.55, fd);
    const subjectCue = smoothstep(0.54, 0.86, sw);
    const warmth = clamp(((cell.R ?? 0) - (cell.B ?? 0)) / 95, 0, 1);
    const warmFaceCue = smoothstep(0.1, 0.36, warmth) * smoothstep(0.46, 0.76, sw);
    const faceSalience = cell.eye
      ? 1.0
      : clamp(Math.max(faceZone * subjectCue, warmFaceCue * 0.95) * hairSuppress, 0, 1);

    const bgRgb = sampleStops(BG_VIOLET_STOPS, compTone);
    const faceRgb = sampleStops(FACE_CYBER_STOPS, compTone);
    let r = lerp(bgRgb[0], faceRgb[0], faceSalience);
    let g = lerp(bgRgb[1], faceRgb[1], faceSalience);
    let b = lerp(bgRgb[2], faceRgb[2], faceSalience);

    // Luminance-preserving selective neon-pink emphasis for lips and warm midtone cheeks
    const lipCue =
      clamp(((cell.R ?? 0) - (cell.G ?? 0)) / 85, 0, 1) *
      smoothstep(0.18, 0.42, compTone) *
      (1 - smoothstep(0.68, 0.84, compTone)) *
      faceSalience;
    if (lipCue > 0.02) {
      const yBefore = 0.299 * r + 0.587 * g + 0.114 * b;
      const w = lipCue * 0.32;
      const nr = lerp(r, 244, w);
      const ng = lerp(g, 52, w);
      const nb = lerp(b, 148, w);
      const yAfter = 0.299 * nr + 0.587 * ng + 0.114 * nb;
      const scale = yAfter > 1 ? yBefore / yAfter : 1;
      r = nr * scale;
      g = ng * scale;
      b = nb * scale;
    }

    const ri = clamp(Math.round(r), 0, 255);
    const gi = clamp(Math.round(g), 0, 255);
    const bi = clamp(Math.round(b), 0, 255);

    cell.styleColor = `rgb(${ri},${gi},${bi})`;
    cell.underlayR = ri;
    cell.underlayG = gi;
    cell.underlayB = bi;
    cell.styleTintHex =
      faceSalience < 0.35 || compTone < 0.34
        ? "#9b4dff"
        : compTone < 0.72
          ? "#ff2a85"
          : "#00f0ff";
    cell.styleAlpha = cell.fade * (0.48 + 0.52 * Math.pow(compTone, 0.74));
  }
};
