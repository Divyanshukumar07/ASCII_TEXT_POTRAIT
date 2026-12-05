/**
 * Math, geometry, color, and offscreen canvas helpers.
 */

export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

export const lerp = (a, b, t) => a + (b - a) * t;

export const smoothstep = (edge0, edge1, x) => {
  const span = edge1 - edge0;
  if (span === 0) return x >= edge1 ? 1 : 0;
  const t = clamp((x - edge0) / span, 0, 1);
  return t * t * (3 - 2 * t);
};

export const easeOutCubic = (x) => {
  const t = 1 - clamp(x, 0, 1);
  return 1 - t * t * t;
};

export const hash2 = (a, b) => {
  const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453123;
  return s - Math.floor(s);
};

export const hash3 = (a, b, c) => {
  const s = Math.sin(a * 127.1 + b * 311.7 + c * 74.7) * 43758.5453123;
  return s - Math.floor(s);
};

export function pointInPoly(x, y, poly) {
  if (!poly || poly.length < 3) return false;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

export function createOffscreenCanvas(width, height, willReadFrequently = false) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const ctx = canvas.getContext("2d", { willReadFrequently });
  return { canvas, ctx };
}

/**
 * Compute safe devicePixelRatio capped for mobile performance and VRAM safety.
 * @param {number} cssWidth
 * @param {number} cssHeight
 * @returns {number}
 */
export function getSafeDpr(cssWidth, cssHeight) {
  const rawDpr = window.devicePixelRatio || 1;
  const capped = Math.min(rawDpr, 2);
  // Keep total backing pixels bounded (~4M pixels max) on ultra-high-res tablets/screens
  const maxBackingPixels = 4000000;
  const pixelsAtCapped = cssWidth * cssHeight * capped * capped;
  if (pixelsAtCapped > maxBackingPixels && cssWidth > 0 && cssHeight > 0) {
    return Math.max(1, Math.sqrt(maxBackingPixels / (cssWidth * cssHeight)));
  }
  return capped;
}

let cachedFilterSupport = null;

/**
 * Check if CanvasRenderingContext2D.filter actually blurs pixels in this browser.
 */
export function supportsCanvasFilter() {
  if (cachedFilterSupport !== null) return cachedFilterSupport;
  try {
    const { canvas, ctx } = createOffscreenCanvas(8, 8, true);
    if (!ctx || typeof ctx.filter !== "string") {
      cachedFilterSupport = false;
      return false;
    }
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(3, 3, 2, 2);
    const { canvas: dst, ctx: dctx } = createOffscreenCanvas(8, 8, true);
    dctx.filter = "blur(2px)";
    dctx.drawImage(canvas, 0, 0);
    const data = dctx.getImageData(1, 3, 1, 1).data;
    cachedFilterSupport = data[3] > 0;
  } catch {
    cachedFilterSupport = false;
  }
  return cachedFilterSupport;
}
