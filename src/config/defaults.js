/**
 * Application defaults and Vite build-time configuration.
 * Note: VITE_* environment variables are embedded at build time and publicly visible.
 * Never store secrets or credentials in VITE_* variables.
 */

const FALLBACK_PORTRAIT_TEXT = "I LOVE YOU ❤️";

function readEnvPortraitText() {
  try {
    // Use direct import.meta.env.VITE_* member access so Vite replaces it statically at build time
    const envVal = import.meta.env.VITE_PORTRAIT_TEXT;
    if (typeof envVal === "string" && envVal.trim().length > 0) {
      return envVal;
    }
  } catch {
    // Safe fallback outside Vite runtime (e.g., direct Node test runners)
  }
  return FALLBACK_PORTRAIT_TEXT;
}

export const DEFAULT_PORTRAIT_TEXT = readEnvPortraitText();

export const DISTRIBUTION_MODES = {
  REPEATING: "repeating",
  INTELLIGENT: "intelligent"
};

export const PORTRAIT_QUALITIES = {
  BALANCED: "balanced",
  DETAILED: "detailed",
  ARTISTIC: "artistic"
};

export const MOSAIC_SHAPES = {
  AUTO: "auto",
  HEART: "heart",
  STAR: "star",
  BUTTERFLY: "butterfly",
  FLOWER: "flower",
  CIRCLE: "circle",
  CUSTOM: "custom"
};

export const MOSAIC_POSITIONS = {
  UPPER_LEFT: "upper-left",
  ABOVE: "above",
  UPPER_RIGHT: "upper-right",
  CUSTOM: "custom"
};

export const MOSAIC_EMOJI_CHOICES = [
  "❤️",
  "💕",
  "⭐",
  "✨",
  "🦋",
  "🌸",
  "🌙",
  "🔥"
];

export const STYLE_IDS = {
  NORMAL: "normal",
  RETRO: "retro",
  MONOCHROME: "monochrome",
  CYBERPUNK: "cyberpunk",
  SEPIA: "sepia"
};

export const STYLE_ORDER = [
  STYLE_IDS.NORMAL,
  STYLE_IDS.RETRO,
  STYLE_IDS.MONOCHROME,
  STYLE_IDS.CYBERPUNK,
  STYLE_IDS.SEPIA
];

export const TEXT_PRESETS = [
  { label: "Love ❤️", text: DEFAULT_PORTRAIT_TEXT },
  { label: "Star ⭐", text: "DIVYANSHU ⭐" },
  { label: "Forever 💕", text: "LOVE 💕 FOREVER" },
  { label: "Moon 🌙", text: "YOU ARE MY 🌙" },
  { label: "Floral 🌸", text: "🌸 BEAUTIFUL 🌸" }
];

export const IMAGE_LIMITS = {
  MAX_FILE_BYTES: 25 * 1024 * 1024, // 25 MB
  MIN_DIMENSION: 24,
  MAX_WORKING_DIMENSION: 1600,
  ACCEPTED_MIME_TYPES: ["image/jpeg", "image/png", "image/webp"],
  ACCEPTED_EXTENSIONS: [".jpg", ".jpeg", ".png", ".webp"]
};

export const DEFAULT_FACE_SETTINGS = {
  eyes: [
    { x: 0.42, y: 0.37, w: 0.075, h: 0.04 },
    { x: 0.58, y: 0.37, w: 0.075, h: 0.04 }
  ],
  face: { x: 0.5, y: 0.44, w: 0.19, h: 0.27 },
  wind: { x: 1, y: -0.2 },
  calibrated: false
};

export function createDefaultSettings() {
  return {
    text: DEFAULT_PORTRAIT_TEXT,
    distributionMode: DISTRIBUTION_MODES.INTELLIGENT,
    distributionIntensity: 70,
    portraitQuality: PORTRAIT_QUALITIES.BALANCED,
    // Emoji Mosaic Shape (primary decorative feature, enabled by default in Upper-Left)
    mosaicEnabled: true,
    mosaicEmoji: "", // empty = auto-detect from text (fallback ❤️)
    mosaicShape: MOSAIC_SHAPES.AUTO,
    mosaicSize: 1.0,
    mosaicDensity: 72,
    mosaicPosition: MOSAIC_POSITIONS.UPPER_LEFT,
    mosaicCustomX: 0.5,
    mosaicCustomY: 0.16,
    mosaicAnimation: true,
    // Secondary floating decorations (disabled by default)
    decorationsEnabled: false,
    decorationDensity: 50,
    decorationSize: 0.9,
    decorationAnimation: true,
    style: STYLE_IDS.NORMAL,
    charSize: 7.5,
    density: 88,
    charSpacing: 0.96,
    brightness: 4,
    contrast: 16,
    cutoutBackdrop: false,
    playing: true,
    animationSpeed: 1.0,
    glowIntensity: 0.45,
    effects: {
      breathingAndHair: true,
      eyeBlink: false,
      eyeTracking: false,
      cursorEffects: true,
      particles: false,
      grain: true,
      crtScanlines: true
    }
  };
}
