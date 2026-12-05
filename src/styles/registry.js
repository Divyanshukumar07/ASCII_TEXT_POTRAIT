/**
 * Style registry and live cell-style mapper.
 */

import { STYLE_ORDER } from "../config/defaults.js";
import { normalStyle } from "./normal.js";
import { retroStyle } from "./retro.js";
import { monochromeStyle } from "./monochrome.js";
import { cyberpunkStyle } from "./cyberpunk.js";
import { sepiaStyle } from "./sepia.js";

const STYLE_MAP = {
  normal: normalStyle,
  retro: retroStyle,
  monochrome: monochromeStyle,
  cyberpunk: cyberpunkStyle,
  sepia: sepiaStyle
};

export function getStyleById(styleId) {
  return STYLE_MAP[styleId] || normalStyle;
}

export function getAllStyles() {
  return STYLE_ORDER.map((id) => STYLE_MAP[id]);
}

/**
 * Re-map color/tint properties on existing cells when switching styles
 * without re-running the image processing pipeline.
 */
export function applyStyleToCells(cells, style, cols, rows) {
  if (!cells || cells.length === 0) return;
  for (let i = 0; i < cells.length; i += 1) {
    style.mapCell(cells[i], cols, rows);
  }
}
