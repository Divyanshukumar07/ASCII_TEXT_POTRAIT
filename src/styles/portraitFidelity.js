/**
 * Shared style-independent photographic portrait fidelity foundation.
 *
 * Reconstructs continuous photographic tone, local chromatic identity separation
 * (lips vs. skin, neutral sclera/teeth/catchlights vs. warm skin), unclipped
 * foreground exposure headroom, single-pass multi-scale facial structure, and
 * optical glyph ink-density compensation for non-color visual styles.
 *
 * Strictly read-only over imageProcessor/characterDistributor cell metadata and
 * never used by Original Colors (src/styles/normal.js).
 */

import { clamp, lerp, smoothstep } from "../utils/canvas.js";
import { isWhitespaceGrapheme } from "../utils/unicode.js";

function computeMaskedBoxMean5x5(src, mask, cols, rows) {
  const total = cols * rows;
  const hSum = new Float32Array(total);
  const hCnt = new Float32Array(total);
  const out = new Float32Array(total);

  for (let r = 0; r < rows; r += 1) {
    const rowOff = r * cols;
    for (let c = 0; c < cols; c += 1) {
      let sum = 0;
      let cnt = 0;
      for (let dx = -2; dx <= 2; dx += 1) {
        const cx = clamp(c + dx, 0, cols - 1);
        const i = rowOff + cx;
        if (mask[i]) {
          sum += src[i];
          cnt += 1;
        }
      }
      hSum[rowOff + c] = sum;
      hCnt[rowOff + c] = cnt;
    }
  }

  for (let r = 0; r < rows; r += 1) {
    const rowOff = r * cols;
    for (let c = 0; c < cols; c += 1) {
      const idx = rowOff + c;
      if (!mask[idx]) continue;
      let sum = 0;
      let cnt = 0;
      for (let dy = -2; dy <= 2; dy += 1) {
        const ry = clamp(r + dy, 0, rows - 1);
        const i = ry * cols + c;
        sum += hSum[i];
        cnt += hCnt[i];
      }
      out[idx] = cnt > 0 ? sum / cnt : src[idx];
    }
  }

  return out;
}

function resolveGridBounds(cells, cols, rows) {
  let maxC = (cols || 0) - 1;
  let maxR = (rows || 0) - 1;
  for (let i = 0; i < cells.length; i += 1) {
    const cell = cells[i];
    if ((cell.c ?? 0) > maxC) maxC = cell.c;
    if ((cell.r ?? 0) > maxR) maxR = cell.r;
  }
  return {
    safeCols: Math.max(1, maxC + 1),
    safeRows: Math.max(1, maxR + 1)
  };
}

/**
 * Analyze the precomputed cell grid once per portrait/style switch without mutating
 * any core image or distribution cell property.
 */
export function analyzePortraitFidelity(cells, cols, rows, textRenderer = null) {
  if (!cells || cells.length === 0) {
    return {
      cols: Math.max(1, cols || 1),
      rows: Math.max(1, rows || 1),
      tones: new Float32Array(0),
      macroTones: new Float32Array(0),
      structDeltas: new Float32Array(0),
      chromaContrasts: new Float32Array(0),
      present: new Uint8Array(0),
      blackPt: 0.08,
      whitePt: 0.90,
      medianInkDensity: 0.42
    };
  }

  const { safeCols, safeRows } = resolveGridBounds(cells, cols, rows);
  const total = safeCols * safeRows;

  const rg = new Float32Array(total);
  const yb = new Float32Array(total);
  const present = new Uint8Array(total);
  const cellAt = new Array(total);

  for (let i = 0; i < cells.length; i += 1) {
    const cell = cells[i];
    const c = clamp(cell.c ?? 0, 0, safeCols - 1);
    const r = clamp(cell.r ?? 0, 0, safeRows - 1);
    const idx = r * safeCols + c;
    const R = cell.R ?? 0;
    const G = cell.G ?? 0;
    const B = cell.B ?? 0;
    rg[idx] = (R - G) / 255;
    yb[idx] = (0.5 * (R + G) - B) / 255;
    present[idx] = 1;
    cellAt[idx] = cell;
  }

  // O(N) separable 5x5 local opponent chroma means
  const meanRg5 = computeMaskedBoxMean5x5(rg, present, safeCols, safeRows);
  const meanYb5 = computeMaskedBoxMean5x5(yb, present, safeCols, safeRows);

  const rawPhotos = new Float32Array(cells.length);
  const chromaAdjs = new Float32Array(cells.length);
  const baseLums = new Float32Array(cells.length);
  const fgSamples = [];

  for (let i = 0; i < cells.length; i += 1) {
    const cell = cells[i];
    const c = clamp(cell.c ?? 0, 0, safeCols - 1);
    const r = clamp(cell.r ?? 0, 0, safeRows - 1);
    const idx = r * safeCols + c;

    const R = cell.R ?? 0;
    const G = cell.G ?? 0;
    const B = cell.B ?? 0;
    const fallbackLum = (0.299 * R + 0.587 * G + 0.114 * B) / 255;
    const baseLum = Number.isFinite(cell.baseLum)
      ? clamp(cell.baseLum, 0, 1)
      : clamp(cell.ink ?? cell.lum ?? fallbackLum, 0, 1);

    const dRg = rg[idx] - meanRg5[idx];
    const dYb = yb[idx] - meanYb5[idx];
    const redExcess = clamp((R - 0.5 * (G + B)) / 255, 0, 1);

    // Zero on pure grayscale images; separates rosy lips & warm skin from sclera/teeth/catchlights
    const chromaAdj =
      -0.15 * redExcess -
      0.12 * clamp(dRg, -0.35, 0.35) +
      0.045 * clamp(dYb, -0.35, 0.35) * smoothstep(0.18, 0.78, baseLum);

    const subjectWeight = cell.subjectWeight ?? 1;
    const subjectScale = 0.44 + 0.56 * subjectWeight;
    const rawPhoto = clamp(baseLum + chromaAdj, 0, 1) * subjectScale;

    rawPhotos[i] = rawPhoto;
    chromaAdjs[i] = chromaAdj;
    baseLums[i] = baseLum;

    if (subjectWeight > 0.58 || (cell.localActivity ?? 0) > 0.14) {
      fgSamples.push(rawPhoto);
    }
  }

  let blackPt = 0.08;
  let whitePt = 0.90;
  const pctPool = fgSamples.length >= 16 ? fgSamples : Array.from(rawPhotos);
  if (pctPool.length >= 2) {
    pctPool.sort((a, b) => a - b);
    blackPt = pctPool[Math.floor((pctPool.length - 1) * 0.02)];
    whitePt = Math.max(
      blackPt + 0.24,
      pctPool[Math.floor((pctPool.length - 1) * 0.99)]
    );
  }
  const span = Math.max(0.24, whitePt - blackPt);

  const tones = new Float32Array(total);
  const macroTones = new Float32Array(total);
  const structDeltas = new Float32Array(total);
  const chromaContrasts = new Float32Array(total);

  for (let i = 0; i < cells.length; i += 1) {
    const cell = cells[i];
    const c = clamp(cell.c ?? 0, 0, safeCols - 1);
    const r = clamp(cell.r ?? 0, 0, safeRows - 1);
    const idx = r * safeCols + c;

    const rawPhoto = rawPhotos[i];
    const normPhoto = clamp((rawPhoto - blackPt) / span, 0, 1);
    const macro = clamp(rawPhoto * 0.52 + normPhoto * 0.48, 0, 1);
    const macroHeadroom = macro <= 0.72 ? macro : 0.72 + (macro - 0.72) * 0.68;

    // Single-pass calibrated multi-scale facial structure directly from clean luminance residuals
    const eyeMult = cell.eye ? 1.2 : 1.0;
    const fine = cell.detail ?? 0;
    const feat = cell.featureContrast ?? fine;
    const broad = cell.broadDetail ?? 0;
    const localStruct = (fine * 0.46 + feat * 0.68 + broad * 0.28) * eyeMult;
    const structLift =
      localStruct >= 0
        ? localStruct * (0.90 - 0.25 * smoothstep(0.74, 1.0, macroHeadroom))
        : localStruct * 1.12;

    const tone = clamp(macroHeadroom + structLift, 0, 1);
    tones[idx] = tone;
    macroTones[idx] = macroHeadroom;
    structDeltas[idx] = structLift;
    chromaContrasts[idx] = chromaAdjs[i];
  }

  let medianInkDensity = 0.42;
  if (textRenderer) {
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
    cols: safeCols,
    rows: safeRows,
    tones,
    macroTones,
    structDeltas,
    chromaContrasts,
    present,
    blackPt,
    whitePt,
    medianInkDensity
  };
}

/**
 * Retrieve reconstructed photographic fidelity tone in [0, 1] for a cell.
 * Uses analyzed context lookup when available, with deterministic standalone fallback.
 */
export function getCellFidelityTone(cell, context) {
  if (context && context.tones && context.cols > 0) {
    const c = cell.c ?? 0;
    const r = cell.r ?? 0;
    if (c >= 0 && r >= 0 && c < context.cols && r < context.rows) {
      const idx = r * context.cols + c;
      if (!context.present || context.present[idx]) {
        return context.tones[idx];
      }
    }
  }

  const R = cell.R ?? 0;
  const G = cell.G ?? 0;
  const B = cell.B ?? 0;
  const fallbackLum = (0.299 * R + 0.587 * G + 0.114 * B) / 255;
  const baseLum = Number.isFinite(cell.baseLum)
    ? clamp(cell.baseLum, 0, 1)
    : clamp(cell.ink ?? cell.lum ?? fallbackLum, 0, 1);
  const redExcess = clamp((R - 0.5 * (G + B)) / 255, 0, 1);
  const subjectScale = 0.44 + 0.56 * (cell.subjectWeight ?? 1);
  const macro = clamp(baseLum - 0.15 * redExcess, 0, 1) * subjectScale;
  const macroHeadroom = macro <= 0.72 ? macro : 0.72 + (macro - 0.72) * 0.68;

  const eyeMult = cell.eye ? 1.2 : 1.0;
  const fine = cell.detail ?? 0;
  const feat = cell.featureContrast ?? fine;
  const broad = cell.broadDetail ?? 0;
  const localStruct = (fine * 0.46 + feat * 0.68 + broad * 0.28) * eyeMult;
  const structLift =
    localStruct >= 0
      ? localStruct * (0.90 - 0.25 * smoothstep(0.74, 1.0, macroHeadroom))
      : localStruct * 1.12;

  return clamp(macroHeadroom + structLift, 0, 1);
}

/**
 * Gently equalize perceptual luminance across thin vs. wide glyphs without lifting
 * deep dark facial landmarks or clipping near-white highlights.
 */
export function compensateGlyphInkTone(tone, cell, context, textRenderer, strength = 1.0) {
  if (!textRenderer || !cell?.glyph || isWhitespaceGrapheme(cell.glyph) || strength <= 0) {
    return tone;
  }

  const glyphInk = textRenderer.getProfile(cell.glyph).inkDensity;
  const refInk = context?.medianInkDensity || 0.42;
  const rawComp = clamp(Math.pow(refInk / Math.max(0.14, glyphInk), 0.34), 0.88, 1.18);
  const gate =
    smoothstep(0.10, 0.32, tone) *
    (1 - 0.55 * smoothstep(0.76, 0.98, tone)) *
    clamp(strength, 0, 1);

  return clamp(tone * lerp(1.0, rawComp, gate), 0, 1);
}
