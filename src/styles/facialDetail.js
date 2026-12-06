/**
 * Feature-aware facial detail analysis for non-color visual styles.
 *
 * Strictly isolated from Original Colors (normal.js) and from core image
 * preprocessing / distribution. Operates exclusively on precomputed per-cell
 * metadata during live style mapping to enhance monochrome/tinted portrait
 * legibility: local facial dynamic range, eye/brow dark-valley & catchlight
 * definition, jawline contour separation, and hair/garment texture clarity.
 */

import { clamp, lerp, smoothstep } from "../utils/canvas.js";
import { isWhitespaceGrapheme } from "../utils/unicode.js";

/**
 * Analyze local luminance percentiles and optional median glyph ink density
 * so non-color styles separate eyes, brows, nose, and lips naturally across
 * varied exposure levels without global brightness inflation.
 */
export function analyzeNonColorPortraitContext(cells, opts = {}, textRenderer = null) {
  if (!cells || cells.length === 0) {
    return { faceLo: 0.12, faceHi: 0.88, medianInkDensity: 0.42 };
  }

  const useFg = Boolean(opts?.useForegroundLuminanceAnalysis);
  const samples = [];

  if (useFg) {
    for (let i = 0; i < cells.length; i += 1) {
      const cell = cells[i];
      if (!Number.isFinite(cell.baseLum)) continue;
      if ((cell.subjectWeight ?? 1) > 0.45 || (cell.localActivity ?? 0) > 0.08) {
        samples.push(cell.baseLum);
      }
    }
    if (samples.length < 16) {
      samples.length = 0;
      for (let i = 0; i < cells.length; i += 1) {
        if (Number.isFinite(cells[i].baseLum)) {
          samples.push(cells[i].baseLum);
        }
      }
    }
  } else {
    for (let i = 0; i < cells.length; i += 1) {
      const cell = cells[i];
      if ((cell.fd ?? 1.5) <= 1.28 && Number.isFinite(cell.baseLum)) {
        samples.push(cell.baseLum);
      }
    }
  }

  let faceLo = 0.12;
  let faceHi = 0.88;
  if (samples.length >= 16) {
    samples.sort((a, b) => a - b);
    const loPct = useFg ? 0.08 : 0.09;
    const hiPct = useFg ? 0.94 : 0.93;
    faceLo = samples[Math.floor(samples.length * loPct)];
    faceHi = Math.max(faceLo + 0.18, samples[Math.floor(samples.length * hiPct)]);
  }

  let medianInkDensity = 0.42;
  if (useFg && textRenderer) {
    const seen = new Set();
    const densities = [];
    for (let i = 0; i < cells.length; i += 1) {
      const g = cells[i].glyph;
      if (!g || isWhitespaceGrapheme(g) || seen.has(g)) continue;
      seen.add(g);
      densities.push(textRenderer.getProfile(g).inkDensity);
    }
    if (densities.length > 0) {
      densities.sort((a, b) => a - b);
      medianInkDensity = densities[Math.floor(densities.length * 0.5)];
    }
  }

  return {
    faceLo,
    faceHi,
    medianInkDensity
  };
}

/**
 * Compute a style-specific non-color tonal value in [0, 1] preserving
 * facial recognition, eye/brow/nose/mouth contrast, jawline definition,
 * hair/sweater detail, and soft background separation.
 */
export function computeFacialDetailTone(cell, context, opts = {}) {
  const {
    faceBlend = 0.52,
    valleyBurn = 0.34,
    ridgeDodge = 0.28,
    edgeSculpt = 0.18,
    textureLift = 0.20,
    bgDim = 0.64,
    sCurve = 0.55,
    useForegroundLuminanceAnalysis = false
  } = opts;

  const baseTone = clamp(cell.ink ?? cell.lum ?? 0.5, 0, 1);
  const baseLum = Number.isFinite(cell.baseLum) ? cell.baseLum : baseTone;
  const fd = cell.fd ?? 1.5;
  const darkValley = cell.darkValley ?? 0;
  const brightRidge = cell.brightRidge ?? 0;
  const edge = cell.edge ?? 0;
  const localAct = cell.localActivity ?? 0;
  const detail = cell.detail ?? 0;
  const featContrast = cell.featureContrast ?? detail;

  const faceLo = context?.faceLo ?? 0.12;
  const faceHi = context?.faceHi ?? 0.88;
  const faceNorm = clamp((baseLum - faceLo) / Math.max(0.18, faceHi - faceLo), 0, 1);

  let tone;
  if (useForegroundLuminanceAnalysis) {
    // Data-driven feature focus avoids clipping close-up cheeks/jawlines outside fixed fd oval
    const featureFocus = cell.eye
      ? 1.18
      : clamp(0.45 + localAct * 1.4 + (darkValley + brightRidge) * 0.6, 0.45, 1.0);

    tone = lerp(baseTone, faceNorm, faceBlend * featureFocus);

    // Preserve authentic photographic polarity: dark creases burn darker, bright ridges lift brighter
    const burn = darkValley * valleyBurn * (0.28 + 0.72 * featureFocus);
    const dodge = brightRidge * ridgeDodge * (0.25 + 0.75 * featureFocus);
    tone = tone - burn + dodge;

    if (cell.eye) {
      tone += featContrast * 0.45;
    }

    if (edge > 0.10) {
      const sign = featContrast >= -0.01 ? 1 : -0.65;
      tone += edge * edgeSculpt * sign * (0.45 + 0.55 * featureFocus);
    }

    if (localAct >= 0.10 || cell.hair > 0) {
      tone += clamp(detail * 0.85 + featContrast * 0.55, -0.14, 0.18) * textureLift * 3.0;
    } else if (fd > 1.38 && !cell.eye) {
      const outerFade = smoothstep(1.38, 1.85, fd);
      tone *= lerp(1.0, bgDim, outerFade);
    }
  } else {
    // Legacy oval-guided non-color path kept identical for untouched styles
    const faceFocus = 1 - smoothstep(0.92, 1.52, fd);
    const eyeFocus = cell.eye ? 1.18 : faceFocus;

    tone = lerp(baseTone, faceNorm, faceBlend * faceFocus);

    const burn = darkValley * valleyBurn * (0.28 + 0.72 * eyeFocus);
    const dodge = brightRidge * ridgeDodge * (0.25 + 0.75 * eyeFocus);
    tone = tone - burn + dodge;

    if (cell.eye) {
      tone += featContrast * 0.45;
    }

    const jawBand = smoothstep(0.68, 0.92, fd) * (1 - smoothstep(1.12, 1.38, fd));
    if (edge > 0.10) {
      const sign = featContrast >= -0.01 ? 1 : -0.65;
      tone += edge * edgeSculpt * sign * (0.45 + 0.55 * jawBand);
    }

    if (fd > 1.18 && !cell.eye) {
      if (localAct >= 0.10 || cell.hair > 0) {
        tone += clamp(detail * 0.85 + featContrast * 0.55, -0.14, 0.18) * textureLift * 3.0;
      } else {
        const outerFade = smoothstep(1.18, 1.65, fd);
        tone *= lerp(1.0, bgDim, outerFade);
      }
    }
  }

  tone = clamp(tone, 0, 1);

  if (sCurve > 0) {
    const curved = tone * tone * (3 - 2 * tone);
    tone = lerp(tone, curved, sCurve);
  }

  return clamp(tone, 0, 1);
}
