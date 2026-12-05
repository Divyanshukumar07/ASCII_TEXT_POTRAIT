/**
 * Local file validation, magic-byte inspection, safe downscaling,
 * and procedural studio demo portrait generation.
 */

import { IMAGE_LIMITS } from "../config/defaults.js";
import { createOffscreenCanvas } from "./canvas.js";

/**
 * Inspect leading magic bytes of a file to verify genuine JPEG, PNG, or WebP encoding.
 * @param {File} file
 * @returns {Promise<"image/jpeg"|"image/png"|"image/webp"|null>}
 */
async function detectImageFormatFromBytes(file) {
  const slice = file.slice(0, 16);
  const buffer = await slice.arrayBuffer();
  const bytes = new Uint8Array(buffer);

  if (bytes.length < 12) return null;

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }

  // WebP: "RIFF" .... "WEBP"
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }

  return null;
}

/**
 * Validate a user-selected File before decoding.
 * @param {File} file
 * @returns {Promise<{ valid: boolean, error?: string, format?: string }>}
 */
export async function validateImageFile(file) {
  if (!file) {
    return { valid: false, error: "No file was selected." };
  }

  if (file.size === 0) {
    return { valid: false, error: "The selected file is empty (0 bytes)." };
  }

  if (file.size > IMAGE_LIMITS.MAX_FILE_BYTES) {
    const mb = (file.size / (1024 * 1024)).toFixed(1);
    return {
      valid: false,
      error: `Image is too large (${mb} MB). Maximum supported size is 25 MB.`
    };
  }

  const lowerName = (file.name || "").toLowerCase();
  const hasValidExt = IMAGE_LIMITS.ACCEPTED_EXTENSIONS.some((ext) =>
    lowerName.endsWith(ext)
  );
  const hasValidMime =
    !file.type || IMAGE_LIMITS.ACCEPTED_MIME_TYPES.includes(file.type);

  if (!hasValidMime && !hasValidExt) {
    return {
      valid: false,
      error: "Unsupported file type. Please upload a JPEG, PNG, or WebP photograph."
    };
  }

  const detected = await detectImageFormatFromBytes(file);
  if (!detected) {
    return {
      valid: false,
      error: "File content is not a valid JPEG, PNG, or WebP image."
    };
  }

  return { valid: true, format: detected };
}

/**
 * Decode a local File into a working HTMLCanvasElement (or Image),
 * downscaling giant photographs cleanly to preserve mobile performance.
 *
 * @param {File} file
 * @returns {Promise<{ source: HTMLCanvasElement, width: number, height: number, originalWidth: number, originalHeight: number, name: string }>}
 */
export async function loadAndNormalizeImageFile(file) {
  const check = await validateImageFile(file);
  if (!check.valid) {
    throw new Error(check.error);
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () =>
        reject(new Error("Could not decode image. The file may be corrupted."));
      el.src = objectUrl;
    });

    const origW = img.naturalWidth || img.width;
    const origH = img.naturalHeight || img.height;

    if (
      origW < IMAGE_LIMITS.MIN_DIMENSION ||
      origH < IMAGE_LIMITS.MIN_DIMENSION
    ) {
      throw new Error(
        `Image dimensions (${origW}×${origH}) are too small. Please choose a photo at least 24×24 pixels.`
      );
    }

    const maxSide = Math.max(origW, origH);
    const scale =
      maxSide > IMAGE_LIMITS.MAX_WORKING_DIMENSION
        ? IMAGE_LIMITS.MAX_WORKING_DIMENSION / maxSide
        : 1;

    const targetW = Math.max(1, Math.round(origW * scale));
    const targetH = Math.max(1, Math.round(origH * scale));

    const { canvas, ctx } = createOffscreenCanvas(targetW, targetH, true);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, targetW, targetH);

    return {
      source: canvas,
      width: targetW,
      height: targetH,
      originalWidth: origW,
      originalHeight: origH,
      name: file.name || "portrait"
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Generate a clean, synthetic studio portrait bust on an offscreen canvas
 * so first-time visitors can preview styles and animations locally with zero
 * third-party images or creator assets.
 */
export function createDemoPortrait() {
  const W = 720;
  const H = 900;
  const { canvas, ctx } = createOffscreenCanvas(W, H, true);

  // Transparent background around a dramatic sculpted portrait silhouette
  ctx.clearRect(0, 0, W, H);

  // Soft studio rim glow behind shoulders/hair
  const halo = ctx.createRadialGradient(W * 0.48, H * 0.42, 40, W * 0.5, H * 0.45, 340);
  halo.addColorStop(0, "rgba(255, 220, 195, 0.16)");
  halo.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, W, H);

  // Flowing dark/warm hair silhouette
  ctx.save();
  const hairGrad = ctx.createLinearGradient(W * 0.2, H * 0.1, W * 0.8, H * 0.8);
  hairGrad.addColorStop(0, "#1c1726");
  hairGrad.addColorStop(0.5, "#332238");
  hairGrad.addColorStop(1, "#12101a");
  ctx.fillStyle = hairGrad;

  ctx.beginPath();
  ctx.moveTo(W * 0.5, H * 0.12);
  ctx.bezierCurveTo(W * 0.78, H * 0.12, W * 0.84, H * 0.42, W * 0.79, H * 0.72);
  ctx.bezierCurveTo(W * 0.76, H * 0.79, W * 0.65, H * 0.76, W * 0.63, H * 0.68);
  ctx.lineTo(W * 0.36, H * 0.68);
  ctx.bezierCurveTo(W * 0.34, H * 0.77, W * 0.24, H * 0.76, W * 0.22, H * 0.66);
  ctx.bezierCurveTo(W * 0.17, H * 0.42, W * 0.22, H * 0.12, W * 0.5, H * 0.12);
  ctx.closePath();
  ctx.fill();

  // Flowing hair highlight strands
  ctx.strokeStyle = "rgba(180, 145, 210, 0.35)";
  ctx.lineWidth = 5;
  for (let i = 0; i < 9; i += 1) {
    ctx.beginPath();
    const sx = W * (0.27 + i * 0.055);
    ctx.moveTo(sx, H * 0.19);
    ctx.quadraticCurveTo(
      sx + (i > 4 ? 42 : -30),
      H * 0.44,
      sx + (i > 4 ? 58 : -18),
      H * 0.70
    );
    ctx.stroke();
  }
  ctx.restore();

  // Neck and shoulders (jacket/collar)
  const shoulderGrad = ctx.createLinearGradient(W * 0.2, H * 0.68, W * 0.8, H * 0.98);
  shoulderGrad.addColorStop(0, "#3b496e");
  shoulderGrad.addColorStop(0.5, "#232c45");
  shoulderGrad.addColorStop(1, "#121624");
  ctx.fillStyle = shoulderGrad;
  ctx.beginPath();
  ctx.moveTo(W * 0.12, H);
  ctx.quadraticCurveTo(W * 0.16, H * 0.75, W * 0.38, H * 0.71);
  ctx.lineTo(W * 0.62, H * 0.71);
  ctx.quadraticCurveTo(W * 0.84, H * 0.75, W * 0.88, H);
  ctx.closePath();
  ctx.fill();

  // Collar highlights
  ctx.strokeStyle = "rgba(175, 200, 245, 0.45)";
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(W * 0.39, H * 0.71);
  ctx.lineTo(W * 0.5, H * 0.86);
  ctx.lineTo(W * 0.61, H * 0.71);
  ctx.stroke();

  // Neck shading
  const neckGrad = ctx.createLinearGradient(W * 0.43, H * 0.58, W * 0.57, H * 0.75);
  neckGrad.addColorStop(0, "#c78b73");
  neckGrad.addColorStop(1, "#f0baa0");
  ctx.fillStyle = neckGrad;
  ctx.beginPath();
  ctx.moveTo(W * 0.43, H * 0.58);
  ctx.lineTo(W * 0.57, H * 0.58);
  ctx.lineTo(W * 0.59, H * 0.74);
  ctx.quadraticCurveTo(W * 0.5, H * 0.82, W * 0.41, H * 0.74);
  ctx.closePath();
  ctx.fill();

  // Sculpted face oval with warm key light from top-left
  const faceGrad = ctx.createRadialGradient(W * 0.44, H * 0.38, 25, W * 0.5, H * 0.45, 195);
  faceGrad.addColorStop(0, "#ffe0cf");
  faceGrad.addColorStop(0.55, "#eba98b");
  faceGrad.addColorStop(0.88, "#be775e");
  faceGrad.addColorStop(1, "#824b3c");
  ctx.fillStyle = faceGrad;

  ctx.beginPath();
  ctx.moveTo(W * 0.5, H * 0.20);
  ctx.bezierCurveTo(W * 0.67, H * 0.20, W * 0.69, H * 0.40, W * 0.65, H * 0.52);
  ctx.bezierCurveTo(W * 0.61, H * 0.62, W * 0.55, H * 0.66, W * 0.5, H * 0.66);
  ctx.bezierCurveTo(W * 0.45, H * 0.66, W * 0.39, H * 0.62, W * 0.35, H * 0.52);
  ctx.bezierCurveTo(W * 0.31, H * 0.40, W * 0.33, H * 0.20, W * 0.5, H * 0.20);
  ctx.closePath();
  ctx.fill();

  // Soft blush / cheek light
  const cheekL = ctx.createRadialGradient(W * 0.39, H * 0.47, 5, W * 0.39, H * 0.47, 52);
  cheekL.addColorStop(0, "rgba(235, 110, 105, 0.35)");
  cheekL.addColorStop(1, "rgba(235, 110, 105, 0)");
  ctx.fillStyle = cheekL;
  ctx.fillRect(W * 0.3, H * 0.4, 150, 150);

  const cheekR = ctx.createRadialGradient(W * 0.61, H * 0.47, 5, W * 0.61, H * 0.47, 52);
  cheekR.addColorStop(0, "rgba(235, 110, 105, 0.25)");
  cheekR.addColorStop(1, "rgba(235, 110, 105, 0)");
  ctx.fillStyle = cheekR;
  ctx.fillRect(W * 0.5, H * 0.4, 150, 150);

  // Forehead hair sweep
  ctx.fillStyle = "#221a2d";
  ctx.beginPath();
  ctx.moveTo(W * 0.33, H * 0.31);
  ctx.quadraticCurveTo(W * 0.48, H * 0.19, W * 0.67, H * 0.30);
  ctx.quadraticCurveTo(W * 0.63, H * 0.16, W * 0.5, H * 0.15);
  ctx.quadraticCurveTo(W * 0.36, H * 0.16, W * 0.33, H * 0.31);
  ctx.closePath();
  ctx.fill();

  // Eyebrows
  ctx.strokeStyle = "#2c1e24";
  ctx.lineWidth = 7;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(W * 0.37, H * 0.355);
  ctx.quadraticCurveTo(W * 0.42, H * 0.332, W * 0.465, H * 0.35);
  ctx.moveTo(W * 0.535, H * 0.35);
  ctx.quadraticCurveTo(W * 0.58, H * 0.332, W * 0.63, H * 0.355);
  ctx.stroke();

  // Eyes (sclera, iris, pupil, specular glint)
  const drawEye = (cx, cy) => {
    ctx.fillStyle = "#fff8f4";
    ctx.beginPath();
    ctx.ellipse(cx, cy, 24, 12, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#3f2c27";
    ctx.beginPath();
    ctx.arc(cx, cy, 10.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#120c0c";
    ctx.beginPath();
    ctx.arc(cx, cy, 5.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(cx - 3.5, cy - 3.5, 2.8, 0, Math.PI * 2);
    ctx.fill();

    // Upper lash line
    ctx.strokeStyle = "#1a1114";
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.ellipse(cx, cy, 25, 12, 0, Math.PI * 1.05, Math.PI * 1.95);
    ctx.stroke();
  };

  drawEye(W * 0.42, H * 0.39);
  drawEye(W * 0.58, H * 0.39);

  // Nose bridge highlight + shadow
  ctx.strokeStyle = "rgba(255, 245, 238, 0.7)";
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(W * 0.495, H * 0.39);
  ctx.lineTo(W * 0.49, H * 0.49);
  ctx.stroke();

  ctx.strokeStyle = "rgba(130, 72, 55, 0.55)";
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(W * 0.5, H * 0.505, 14, 0.15 * Math.PI, 0.85 * Math.PI);
  ctx.stroke();

  // Lips
  const lipGrad = ctx.createLinearGradient(W * 0.43, H * 0.55, W * 0.57, H * 0.59);
  lipGrad.addColorStop(0, "#b94c57");
  lipGrad.addColorStop(0.5, "#db636d");
  lipGrad.addColorStop(1, "#9a3b45");
  ctx.fillStyle = lipGrad;
  ctx.beginPath();
  ctx.moveTo(W * 0.435, H * 0.568);
  ctx.quadraticCurveTo(W * 0.475, H * 0.548, W * 0.5, H * 0.556);
  ctx.quadraticCurveTo(W * 0.525, H * 0.548, W * 0.565, H * 0.568);
  ctx.quadraticCurveTo(W * 0.5, H * 0.605, W * 0.435, H * 0.568);
  ctx.closePath();
  ctx.fill();

  // Lip parting line
  ctx.strokeStyle = "rgba(75, 22, 28, 0.65)";
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(W * 0.44, H * 0.568);
  ctx.quadraticCurveTo(W * 0.5, H * 0.576, W * 0.56, H * 0.568);
  ctx.stroke();

  return {
    source: canvas,
    width: W,
    height: H,
    originalWidth: W,
    originalHeight: H,
    name: "Studio Demo Portrait",
    presetCalibration: {
      eyes: [
        { x: 0.42, y: 0.39, w: 0.08, h: 0.042 },
        { x: 0.58, y: 0.39, w: 0.08, h: 0.042 }
      ],
      face: { x: 0.5, y: 0.44, w: 0.18, h: 0.25 },
      wind: { x: 1, y: -0.2 },
      calibrated: true
    }
  };
}
