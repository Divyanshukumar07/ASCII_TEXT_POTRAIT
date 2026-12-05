/**
 * Unicode-aware grapheme segmentation, portrait text parser, and
 * decorative emoji intent extractor.
 *
 * Uses Intl.Segmenter when available and falls back to a grapheme-cluster
 * splitter handling surrogate pairs, ZWJ emoji sequences, skin-tone modifiers,
 * variation selectors, regional flags, and combining marks.
 */

const hasIntlSegmenter =
  typeof Intl !== "undefined" && typeof Intl.Segmenter === "function";

const graphemeSegmenter = hasIntlSegmenter
  ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
  : null;

const COMBINING_MARK_RE = /[\u0300-\u036F\u1AB0-\u1AFF\u1DC0-\u1DFF\u20D0-\u20FF\uFE00-\uFE0F\uFE20-\uFE2F]/;
const SKIN_TONE_RE = /[\u{1F3FB}-\u{1F3FF}]/u;
const REGIONAL_INDICATOR_RE = /[\u{1F1E6}-\u{1F1FF}]/u;
const KEYCAP_RE = /\u20E3/;
const ZWJ = "\u200D";

export const DECORATION_CATEGORIES = {
  HEARTS: "hearts",
  STARS: "stars",
  BUTTERFLIES: "butterflies",
  FLOWERS: "flowers",
  MOON: "moon",
  FIRE: "fire"
};

const DECORATIVE_EMOJI_MAP = new Map([
  // Hearts
  ["❤️", DECORATION_CATEGORIES.HEARTS],
  ["❤", DECORATION_CATEGORIES.HEARTS],
  ["💕", DECORATION_CATEGORIES.HEARTS],
  ["💖", DECORATION_CATEGORIES.HEARTS],
  ["💗", DECORATION_CATEGORIES.HEARTS],
  ["💓", DECORATION_CATEGORIES.HEARTS],
  ["💞", DECORATION_CATEGORIES.HEARTS],
  ["💘", DECORATION_CATEGORIES.HEARTS],
  ["💝", DECORATION_CATEGORIES.HEARTS],
  ["♥️", DECORATION_CATEGORIES.HEARTS],
  ["♥", DECORATION_CATEGORIES.HEARTS],
  // Stars & Sparkles
  ["⭐", DECORATION_CATEGORIES.STARS],
  ["🌟", DECORATION_CATEGORIES.STARS],
  ["✨", DECORATION_CATEGORIES.STARS],
  ["💫", DECORATION_CATEGORIES.STARS],
  // Butterflies
  ["🦋", DECORATION_CATEGORIES.BUTTERFLIES],
  // Flowers
  ["🌸", DECORATION_CATEGORIES.FLOWERS],
  ["🌷", DECORATION_CATEGORIES.FLOWERS],
  ["🌹", DECORATION_CATEGORIES.FLOWERS],
  ["🌺", DECORATION_CATEGORIES.FLOWERS],
  ["🌼", DECORATION_CATEGORIES.FLOWERS],
  // Moon
  ["🌙", DECORATION_CATEGORIES.MOON],
  ["🌛", DECORATION_CATEGORIES.MOON],
  ["🌜", DECORATION_CATEGORIES.MOON],
  // Fire
  ["🔥", DECORATION_CATEGORIES.FIRE]
]);

function fallbackSegmentGraphemes(input) {
  const codePoints = Array.from(input);
  const clusters = [];
  let i = 0;

  while (i < codePoints.length) {
    let cluster = codePoints[i];
    i += 1;

    if (
      REGIONAL_INDICATOR_RE.test(cluster) &&
      i < codePoints.length &&
      REGIONAL_INDICATOR_RE.test(codePoints[i])
    ) {
      cluster += codePoints[i];
      i += 1;
    }

    while (i < codePoints.length) {
      const next = codePoints[i];
      if (next === ZWJ) {
        cluster += next;
        i += 1;
        if (i < codePoints.length) {
          cluster += codePoints[i];
          i += 1;
        }
        continue;
      }
      if (
        COMBINING_MARK_RE.test(next) ||
        SKIN_TONE_RE.test(next) ||
        KEYCAP_RE.test(next)
      ) {
        cluster += next;
        i += 1;
        continue;
      }
      break;
    }

    clusters.push(cluster);
  }

  return clusters;
}

/**
 * Segment any string into an array of visual grapheme clusters.
 * @param {string} str
 * @returns {string[]}
 */
export function segmentGraphemes(str) {
  if (!str) return [];
  const normalized = String(str).replace(/\r\n?/g, "\n");
  if (graphemeSegmenter) {
    const out = [];
    for (const part of graphemeSegmenter.segment(normalized)) {
      out.push(part.segment);
    }
    return out;
  }
  return fallbackSegmentGraphemes(normalized);
}

export function isWhitespaceGrapheme(grapheme) {
  return /^\s+$/u.test(grapheme);
}

export function isEmojiGrapheme(grapheme) {
  if (!grapheme) return false;
  if (
    grapheme.includes(ZWJ) ||
    grapheme.includes("\uFE0F") ||
    grapheme.includes("\u20E3")
  ) {
    return true;
  }
  try {
    return /\p{Extended_Pictographic}/u.test(grapheme);
  } catch {
    const cp = grapheme.codePointAt(0) || 0;
    return cp >= 0x1f000 || (cp >= 0x2600 && cp <= 0x27bf);
  }
}

/**
 * Classify whether a grapheme is a supported decorative emoji and return its category.
 * @param {string} grapheme
 * @returns {string|null}
 */
export function getDecorativeEmojiCategory(grapheme) {
  if (!grapheme) return null;
  if (DECORATIVE_EMOJI_MAP.has(grapheme)) {
    return DECORATIVE_EMOJI_MAP.get(grapheme);
  }
  // Strip optional variation selector FE0F/FE0E for cross-platform matching
  const stripped = grapheme.replace(/[\uFE0E\uFE0F]/g, "");
  return DECORATIVE_EMOJI_MAP.get(stripped) || null;
}

function buildLineTokensAndWords(linesToProcess) {
  const lines = [];
  const repeatLines = [];
  const flatTokens = [];
  const words = [];
  const uniqueSet = new Set();
  const uniqueGlyphs = [];
  let hasEmoji = false;

  for (let li = 0; li < linesToProcess.length; li += 1) {
    const lineTokens = linesToProcess[li];
    lines.push(lineTokens);

    const needsTrailingSpace =
      lineTokens.length > 1 &&
      !isWhitespaceGrapheme(lineTokens[lineTokens.length - 1]);
    repeatLines.push(needsTrailingSpace ? [...lineTokens, " "] : [...lineTokens]);

    if (
      li > 0 &&
      flatTokens.length > 0 &&
      !isWhitespaceGrapheme(flatTokens[flatTokens.length - 1])
    ) {
      flatTokens.push(" ");
    }

    for (const g of lineTokens) {
      flatTokens.push(g);
      if (!isWhitespaceGrapheme(g)) {
        if (isEmojiGrapheme(g)) hasEmoji = true;
        if (!uniqueSet.has(g)) {
          uniqueSet.add(g);
          uniqueGlyphs.push(g);
        }
      }
    }

    let currentWord = [];
    for (const g of lineTokens) {
      if (isWhitespaceGrapheme(g)) {
        if (currentWord.length > 0) {
          words.push(currentWord);
          currentWord = [];
        }
      } else {
        currentWord.push(g);
      }
    }
    if (currentWord.length > 0) {
      words.push(currentWord);
    }
  }

  const repeatStream =
    flatTokens.length > 1 &&
    !isWhitespaceGrapheme(flatTokens[flatTokens.length - 1])
      ? [...flatTokens, " "]
      : [...flatTokens];

  return {
    lines,
    repeatLines,
    repeatStream,
    words: words.length > 0 ? words : [[...uniqueGlyphs]],
    uniqueGlyphs: uniqueGlyphs.length > 0 ? uniqueGlyphs : ["*"],
    graphemeCount: flatTokens.filter((g) => !isWhitespaceGrapheme(g)).length,
    lineCount: lines.length,
    hasEmoji
  };
}

/**
 * Parse multiline custom portrait text, separating:
 * - Primary typography tokens (constructing the portrait itself)
 * - Decorative emoji intent (constructing the separate decoration layer)
 * - Fallback: if input contains ONLY decorative emojis with zero primary characters,
 *   they populate both primary typography and subtle decorations so emoji-only
 *   portraits remain full and expressive.
 */
export function parsePortraitText(rawText, fallbackText = "I LOVE YOU ❤️") {
  const safeInput =
    typeof rawText === "string" && rawText.trim().length > 0
      ? rawText
      : fallbackText;

  const normalized = safeInput.replace(/\r\n?/g, "\n");
  const rawLines = normalized
    .split("\n")
    .map((line) => line.replace(/\t/g, " ").trim())
    .filter((line) => line.length > 0);

  const linesToProcess = rawLines.length > 0 ? rawLines : [fallbackText];

  const segmentedAllLines = [];
  const primaryCandidateLines = [];
  const decorationCounts = {};
  const decorationGlyphs = {};
  const decorationOrder = [];
  let totalDecorations = 0;

  for (let li = 0; li < linesToProcess.length; li += 1) {
    const tokens = segmentGraphemes(linesToProcess[li]);
    segmentedAllLines.push(tokens);

    const primaryLine = [];
    for (let ti = 0; ti < tokens.length; ti += 1) {
      const g = tokens[ti];
      const cat = getDecorativeEmojiCategory(g);
      if (cat) {
        totalDecorations += 1;
        decorationCounts[cat] = (decorationCounts[cat] || 0) + 1;
        if (!decorationGlyphs[cat]) {
          decorationGlyphs[cat] = [];
          decorationOrder.push(cat);
        }
        if (!decorationGlyphs[cat].includes(g)) {
          decorationGlyphs[cat].push(g);
        }
      } else {
        primaryLine.push(g);
      }
    }

    // Collapse duplicate spaces left behind when decorative emojis were extracted
    const cleanedPrimary = [];
    for (let pi = 0; pi < primaryLine.length; pi += 1) {
      const tok = primaryLine[pi];
      const isSp = isWhitespaceGrapheme(tok);
      if (isSp && (cleanedPrimary.length === 0 || isWhitespaceGrapheme(cleanedPrimary[cleanedPrimary.length - 1]))) {
        continue;
      }
      cleanedPrimary.push(isSp ? " " : tok);
    }
    while (
      cleanedPrimary.length > 0 &&
      isWhitespaceGrapheme(cleanedPrimary[cleanedPrimary.length - 1])
    ) {
      cleanedPrimary.pop();
    }

    if (cleanedPrimary.length > 0) {
      primaryCandidateLines.push(cleanedPrimary);
    }
  }

  // If user supplied primary text alongside decorative emojis, separate them cleanly.
  // If user entered ONLY decorative emojis (e.g. "❤️ ✨ 🌸"), keep them for portrait rendering too.
  const hasPrimaryCharacters = primaryCandidateLines.length > 0;
  const effectivePortraitLines = hasPrimaryCharacters
    ? primaryCandidateLines
    : segmentedAllLines;

  const portraitParsed = buildLineTokensAndWords(effectivePortraitLines);
  const fullParsed = buildLineTokensAndWords(segmentedAllLines);

  return {
    raw: normalized,
    // Primary portrait text fields used by distribution engine
    lines: portraitParsed.lines,
    repeatLines: portraitParsed.repeatLines,
    repeatStream: portraitParsed.repeatStream,
    words: portraitParsed.words,
    uniqueGlyphs: portraitParsed.uniqueGlyphs,
    // Combined user input counts for UI display & aspect hints
    allUniqueGlyphs: fullParsed.uniqueGlyphs,
    graphemeCount: fullParsed.graphemeCount,
    lineCount: fullParsed.lineCount,
    hasEmoji: fullParsed.hasEmoji,
    hasPrimaryCharacters,
    decorations: {
      hasDecorations: totalDecorations > 0,
      totalCount: totalDecorations,
      counts: decorationCounts,
      glyphs: decorationGlyphs,
      categories: decorationOrder
    }
  };
}
