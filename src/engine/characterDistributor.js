/**
 * Character distribution algorithms for Typographic Portrait Studio.
 *
 * Separates two specialized distribution strategies:
 *   A. Single-character mode ("/", "@", "#", etc.):
 *      Maintains a dense, continuous single-glyph matrix with smooth tonal
 *      rendering and zero artificial checkerboard spaces.
 *   B. Multi-character / word mode ("I LOVE YOU", "DIVYANSHU", "LOVE FOREVER"):
 *      Preserves complete readable words in sequential phrase order with clean
 *      1-space gaps, consistent glyph sizing, anti-banding row staggering, and
 *      whole-word thinning outside core facial features.
 *
 * Separation of Concerns:
 *   - Image brightness, contrast, tonal curves, and sharpness come exclusively from
 *     the processed photograph and image/quality settings.
 *   - Distribution Intensity (0-100%, default 70%) strictly controls typography
 *     coverage uniformity, selective peripheral thinning, and phrase stagger.
 */

import { DISTRIBUTION_MODES, PORTRAIT_QUALITIES } from "../config/defaults.js";
import { clamp, lerp } from "../utils/canvas.js";
import { isWhitespaceGrapheme } from "../utils/unicode.js";

// Normalized 8x8 Bayer ordered dither matrix prevents grid artifacts and banding
const BAYER_8X8 = [
  [0, 32, 8, 40, 2, 34, 10, 42],
  [48, 16, 56, 24, 50, 18, 58, 26],
  [12, 44, 4, 36, 14, 46, 6, 38],
  [60, 28, 52, 20, 62, 30, 54, 22],
  [3, 35, 11, 43, 1, 33, 9, 41],
  [51, 19, 59, 27, 49, 17, 57, 25],
  [15, 47, 7, 39, 13, 45, 5, 37],
  [63, 31, 55, 23, 61, 29, 53, 21]
].map((row) => row.map((v) => (v + 0.5) / 64));

const PHI = 0.6180339887498949;
const SILVER = 0.4142135623730951;

const QUALITY_PROFILES = {
  [PORTRAIT_QUALITIES.DETAILED]: {
    thinScale: 0.72,
    edgeBoost: 0.16,
    darkContrastPull: 0.80
  },
  [PORTRAIT_QUALITIES.BALANCED]: {
    thinScale: 1.0,
    edgeBoost: 0.14,
    darkContrastPull: 0.72
  },
  [PORTRAIT_QUALITIES.ARTISTIC]: {
    thinScale: 1.24,
    edgeBoost: 0.18,
    darkContrastPull: 0.65
  }
};

function isSingleGlyphInput(parsedText) {
  const words = parsedText?.words || [];
  return (
    parsedText?.uniqueGlyphs?.length === 1 &&
    words.length <= 1 &&
    (words[0]?.length ?? 1) === 1
  );
}

/**
 * Compute continuous fractional stagger offset per row without periodic lock.
 */
function rowPhaseOffset(r) {
  const wave = Math.sin(r * 0.41) * 0.22 + Math.cos(r * 0.17) * 0.14;
  const v = (r * PHI + wave) % 1;
  return v < 0 ? v + 1 : v;
}

/**
 * Compute photographic cell ink strictly from the processed image and Portrait Quality.
 * Strictly independent of distributionIntensity and preserves smooth facial tonal range.
 */
function computeCellPhotoTone(cell, qProfile) {
  const tonal = cell.lum;
  const edge = cell.edge;
  const darkValley =
    cell.darkValley ?? (cell.detail < -0.025 ? clamp(-cell.detail * 4.2, 0, 1) : 0);
  const brightRidge =
    cell.brightRidge ?? (cell.detail > 0.025 ? clamp(cell.detail * 3.8, 0, 1) : 0);
  const localAct =
    cell.localActivity ?? clamp(edge * 0.85 + (darkValley + brightRidge) * 0.45, 0, 1);
  const fd = cell.fd ?? 1.0;

  // Gentle peripheral vignette when un-cutout; avoids collapsing shadows into blank holes
  const effectiveTone = clamp(tonal * (0.44 + 0.56 * cell.subjectWeight), 0, 1);

  const baseCurve = 0.14 + 0.86 * Math.pow(effectiveTone, 0.88);
  const ridgeLift =
    (edge * qProfile.edgeBoost + brightRidge * 0.12) *
    ((cell.featureContrast ?? cell.detail) >= -0.015 ? 1 : 0.25);
  const darkSculpt = darkValley * 0.18 * qProfile.darkContrastPull;
  const ink = clamp(baseCurve + ridgeLift - darkSculpt, 0.10, 1);

  const featureScore = clamp(
    edge * 0.85 + darkValley * 0.72 + brightRidge * 0.55 + (cell.eye ? 0.65 : 0),
    0,
    1
  );

  return {
    ink,
    effectiveTone,
    localAct,
    fd,
    featureScore
  };
}

/**
 * Assign glyphs cleanly using separated single-character and multi-word strategies.
 */
export function distributeCharacters({
  grid,
  cells,
  rows,
  cols,
  parsedText,
  textRenderer,
  mode,
  density,
  distributionIntensity = 70,
  qualityPreset = PORTRAIT_QUALITIES.BALANCED
}) {
  if (!cells || cells.length === 0) return;

  const intensityNorm = clamp(distributionIntensity, 0, 100) / 100;
  const densityNorm = clamp(density, 20, 100) / 100;
  const qProfile = QUALITY_PROFILES[qualityPreset] || QUALITY_PROFILES.balanced;

  if (isSingleGlyphInput(parsedText)) {
    applySingleGlyphDistribution(
      grid,
      rows,
      cols,
      parsedText.uniqueGlyphs[0],
      textRenderer,
      densityNorm,
      intensityNorm,
      qProfile,
      mode
    );
  } else {
    applyMultiWordDistribution(
      grid,
      rows,
      cols,
      parsedText,
      textRenderer,
      densityNorm,
      intensityNorm,
      qProfile,
      mode
    );
  }
}

/**
 * Strategy A: Single-character raster portrait ("/", "@", "#", etc.).
 * Preserves full dense facial structure with smooth Bayer tapering only in outer low-detail areas.
 */
function applySingleGlyphDistribution(
  grid,
  rows,
  cols,
  glyph,
  textRenderer,
  densityNorm,
  intensityNorm,
  qProfile,
  mode
) {
  const token = isWhitespaceGrapheme(glyph) ? "*" : glyph;
  const profile = textRenderer.getProfile(token);

  // Only thin outside core portrait features when intensity > 34%; facial interior stays 100% solid
  const activeRatio = intensityNorm <= 0.34 ? 0 : (intensityNorm - 0.34) / 0.66;
  const peripheralCut =
    mode === DISTRIBUTION_MODES.REPEATING
      ? activeRatio * 0.38 * qProfile.thinScale
      : activeRatio * lerp(0.40, 0.72, 1 - densityNorm * 0.45) * qProfile.thinScale;

  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const cell = grid[r][c];
      if (!cell) continue;

      const metrics = computeCellPhotoTone(cell, qProfile);

      // Preserve 100% of face, eyes, hairline details, and illuminated torso contours.
      // Thin only flat peripheral surroundings smoothly with 8x8 Bayer ordered dithering.
      let thinned = false;
      if (
        peripheralCut > 0.01 &&
        !cell.eye &&
        metrics.fd > 1.08 &&
        metrics.featureScore < 0.22
      ) {
        const saliency =
          metrics.effectiveTone *
          (metrics.localAct < 0.08 ? 0.55 + 0.45 * cell.subjectWeight : 1.0);
        if (saliency < peripheralCut) {
          const bayer = BAYER_8X8[r & 7][c & 7];
          const fillProb = clamp(
            (saliency / Math.max(0.06, peripheralCut)) * (0.28 + 0.72 * densityNorm),
            0,
            1
          );
          if (bayer > fillProb) {
            thinned = true;
          }
        }
      }

      if (thinned) {
        cell.glyph = " ";
        cell.ink = 0;
        cell.isColorEmoji = false;
        cell.widthRatio = 0.6;
      } else {
        cell.glyph = token;
        cell.ink = metrics.ink;
        cell.isColorEmoji = profile.isColorEmoji;
        cell.widthRatio = profile.widthRatio;
      }

      cell.glyphScale = 1;
      cell.tierIdx = 1;
      cell.tierScale = 1;
      cell.isBold = false;
    }
  }
}

/**
 * Evaluate whether an entire multi-character word span lies in a low-saliency peripheral region
 * suitable for clean whole-word thinning (never deleting individual letters mid-word).
 */
function shouldThinWholeWordSpan(
  rowCells,
  startCol,
  wordLen,
  rowIndex,
  cols,
  metricsCache,
  peripheralCut,
  densityNorm
) {
  if (peripheralCut <= 0.01) return false;

  let toneSum = 0;
  let count = 0;
  let maxFeature = 0;
  let minFd = 99;
  let anyEye = false;
  let maxLocalAct = 0;

  const endCol = Math.min(cols, startCol + wordLen);
  for (let k = startCol; k < endCol; k += 1) {
    const cell = rowCells[k];
    if (!cell) break;
    const m = metricsCache[k];
    toneSum += m.effectiveTone;
    if (m.featureScore > maxFeature) maxFeature = m.featureScore;
    if (m.fd < minFd) minFd = m.fd;
    if (m.localAct > maxLocalAct) maxLocalAct = m.localAct;
    if (cell.eye) anyEye = true;
    count += 1;
  }

  if (count === 0 || anyEye || minFd <= 1.05 || maxFeature >= 0.24) {
    return false;
  }

  const avgTone = toneSum / count;
  const wordSaliency = avgTone * (maxLocalAct < 0.09 ? 0.58 + 0.42 * rowCells[startCol].subjectWeight : 1.0);
  if (wordSaliency >= peripheralCut) {
    return false;
  }

  const wordSlot = Math.floor(startCol / Math.max(2, wordLen + 1));
  const bayer = BAYER_8X8[rowIndex & 7][wordSlot & 7];
  const fillProb = clamp(
    (wordSaliency / Math.max(0.06, peripheralCut)) * (0.28 + 0.72 * densityNorm),
    0,
    1
  );
  return bayer > fillProb;
}

/**
 * Strategy B: Multi-word / multi-character placement ("I LOVE YOU", "DIVYANSHU", "LOVE FOREVER").
 * Preserves sequential word order, unbroken words, clean single-space word gaps, uniform glyph size,
 * and organic row phase offset so text stays readable without horizontal wallpaper lock.
 */
function applyMultiWordDistribution(
  grid,
  rows,
  cols,
  parsedText,
  textRenderer,
  densityNorm,
  intensityNorm,
  qProfile,
  mode
) {
  const { words, repeatLines } = parsedText;
  const fallbackWords = words.length > 0 ? words : [["*"]];
  const wCount = fallbackWords.length;
  const multiline = repeatLines.length > 1;

  // Build ordered circular phrase buffer: preserves exact user word order and spacing
  const phraseStream = [];
  for (let wi = 0; wi < wCount; wi += 1) {
    for (let gi = 0; gi < fallbackWords[wi].length; gi += 1) {
      phraseStream.push(fallbackWords[wi][gi]);
    }
    phraseStream.push(" ");
  }
  const streamLen = Math.max(1, phraseStream.length);

  // Coverage transition strictly controlled by distributionIntensity:
  // 0-34%  -> 0 peripheral cut (uniform full typography coverage)
  // 35-69% -> moderate selective peripheral thinning (balanced structure)
  // 70-100% -> stronger peripheral whole-word thinning (silhouette emerges cleanly)
  const activeRatio = intensityNorm <= 0.34 ? 0 : (intensityNorm - 0.34) / 0.66;
  const peripheralCut =
    mode === DISTRIBUTION_MODES.REPEATING
      ? activeRatio * 0.40 * qProfile.thinScale
      : activeRatio * lerp(0.42, 0.76, 1 - densityNorm * 0.42) * qProfile.thinScale;
  const staggerFactor = lerp(0.18, 1.0, intensityNorm);

  const metricsCache = new Array(cols);

  for (let r = 0; r < rows; r += 1) {
    const rowCells = grid[r];
    for (let c = 0; c < cols; c += 1) {
      const cell = rowCells[c];
      metricsCache[c] = cell ? computeCellPhotoTone(cell, qProfile) : null;
    }

    // Multiline input cycles user lines across rows cleanly; single-line staggers deterministically
    const lineTokens = multiline ? repeatLines[r % repeatLines.length] : phraseStream;
    const activeStreamLen = Math.max(1, lineTokens.length);

    let cursor = multiline
      ? Math.floor(rowPhaseOffset(r) * staggerFactor * 0.45 * activeStreamLen)
      : Math.floor(rowPhaseOffset(r) * staggerFactor * activeStreamLen);

    let prevActive = false;
    let c = 0;

    while (c < cols) {
      const cell = rowCells[c];
      if (!cell) {
        prevActive = false;
        c += 1;
        continue;
      }

      if (!prevActive && c > 0) {
        // Re-entering foreground after cutout/border: align cleanly to next whole word start
        cursor = (cursor + Math.floor(((c * SILVER + r * PHI) % 1) * staggerFactor * activeStreamLen)) % activeStreamLen;
        while (
          !multiline &&
          cursor > 0 &&
          !isWhitespaceGrapheme(lineTokens[(cursor - 1 + activeStreamLen) % activeStreamLen])
        ) {
          cursor = (cursor + 1) % activeStreamLen;
        }
      }
      prevActive = true;

      const token = lineTokens[cursor % activeStreamLen];
      if (isWhitespaceGrapheme(token)) {
        cell.glyph = " ";
        cell.ink = 0;
        cell.isColorEmoji = false;
        cell.widthRatio = 0.6;
        cell.glyphScale = 1;
        cell.tierIdx = 1;
        cell.tierScale = 1;
        cell.isBold = false;
        cursor += 1;
        c += 1;
        continue;
      }

      // Measure length of current whole word ahead in the phrase stream
      let wordLen = 0;
      while (
        wordLen < activeStreamLen &&
        !isWhitespaceGrapheme(lineTokens[(cursor + wordLen) % activeStreamLen])
      ) {
        wordLen += 1;
      }

      // Check whole-word thinning strictly outside face/features (preserves intact words)
      if (
        !multiline &&
        mode === DISTRIBUTION_MODES.INTELLIGENT &&
        wordLen >= 2 &&
        shouldThinWholeWordSpan(
          rowCells,
          c,
          wordLen,
          r,
          cols,
          metricsCache,
          peripheralCut,
          densityNorm
        )
      ) {
        for (let k = 0; k < wordLen && c + k < cols; k += 1) {
          const wCell = rowCells[c + k];
          if (!wCell) break;
          wCell.glyph = " ";
          wCell.ink = 0;
          wCell.isColorEmoji = false;
          wCell.widthRatio = 0.6;
          wCell.glyphScale = 1;
          wCell.tierIdx = 1;
          wCell.tierScale = 1;
          wCell.isBold = false;
        }
        cursor += wordLen;
        c += wordLen;
        continue;
      }

      // Render complete word cleanly glyph-by-glyph using photo luminance metrics
      for (let k = 0; k < wordLen && c + k < cols; k += 1) {
        const wCell = rowCells[c + k];
        if (!wCell) break;

        const wTok = lineTokens[(cursor + k) % activeStreamLen];
        const profile = textRenderer.getProfile(wTok);
        const metrics = metricsCache[c + k];

        wCell.glyph = wTok;
        wCell.ink = metrics.ink;
        wCell.isColorEmoji = profile.isColorEmoji;
        wCell.widthRatio = profile.widthRatio;
        wCell.glyphScale = 1;
        wCell.tierIdx = 1;
        wCell.tierScale = 1;
        wCell.isBold = false;
      }

      cursor += wordLen;
      c += wordLen;
    }
  }
}
