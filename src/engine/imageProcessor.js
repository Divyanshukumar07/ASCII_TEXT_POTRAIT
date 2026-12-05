/**
 * Image-to-grid processor.
 * Converts an uploaded photograph (offscreen canvas/image) into a structured grid
 * of luminance, color, multi-scale contrast, Sobel edge strength, foreground cutout,
 * radial subject framing, and calibrated facial/eye region metadata.
 *
 * Runs ONLY when the image or geometry/image settings change (never per animation frame).
 */

import { PORTRAIT_QUALITIES } from "../config/defaults.js";
import {
  clamp,
  createOffscreenCanvas,
  hash2,
  hash3,
  lerp,
  pointInPoly,
  smoothstep
} from "../utils/canvas.js";

const REVEAL_BASE_SECONDS = 2.4;

/**
 * Separable O(N) local neighborhood box mean for multi-scale contrast analysis.
 */
function computeLocalMean(src, cols, rows, radius) {
  const horiz = new Float32Array(cols * rows);
  const out = new Float32Array(cols * rows);
  const span = radius * 2 + 1;

  for (let r = 0; r < rows; r += 1) {
    const rowOff = r * cols;
    for (let c = 0; c < cols; c += 1) {
      let sum = 0;
      for (let x = -radius; x <= radius; x += 1) {
        sum += src[rowOff + clamp(c + x, 0, cols - 1)];
      }
      horiz[rowOff + c] = sum / span;
    }
  }

  for (let r = 0; r < rows; r += 1) {
    const rowOff = r * cols;
    for (let c = 0; c < cols; c += 1) {
      let sum = 0;
      for (let y = -radius; y <= radius; y += 1) {
        sum += horiz[clamp(r + y, 0, rows - 1) * cols + c];
      }
      out[rowOff + c] = sum / span;
    }
  }

  return out;
}

const QUALITY_CHAR_SCALE = {
  [PORTRAIT_QUALITIES.DETAILED]: 0.78,
  [PORTRAIT_QUALITIES.BALANCED]: 0.94,
  [PORTRAIT_QUALITIES.ARTISTIC]: 1.18
};

/**
 * Compute layout dimensions for a portrait inside the given stage rectangle.
 */
export function computeGridLayout(
  imageWidth,
  imageHeight,
  stageW,
  stageH,
  charSize,
  density,
  charSpacing,
  glyphAspect,
  qualityPreset = PORTRAIT_QUALITIES.BALANCED,
  reserveTopRatio = 0
) {
  const imgAspect = imageWidth / imageHeight;
  const paddingX = stageW < 640 ? 0.94 : 0.92;
  const topReservePx = clamp(reserveTopRatio, 0, 0.34) * stageH;
  const availH = Math.max(120, (stageH - topReservePx) * 0.94);
  const availW = stageW * paddingX;

  let portraitW = availW;
  let portraitH = portraitW / imgAspect;
  if (portraitH > availH) {
    portraitH = availH;
    portraitW = portraitH * imgAspect;
  }

  const presetScale = QUALITY_CHAR_SCALE[qualityPreset] || 0.98;
  const densityFactor = 0.58 + (clamp(density, 20, 100) / 100) * 0.62;
  const effectiveCharH = clamp((charSize * presetScale) / densityFactor, 4.8, 28);
  const cellAspect = clamp(glyphAspect * charSpacing, 0.5, 1.9);

  const isMobile = stageW < 768;
  const maxCellsBudget =
    qualityPreset === PORTRAIT_QUALITIES.DETAILED
      ? isMobile
        ? 9500
        : 16000
      : isMobile
        ? 8500
        : 14500;

  let rows = clamp(Math.round(portraitH / effectiveCharH), 26, 145);
  let cols = Math.max(20, Math.round((rows * imgAspect) / cellAspect));

  if (rows * cols > maxCellsBudget) {
    const scale = Math.sqrt(maxCellsBudget / (rows * cols));
    rows = Math.max(24, Math.floor(rows * scale));
    cols = Math.max(18, Math.floor(cols * scale));
  }

  const cellH = portraitH / rows;
  const cellW = portraitW / cols;
  const offsetX = (stageW - portraitW) * 0.5;
  const offsetY = topReservePx + Math.max(4, (stageH - topReservePx - portraitH) * 0.5);

  return {
    cols,
    rows,
    cellW,
    cellH,
    portraitW,
    portraitH,
    offsetX,
    offsetY,
    cellAspect
  };
}

/**
 * Process an image source into portrait cells and region metadata.
 */
export function processPortraitImage({
  imageSource,
  imageWidth,
  imageHeight,
  stageW,
  stageH,
  settings,
  faceSettings,
  glyphAspect,
  reserveTopRatio = 0
}) {
  const layout = computeGridLayout(
    imageWidth,
    imageHeight,
    stageW,
    stageH,
    settings.charSize,
    settings.density,
    settings.charSpacing,
    glyphAspect,
    settings.portraitQuality,
    reserveTopRatio
  );

  const { cols, rows, cellH } = layout;

  const { ctx } = createOffscreenCanvas(cols, rows, true);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.clearRect(0, 0, cols, rows);
  ctx.drawImage(imageSource, 0, 0, cols, rows);
  const px = ctx.getImageData(0, 0, cols, rows).data;

  const brightnessOffset = clamp(settings.brightness, -50, 50) / 115;
  const contrastFactor = Math.pow(2, clamp(settings.contrast, -50, 50) / 42);

  const rawLum = new Float32Array(cols * rows);
  for (let i = 0; i < cols * rows; i += 1) {
    const j = i * 4;
    const base = (0.299 * px[j] + 0.587 * px[j + 1] + 0.114 * px[j + 2]) / 255;
    rawLum[i] = clamp((base - 0.5) * contrastFactor + 0.5 + brightnessOffset, 0, 1);
  }

  const lumAt = (c, r) =>
    rawLum[clamp(r, 0, rows - 1) * cols + clamp(c, 0, cols - 1)];

  // Multi-scale neighborhood means:
  // 3x3 captures eyelashes/catchlights, 5x5 isolates brows/irises/nostrils/lips, 7x7 models cheek/jaw curvature
  const mean3 = computeLocalMean(rawLum, cols, rows, 1);
  const mean5 = computeLocalMean(rawLum, cols, rows, 2);
  const mean7 = computeLocalMean(rawLum, cols, rows, 3);

  // Sobel gradient magnitude for facial contours and hair silhouettes
  const edgeMap = new Float32Array(cols * rows);
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const gx =
        -lumAt(c - 1, r - 1) -
        2 * lumAt(c - 1, r) -
        lumAt(c - 1, r + 1) +
        lumAt(c + 1, r - 1) +
        2 * lumAt(c + 1, r) +
        lumAt(c + 1, r + 1);
      const gy =
        -lumAt(c - 1, r - 1) -
        2 * lumAt(c, r - 1) -
        lumAt(c + 1, r - 1) +
        lumAt(c - 1, r + 1) +
        2 * lumAt(c, r + 1) +
        lumAt(c + 1, r + 1);
      edgeMap[r * cols + c] = clamp(Math.hypot(gx, gy) * 0.5, 0, 1);
    }
  }

  // Background mask:
  // 1. Remove transparent pixels (alpha < 72).
  // 2. When cutoutBackdrop is enabled, sample top/side border median color and flood-fill
  //    edge-connected backdrop pixels that match that uniform backdrop (stopping at Sobel edges).
  const bgMask = new Uint8Array(cols * rows);
  let transparentCount = 0;
  for (let i = 0; i < cols * rows; i += 1) {
    if (px[i * 4 + 3] < 72) {
      bgMask[i] = 1;
      transparentCount += 1;
    }
  }

  let hasFloodCutout = false;
  if (Boolean(settings?.cutoutBackdrop) && transparentCount < cols * rows * 0.08) {
    const borderR = [];
    const borderG = [];
    const borderB = [];
    for (let c = 0; c < cols; c += 1) {
      const j = c * 4;
      if (px[j + 3] >= 180) {
        borderR.push(px[j]);
        borderG.push(px[j + 1]);
        borderB.push(px[j + 2]);
      }
    }
    for (let r = 1; r < Math.floor(rows * 0.65); r += 1) {
      for (const c of [0, cols - 1]) {
        const j = (r * cols + c) * 4;
        if (px[j + 3] >= 180) {
          borderR.push(px[j]);
          borderG.push(px[j + 1]);
          borderB.push(px[j + 2]);
        }
      }
    }

    if (borderR.length > 10) {
      borderR.sort((a, b) => a - b);
      borderG.sort((a, b) => a - b);
      borderB.sort((a, b) => a - b);
      const mid = Math.floor(borderR.length / 2);
      const bgR = borderR[mid];
      const bgG = borderG[mid];
      const bgB = borderB[mid];
      const bgSat = Math.max(bgR, bgG, bgB) - Math.min(bgR, bgG, bgB);
      const bgLum = (0.299 * bgR + 0.587 * bgG + 0.114 * bgB) / 255;
      const isLightWall = bgLum > 0.65 && bgSat < 38;

      const isMatchingBackdrop = (c, r) => {
        const idx = r * cols + c;
        const j = idx * 4;
        if (px[j + 3] < 180) return true;
        const dr = px[j] - bgR;
        const dg = px[j + 1] - bgG;
        const db = px[j + 2] - bgB;
        const dist = Math.sqrt(dr * dr + dg * dg + db * db);
        if (dist < 46 && edgeMap[idx] < 0.24) return true;
        const sat = Math.max(px[j], px[j + 1], px[j + 2]) - Math.min(px[j], px[j + 1], px[j + 2]);
        const rawB = (0.299 * px[j] + 0.587 * px[j + 1] + 0.114 * px[j + 2]) / 255;
        // Neutral light wall shadows/architectural trim clear cleanly without touching hair or warm skin
        if (isLightWall && rawB > 0.58 && sat < 34 && edgeMap[idx] < 0.28) return true;
        return rawB > 0.82 && sat < 30 && edgeMap[idx] < 0.26;
      };

      let matchCount = 0;
      for (let c = 0; c < cols; c += 1) {
        if (isMatchingBackdrop(c, 0)) matchCount += 1;
      }
      const topHalfRows = Math.floor(rows * 0.65);
      for (let r = 1; r < topHalfRows; r += 1) {
        if (isMatchingBackdrop(0, r)) matchCount += 1;
        if (isMatchingBackdrop(cols - 1, r)) matchCount += 1;
      }

      const borderSamples = cols + Math.max(0, (topHalfRows - 1) * 2);
      if (borderSamples > 0 && matchCount / borderSamples > 0.44) {
        const stack = [];
        for (let c = 0; c < cols; c += 1) {
          stack.push(c, 0);
        }
        for (let r = 1; r < Math.floor(rows * 0.82); r += 1) {
          stack.push(0, r, cols - 1, r);
        }
        while (stack.length > 0) {
          const r = stack.pop();
          const c = stack.pop();
          if (c < 0 || r < 0 || c >= cols || r >= rows) continue;
          const idx = r * cols + c;
          if (bgMask[idx] || !isMatchingBackdrop(c, r)) continue;
          bgMask[idx] = 1;
          hasFloodCutout = true;
          stack.push(c + 1, r, c - 1, r, c, r + 1, c, r - 1);
        }

        // Prune thin neutral architectural wall trim lines (1-5 cols wide) isolated in upper backdrop
        const pruneLimitR = Math.floor(rows * 0.48);
        for (let pass = 0; pass < 2; pass += 1) {
          for (let r = 0; r < pruneLimitR; r += 1) {
            let c = 0;
            while (c < cols) {
              const idx = r * cols + c;
              if (bgMask[idx]) {
                c += 1;
                continue;
              }
              let end = c;
              while (end < cols && !bgMask[r * cols + end]) {
                end += 1;
              }
              const runLen = end - c;
              if (runLen <= 6 && c > 0 && end < cols) {
                let allLightWall = true;
                for (let k = c; k < end; k += 1) {
                  const j = (r * cols + k) * 4;
                  const sat =
                    Math.max(px[j], px[j + 1], px[j + 2]) -
                    Math.min(px[j], px[j + 1], px[j + 2]);
                  const rawB =
                    (0.299 * px[j] + 0.587 * px[j + 1] + 0.114 * px[j + 2]) / 255;
                  if (rawB < 0.52 || sat > 40) {
                    allLightWall = false;
                    break;
                  }
                }
                if (allLightWall) {
                  for (let k = c; k < end; k += 1) {
                    bgMask[r * cols + k] = 1;
                  }
                }
              }
              c = end;
            }
          }
        }
      }
    }
  }

  // Facial zone estimation (used ONLY for hair/reveal/mosaic safe-zone framing, NOT uncalibrated eye animation)
  let activeFace = faceSettings?.face || { x: 0.5, y: 0.44, w: 0.19, h: 0.27 };
  const calibrated = Boolean(faceSettings?.calibrated);
  const activeEyes = calibrated ? faceSettings.eyes || [] : [];

  if (!calibrated) {
    let minC = cols;
    let maxC = 0;
    let minR = rows;
    let maxR = 0;
    let fgCount = 0;
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        if (!bgMask[r * cols + c]) {
          if (c < minC) minC = c;
          if (c > maxC) maxC = c;
          if (r < minR) minR = r;
          if (r > maxR) maxR = r;
          fgCount += 1;
        }
      }
    }

    if (fgCount > 20 && (transparentCount > 0 || hasFloodCutout)) {
      const fgW = (maxC - minC + 1) / cols;
      const fgH = (maxR - minR + 1) / rows;
      const fgCx = (minC + maxC) / (2 * cols);
      const fgTop = minR / rows;
      activeFace = {
        x: fgCx,
        y: clamp(fgTop + fgH * 0.30, 0.18, 0.68),
        w: clamp(fgW * 0.30, 0.12, 0.30),
        h: clamp(fgH * 0.28, 0.14, 0.34)
      };
    } else if (fgCount > 20) {
      // Without backdrop cutout, locate the salient facial region using edge + local feature density
      let sumW = 0;
      let sumX = 0;
      let sumY = 0;
      const rStart = Math.floor(rows * 0.12);
      const rEnd = Math.floor(rows * 0.70);
      const cStart = Math.floor(cols * 0.14);
      const cEnd = Math.floor(cols * 0.86);
      for (let r = rStart; r < rEnd; r += 1) {
        for (let c = cStart; c < cEnd; c += 1) {
          const idx = r * cols + c;
          const j = idx * 4;
          const warmth = clamp((px[j] - px[j + 2]) / 90, 0, 1);
          const localE = edgeMap[idx] + Math.abs(rawLum[idx] - mean5[idx]) * 2.2;
          const w = localE * (0.65 + 0.55 * warmth);
          if (w > 0.14) {
            sumW += w;
            sumX += (c / cols) * w;
            sumY += (r / rows) * w;
          }
        }
      }
      if (sumW > 1) {
        activeFace = {
          x: clamp(sumX / sumW, 0.25, 0.75),
          y: clamp(sumY / sumW, 0.22, 0.58),
          w: 0.22,
          h: 0.26
        };
      }
    }
  }

  const fcx = activeFace.x * cols;
  const fcy = activeFace.y * rows;
  const frx = Math.max(2, activeFace.w * cols);
  const fry = Math.max(2, activeFace.h * rows);

  const cells = [];
  const grid = Array.from({ length: rows }, () => new Array(cols).fill(null));
  const bodyPolys = faceSettings?.body || [];
  const hasSilhouetteIsolation = transparentCount > 0 || hasFloodCutout;

  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const idx = r * cols + c;
      if (bgMask[idx]) continue;

      const j = idx * 4;
      const alpha = px[j + 3] / 255;
      const R = px[j];
      const G = px[j + 1];
      const B = px[j + 2];

      const base = rawLum[idx];
      const fineDetail = base - mean3[idx];
      const featureContrast = base - mean5[idx];
      const broadDetail = base - mean7[idx];
      const edge = edgeMap[idx];
      const darkValley = clamp(-featureContrast * 3.8 + Math.max(0, -fineDetail) * 2.2, 0, 1);
      const brightRidge = clamp(featureContrast * 3.4 + Math.max(0, fineDetail) * 1.8, 0, 1);
      const localActivity = clamp(edge * 0.85 + Math.abs(featureContrast) * 2.8, 0, 1);
      const boostedLum = clamp(
        base + fineDetail * 0.95 + featureContrast * 0.85 + broadDetail * 0.35,
        0,
        1
      );

      const fd = Math.hypot((c - fcx) / frx, (r - fcy) / fry);
      const onBody = bodyPolys.some((poly) => pointInPoly(c / cols, r / rows, poly));
      const hairVerticalWindow =
        smoothstep(fcy - fry, fcy + fry * 0.25, r) *
        (1 - smoothstep(rows * 0.56, rows * 0.73, r));
      const hair =
        fd > 1 && boostedLum < 0.36 && !onBody
          ? clamp((fd - 1) * 1.35, 0, 1) * hairVerticalWindow
          : 0;

      // Soft saliency + radial framing weighting for full-scene photographs without hard cutout
      let subjectWeight = 1;
      if (!hasSilhouetteIsolation) {
        const nx = (c / cols - activeFace.x) / 0.48;
        const ny = (r / rows - activeFace.y) / 0.54;
        const rad = Math.hypot(nx, ny);
        // Extend vertical tolerance downward so chest/shoulders stay evenly illuminated
        const shoulderPull =
          r > fcy ? smoothstep(fcy, rows * 0.95, r) * 0.32 : 0;
        const radialMask = 1 - smoothstep(0.60, 1.42, rad - shoulderPull);
        const detailHold = clamp(edge * 1.45 + Math.abs(featureContrast) * 3.5, 0, 1);
        subjectWeight = clamp(
          0.36 + 0.64 * clamp(radialMask * 0.85 + detailHold * 0.45, 0, 1),
          0.36,
          1
        );
      }

      const bodyNorm = r / rows;
      const cell = {
        c,
        r,
        x: layout.offsetX + c * layout.cellW,
        y: layout.offsetY + r * layout.cellH,
        cx: layout.offsetX + (c + 0.5) * layout.cellW,
        cy: layout.offsetY + (r + 0.5) * layout.cellH,
        R,
        G,
        B,
        alpha,
        lum: boostedLum,
        baseLum: base,
        detail: fineDetail,
        featureContrast,
        broadDetail,
        darkValley,
        brightRidge,
        localActivity,
        fd,
        edge,
        hair,
        subjectWeight,
        body: bodyNorm,
        lower: smoothstep(0.45, 1, bodyNorm),
        delay: 0.2 + clamp(fd / 3.0, 0, 1) * (REVEAL_BASE_SECONDS - 1.0) + hash2(c, r) * 0.45,
        seed: hash3(r, c, 7),
        shimmerSlot: Math.floor(hash3(r, c, 13) * 64),
        fade: alpha,
        glyph: " ",
        glyphScale: 1,
        tierIdx: 1,
        tierScale: 1,
        widthRatio: 0.6,
        ink: boostedLum,
        styleColor: "#ffffff",
        styleTintHex: "#ffffff",
        styleAlpha: 1,
        atlasColor: "#ffffff",
        atlasTile: null,
        isBold: false,
        isColorEmoji: false,
        eye: null
      };

      if (hair > 0) {
        const strand = Math.floor((c + Math.sin(r * 0.08) * 2.5) / 1.5);
        cell.strand = strand;
        cell.sPhase = hash2(strand, 1) * 6.28318;
        cell.sSpeed = 0.6 + hash2(strand, 2) * 0.8;
        cell.windSide = smoothstep(activeFace.x - 0.05, activeFace.x + 0.3, c / cols);
      }

      cells.push(cell);
      grid[r][c] = cell;
    }
  }

  // Gentle 2nd-98th percentile normalization sampled from salient foreground cells
  // (prevents bright un-cutout walls from compressing facial skin dynamic range)
  if (cells.length > 10) {
    const sampleLums = [];
    for (let i = 0; i < cells.length; i += 1) {
      const k = cells[i];
      if (hasSilhouetteIsolation || k.subjectWeight > 0.58 || k.localActivity > 0.14) {
        sampleLums.push(k.lum);
      }
    }
    const sourceArr = sampleLums.length > 20 ? sampleLums : cells.map((k) => k.lum);
    sourceArr.sort((a, b) => a - b);
    const lo = sourceArr[Math.floor(sourceArr.length * 0.02)];
    const hi = sourceArr[Math.floor(sourceArr.length * 0.98)];
    const span = Math.max(0.16, hi - lo);
    for (let i = 0; i < cells.length; i += 1) {
      const k = cells[i];
      const stretched = clamp((k.lum - lo) / span, 0, 1);
      k.lum = clamp(stretched * 0.60 + k.lum * 0.40, 0, 1);
    }
  }

  // Soft edge feathering via BFS from transparent/cutout background or frame border
  const featherDist = hasSilhouetteIsolation
    ? clamp(Math.round(32 / cellH), 2, 7)
    : clamp(Math.round(28 / cellH), 2, 6);
  const dist = new Float32Array(cols * rows).fill(featherDist);
  const queue = [];

  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const i = r * cols + c;
      if (bgMask[i]) {
        dist[i] = 0;
        queue.push(i);
      } else {
        const borderEdge = Math.min(c + 1, cols - c, r + 1, rows - r);
        if (borderEdge < featherDist) {
          dist[i] = borderEdge;
          queue.push(i);
        }
      }
    }
  }

  for (let q = 0; q < queue.length; q += 1) {
    const i = queue[q];
    const c = i % cols;
    const r = (i / cols) | 0;
    const nextD = dist[i] + 1;
    if (nextD >= featherDist) continue;
    if (c > 0 && dist[i - 1] > nextD) {
      dist[i - 1] = nextD;
      queue.push(i - 1);
    }
    if (c < cols - 1 && dist[i + 1] > nextD) {
      dist[i + 1] = nextD;
      queue.push(i + 1);
    }
    if (r > 0 && dist[i - cols] > nextD) {
      dist[i - cols] = nextD;
      queue.push(i - cols);
    }
    if (r < rows - 1 && dist[i + cols] > nextD) {
      dist[i + cols] = nextD;
      queue.push(i + cols);
    }
  }

  for (let i = 0; i < cells.length; i += 1) {
    const k = cells[i];
    const f = smoothstep(0, featherDist, dist[k.r * cols + k.c]);
    k.fade = clamp(k.alpha * (0.2 + 0.8 * f) * k.subjectWeight, 0, 1);
    if (k.hair > 0) {
      const loose = f < 0.88;
      const active = hash2(k.strand, 4) > 0.72 || (loose && hash2(k.strand, 5) > 0.35);
      k.sAmp = active
        ? (0.55 + hash2(k.strand, 3) * 0.85) * (0.3 + 0.7 * k.windSide)
        : 0.08;
    }
  }

  // Build eye cell regions ONLY when calibrated (never animate guessed eye coordinates)
  const eyes = activeEyes.map((e) => {
    const cx = e.x * cols;
    const cy = e.y * rows;
    const rx = Math.max(1.4, e.w * cols * 0.5);
    const ry = Math.max(1.2, e.h * rows * 0.5);
    const list = [];
    for (let r = Math.floor(cy - ry); r <= Math.ceil(cy + ry); r += 1) {
      for (let c = Math.floor(cx - rx); c <= Math.ceil(cx + rx); c += 1) {
        const cell = grid[r]?.[c];
        if (!cell) continue;
        const u = (c - cx) / rx;
        const v = (r - cy) / ry;
        if (u * u + v * v <= 1) {
          cell.eye = { u, v, lid: null };
          list.push(cell);
        }
      }
    }
    // Sample average skin cell above the eye rather than a single potentially dark pixel
    let bestLid = list[0] || null;
    let bestLum = -1;
    const lidRowStart = Math.max(0, Math.round(cy - ry - 2.5));
    const lidRowEnd = Math.max(0, Math.round(cy - ry - 0.5));
    for (let lr = lidRowStart; lr <= lidRowEnd; lr += 1) {
      for (let lc = Math.round(cx - 1); lc <= Math.round(cx + 1); lc += 1) {
        const candidate = grid[lr]?.[lc];
        if (candidate && !candidate.eye && candidate.lum > bestLum) {
          bestLum = candidate.lum;
          bestLid = candidate;
        }
      }
    }
    for (const cell of list) {
      cell.eye.lid = bestLid;
    }
    return { cells: list, cx, cy, rx, ry };
  });

  return {
    layout,
    cells,
    grid,
    eyes,
    calibrated,
    activeFace,
    activeEyes,
    wind: faceSettings?.wind || { x: 1, y: -0.2 }
  };
}
