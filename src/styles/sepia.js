/**
 * Style E: Vintage Sepia
 * Warm brown and cream archival film palette with subtle organic grain.
 */

import { clamp, lerp } from "../utils/canvas.js";

const DEEP_BROWN = [78, 48, 28];
const WARM_UMBER = [166, 114, 72];
const CREAM = [245, 228, 198];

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
  glowBaseAlpha: 0.36,
  lidColor: "#2e1d12",
  emojiMode: "tint",
  crt: false,
  flickerAmplitude: 0,
  grainAlpha: 0.078,
  vignetteAlpha: 0.66,

  mapCell(cell) {
    const t = clamp(cell.ink, 0, 1);
    let r;
    let g;
    let b;
    let bucketHex;

    if (t < 0.5) {
      const k = t / 0.5;
      r = lerp(DEEP_BROWN[0], WARM_UMBER[0], k);
      g = lerp(DEEP_BROWN[1], WARM_UMBER[1], k);
      b = lerp(DEEP_BROWN[2], WARM_UMBER[2], k);
      bucketHex = k < 0.5 ? "#7a4c2a" : "#c08956";
    } else {
      const k = (t - 0.5) / 0.5;
      r = lerp(WARM_UMBER[0], CREAM[0], k);
      g = lerp(WARM_UMBER[1], CREAM[1], k);
      b = lerp(WARM_UMBER[2], CREAM[2], k);
      bucketHex = k < 0.5 ? "#c08956" : "#f5e4c6";
    }

    const ri = clamp(Math.round(r), 0, 255);
    const gi = clamp(Math.round(g), 0, 255);
    const bi = clamp(Math.round(b), 0, 255);

    cell.styleColor = `rgb(${ri},${gi},${bi})`;
    cell.styleTintHex = bucketHex;
    cell.styleAlpha = cell.fade * (0.42 + 0.58 * Math.pow(t, 0.72));
  }
};
