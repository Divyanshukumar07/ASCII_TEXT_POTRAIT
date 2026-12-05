import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT_PORTRAIT_TEXT,
  DISTRIBUTION_MODES,
  MOSAIC_POSITIONS,
  MOSAIC_SHAPES,
  PORTRAIT_QUALITIES,
  STYLE_IDS,
  createDefaultSettings
} from "../src/config/defaults.js";
import {
  DECORATION_CATEGORIES,
  parsePortraitText,
  segmentGraphemes
} from "../src/utils/unicode.js";
import { resolveAutoMosaicSpec } from "../src/engine/emojiMosaic.js";
import { getAllStyles, getStyleById } from "../src/styles/registry.js";
import { computeGridLayout } from "../src/engine/imageProcessor.js";

test("Unicode grapheme segmentation keeps emojis, ZWJ families, skin tones, and flags intact", () => {
  const family = "👨‍👩‍👧‍👦";
  const wave = "👋🏽";
  const heart = "❤️";
  const flag = "🇮🇳";
  const accent = "e\u0301";
  const keycap = "1️⃣";

  assert.deepEqual(segmentGraphemes(family), [family]);
  assert.deepEqual(segmentGraphemes(wave), [wave]);
  assert.deepEqual(segmentGraphemes(heart), [heart]);
  assert.deepEqual(segmentGraphemes(flag), [flag]);
  assert.deepEqual(segmentGraphemes(accent), [accent]);
  assert.deepEqual(segmentGraphemes(keycap), [keycap]);

  const mixed = segmentGraphemes("I ❤️ YOU DIVYANSHU ✨");
  assert.equal(mixed.length, 19);
  assert.equal(mixed[2], "❤️");
  assert.equal(mixed[18], "✨");
});

test("Multiline portrait text parsing separates primary text from decorative emojis with emoji-only fallback", () => {
  const parsed = parsePortraitText("I LOVE YOU\nDIVYANSHU ❤️\n✨ 🌸", DEFAULT_PORTRAIT_TEXT);
  assert.equal(parsed.lineCount, 3);
  assert.equal(parsed.hasPrimaryCharacters, true);
  assert.equal(parsed.words.length, 4); // I, LOVE, YOU, DIVYANSHU
  assert.equal(parsed.hasEmoji, true);
  assert.ok(parsed.allUniqueGlyphs.includes("❤️"));
  assert.ok(parsed.allUniqueGlyphs.includes("🌸"));
  assert.equal(parsed.decorations.hasDecorations, true);
  assert.deepEqual(parsed.decorations.categories, [
    DECORATION_CATEGORIES.HEARTS,
    DECORATION_CATEGORIES.STARS,
    DECORATION_CATEGORIES.FLOWERS
  ]);

  // Emoji-only input falls back cleanly to keeping emojis in primary grid too
  const emojiOnly = parsePortraitText("❤️ ✨ 🌸", DEFAULT_PORTRAIT_TEXT);
  assert.equal(emojiOnly.hasPrimaryCharacters, false);
  assert.ok(emojiOnly.uniqueGlyphs.includes("❤️"));
  assert.ok(emojiOnly.uniqueGlyphs.includes("🌸"));

  const emptyFallback = parsePortraitText("   \n   ", "I LOVE YOU ❤️");
  assert.equal(emptyFallback.lineCount, 1);
  assert.ok(emptyFallback.allUniqueGlyphs.includes("❤️"));
  assert.equal(emptyFallback.decorations.counts[DECORATION_CATEGORIES.HEARTS], 1);
});

test("Default settings enforce updated defaults for cutout, eye animation, mosaic position, intensity, and quality", () => {
  const s = createDefaultSettings();
  assert.equal(s.text, DEFAULT_PORTRAIT_TEXT);
  assert.equal(s.distributionMode, DISTRIBUTION_MODES.INTELLIGENT);
  assert.equal(s.distributionIntensity, 70);
  assert.equal(s.portraitQuality, PORTRAIT_QUALITIES.BALANCED);
  assert.equal(s.mosaicEnabled, true);
  assert.equal(s.mosaicPosition, MOSAIC_POSITIONS.UPPER_LEFT);
  assert.deepEqual(Object.values(MOSAIC_POSITIONS), [
    MOSAIC_POSITIONS.UPPER_LEFT,
    MOSAIC_POSITIONS.ABOVE,
    MOSAIC_POSITIONS.UPPER_RIGHT,
    MOSAIC_POSITIONS.CUSTOM
  ]);
  assert.equal(s.cutoutBackdrop, false);
  assert.equal(s.decorationsEnabled, false);
  assert.equal(s.effects.particles, false);
  assert.equal(s.effects.eyeBlink, false);
  assert.equal(s.effects.eyeTracking, false);
  assert.equal(s.style, STYLE_IDS.NORMAL);
});

test("EmojiMosaic auto-spec resolves matching emoji and silhouette shape from text", () => {
  assert.deepEqual(
    resolveAutoMosaicSpec(parsePortraitText("I LOVE YOU ❤️"), "", MOSAIC_SHAPES.AUTO),
    { emoji: "❤️", shape: MOSAIC_SHAPES.HEART }
  );
  assert.deepEqual(
    resolveAutoMosaicSpec(parsePortraitText("DIVYANSHU ⭐"), "", MOSAIC_SHAPES.AUTO),
    { emoji: "⭐", shape: MOSAIC_SHAPES.STAR }
  );
  assert.deepEqual(
    resolveAutoMosaicSpec(parsePortraitText("LOVE 💕 FOREVER"), "", MOSAIC_SHAPES.AUTO),
    { emoji: "💕", shape: MOSAIC_SHAPES.HEART }
  );
  assert.deepEqual(
    resolveAutoMosaicSpec(parsePortraitText("YOU ARE MY 🌙"), "", MOSAIC_SHAPES.AUTO),
    { emoji: "🌙", shape: MOSAIC_SHAPES.CUSTOM }
  );
  assert.deepEqual(
    resolveAutoMosaicSpec(parsePortraitText("🌸 BEAUTIFUL 🌸"), "", MOSAIC_SHAPES.AUTO),
    { emoji: "🌸", shape: MOSAIC_SHAPES.FLOWER }
  );
  assert.deepEqual(
    resolveAutoMosaicSpec(parsePortraitText("PLAIN NAME"), "", MOSAIC_SHAPES.AUTO),
    { emoji: "❤️", shape: MOSAIC_SHAPES.HEART }
  );
});

test("All five visual styles obey palette and CRT strictness invariants", () => {
  const styles = getAllStyles();
  assert.equal(styles.length, 5);

  const sampleCell = {
    c: 10,
    r: 10,
    R: 220,
    G: 85,
    B: 60,
    ink: 0.72,
    edge: 0.25,
    fade: 1,
    isColorEmoji: false
  };

  // Retro CRT: pure black background, monochrome white/grey ONLY, CRT enabled
  const retro = getStyleById(STYLE_IDS.RETRO);
  assert.equal(retro.background, "#000000");
  assert.equal(retro.crt, true);
  assert.equal(retro.emojiMode, "mono");
  retro.mapCell(sampleCell, 80, 100);
  const retroMatch = sampleCell.styleColor.match(/rgb\((\d+),(\d+),(\d+)\)/);
  assert.ok(retroMatch);
  assert.equal(retroMatch[1], retroMatch[2]);
  assert.equal(retroMatch[2], retroMatch[3]);

  // Clean Monochrome: pure black background, monochrome white/grey, NO CRT, NO flicker
  const mono = getStyleById(STYLE_IDS.MONOCHROME);
  assert.equal(mono.background, "#000000");
  assert.equal(mono.crt, false);
  assert.equal(mono.flickerAmplitude, 0);
  assert.equal(mono.emojiMode, "mono");
  mono.mapCell(sampleCell, 80, 100);
  const monoMatch = sampleCell.styleColor.match(/rgb\((\d+),(\d+),(\d+)\)/);
  assert.ok(monoMatch);
  assert.equal(monoMatch[1], monoMatch[2]);
  assert.equal(monoMatch[2], monoMatch[3]);

  // Sepia: warm brown/cream (R >= G >= B)
  const sepia = getStyleById(STYLE_IDS.SEPIA);
  assert.equal(sepia.crt, false);
  sepia.mapCell(sampleCell, 80, 100);
  const sepiaMatch = sampleCell.styleColor.match(/rgb\((\d+),(\d+),(\d+)\)/);
  assert.ok(sepiaMatch);
  assert.ok(Number(sepiaMatch[1]) >= Number(sepiaMatch[2]));
  assert.ok(Number(sepiaMatch[2]) >= Number(sepiaMatch[3]));

  // Normal: retains original channel ordering (R > G > B for warm skin sample)
  const normal = getStyleById(STYLE_IDS.NORMAL);
  normal.mapCell(sampleCell, 80, 100);
  const normalMatch = sampleCell.styleColor.match(/rgb\((\d+),(\d+),(\d+)\)/);
  assert.ok(normalMatch);
  assert.ok(Number(normalMatch[1]) > Number(normalMatch[2]));

  // Cyberpunk: dark background, no CRT
  const cyber = getStyleById(STYLE_IDS.CYBERPUNK);
  assert.equal(cyber.crt, false);
  cyber.mapCell(sampleCell, 80, 100);
  assert.match(sampleCell.styleColor, /^rgb\(\d+,\d+,\d+\)$/);
});

test("Grid layout preserves photograph aspect ratio and caps cell budget on mobile", () => {
  const desktop = computeGridLayout(1200, 1600, 1280, 800, 10, 82, 1.0, 0.65);
  const desktopRatio = desktop.portraitW / desktop.portraitH;
  assert.ok(Math.abs(desktopRatio - 0.75) < 0.01);
  assert.ok(desktop.rows * desktop.cols <= 14500);

  const mobile = computeGridLayout(2400, 1800, 375, 480, 6, 100, 1.0, 0.65);
  const mobileRatio = mobile.portraitW / mobile.portraitH;
  assert.ok(Math.abs(mobileRatio - 4 / 3) < 0.01);
  assert.ok(mobile.rows * mobile.cols <= 8500);
});
