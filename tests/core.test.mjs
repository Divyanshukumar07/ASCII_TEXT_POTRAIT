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
import {
  analyzePortraitFidelity,
  compensateGlyphInkTone,
  getCellFidelityTone
} from "../src/styles/portraitFidelity.js";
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

  // Verify non-color styles enhance facial landmark contrast (pupil/brow darkValley vs sclera brightRidge)
  // independently without touching Original Colors (normal.usesFacialDetail === undefined)
  const darkEyeCell = {
    c: 20,
    r: 20,
    R: 60,
    G: 50,
    B: 45,
    glyph: "I",
    baseLum: 0.14,
    lum: 0.18,
    ink: 0.22,
    darkValley: 0.65,
    brightRidge: 0,
    edge: 0.3,
    fd: 0.35,
    localActivity: 0.4,
    subjectWeight: 1,
    fade: 1,
    isColorEmoji: false
  };
  const midSkinCell = {
    c: 22,
    r: 22,
    R: 150,
    G: 120,
    B: 105,
    glyph: "O",
    baseLum: 0.48,
    lum: 0.48,
    ink: 0.48,
    darkValley: 0,
    brightRidge: 0,
    edge: 0.05,
    fd: 0.4,
    localActivity: 0.08,
    subjectWeight: 0.9,
    fade: 1,
    isColorEmoji: false
  };
  const brightLidCell = {
    c: 21,
    r: 20,
    R: 215,
    G: 185,
    B: 165,
    glyph: "E",
    baseLum: 0.78,
    lum: 0.78,
    ink: 0.74,
    darkValley: 0,
    brightRidge: 0.55,
    edge: 0.3,
    fd: 0.35,
    localActivity: 0.4,
    subjectWeight: 1,
    fade: 1,
    isColorEmoji: false
  };
  const litThinCell = { ...midSkinCell, glyph: "I", baseLum: 0.60, lum: 0.60, ink: 0.60 };
  const litDenseCell = { ...midSkinCell, glyph: "E", baseLum: 0.60, lum: 0.60, ink: 0.60 };
  const mockTextRenderer = {
    getProfile: (g) => ({ inkDensity: g === "I" ? 0.22 : 0.64 })
  };

  const monoCtx = mono.prepareContext(
    [darkEyeCell, midSkinCell, brightLidCell, litThinCell, litDenseCell],
    80,
    100,
    mockTextRenderer
  );
  mono.mapCell(darkEyeCell, 80, 100, monoCtx, mockTextRenderer);
  mono.mapCell(midSkinCell, 80, 100, monoCtx, mockTextRenderer);
  mono.mapCell(brightLidCell, 80, 100, monoCtx, mockTextRenderer);
  mono.mapCell(litThinCell, 80, 100, monoCtx, mockTextRenderer);
  mono.mapCell(litDenseCell, 80, 100, monoCtx, mockTextRenderer);

  assert.equal(mono.usesPortraitFidelity, true);
  assert.equal(mono.usesAdaptiveGlyphs, false);

  const darkMonoV = Number(darkEyeCell.styleColor.match(/rgb\((\d+),/)[1]);
  const midMonoV = Number(midSkinCell.styleColor.match(/rgb\((\d+),/)[1]);
  const brightMonoV = Number(brightLidCell.styleColor.match(/rgb\((\d+),/)[1]);
  assert.ok(darkMonoV >= 34 && darkMonoV < 100, `Expected readable dark eye shadow, got ${darkMonoV}`);
  assert.ok(midMonoV > darkMonoV && midMonoV < brightMonoV, `Expected smooth monotonic skin tone progression`);
  assert.ok(brightMonoV > 180, `Expected luminous catchlight/lid contrast, got ${brightMonoV}`);
  assert.ok(brightMonoV - darkMonoV >= 110, `Expected strong eye contrast gap, got ${brightMonoV - darkMonoV}`);

  // Ink-density compensation lifts thin "I" relative to dense "E" at equal mid/bright skin tone
  const thinV = Number(litThinCell.styleColor.match(/rgb\((\d+),/)[1]);
  const denseV = Number(litDenseCell.styleColor.match(/rgb\((\d+),/)[1]);
  assert.ok(thinV > denseV, `Expected ink-density compensation to lift thin 'I' (${thinV}) > 'E' (${denseV})`);

  // 80s Retro CRT: reuses portraitFidelity with strict R=G=B monochrome, pure black CRT glass, CRT enabled, and flicker
  assert.equal(retro.usesPortraitFidelity, true);
  assert.equal(retro.usesAdaptiveGlyphs, false);
  assert.equal(retro.crt, true);
  assert.equal(retro.background, "#000000");
  assert.ok(retro.flickerAmplitude > 0);
  const retroDark = { ...darkEyeCell };
  const retroMid = { ...midSkinCell };
  const retroBright = { ...brightLidCell };
  const retroThin = { ...litThinCell };
  const retroDense = { ...litDenseCell };
  const retroCtx = retro.prepareContext(
    [retroDark, retroMid, retroBright, retroThin, retroDense],
    80,
    100,
    mockTextRenderer
  );
  for (const rc of [retroDark, retroMid, retroBright, retroThin, retroDense]) {
    retro.mapCell(rc, 80, 100, retroCtx, mockTextRenderer);
    const m = rc.styleColor.match(/^rgb\((\d+),(\d+),(\d+)\)$/);
    assert.ok(m, `Expected rgb() monochrome color for Retro CRT, got ${rc.styleColor}`);
    assert.equal(m[1], m[2]);
    assert.equal(m[2], m[3]);
  }
  const rDarkV = Number(retroDark.styleColor.match(/rgb\((\d+),/)[1]);
  const rMidV = Number(retroMid.styleColor.match(/rgb\((\d+),/)[1]);
  const rBrightV = Number(retroBright.styleColor.match(/rgb\((\d+),/)[1]);
  assert.ok(rDarkV < rMidV && rMidV < rBrightV, "Expected monotonic Retro CRT tonal progression");
  assert.ok(rBrightV - rDarkV >= 110, `Expected strong Retro CRT eye contrast, got ${rBrightV - rDarkV}`);
  const rThinV = Number(retroThin.styleColor.match(/rgb\((\d+),/)[1]);
  const rDenseV = Number(retroDense.styleColor.match(/rgb\((\d+),/)[1]);
  assert.ok(rThinV > rDenseV, `Expected Retro CRT ink-density compensation to lift thin 'I' (${rThinV}) > 'E' (${rDenseV})`);

  // Normal: retains original channel ordering and exact protected RGB/alpha output
  const normal = getStyleById(STYLE_IDS.NORMAL);
  normal.mapCell(sampleCell, 80, 100);
  assert.equal(normal.usesPortraitFidelity, undefined);
  assert.equal(normal.usesFacialDetail, undefined);
  assert.equal(normal.usesAdaptiveGlyphs, undefined);
  assert.equal(normal.fidelityUnderlayAlpha, undefined);
  assert.equal(normal.styleColor || normal.id, "normal");
  const expectedNormalSample = {
    color: "rgb(211,64,36)",
    tintHex: "rgb(211,64,36)",
    alpha: 0.54 + 0.46 * Math.pow(0.72, 0.70)
  };
  assert.equal(sampleCell.styleColor, expectedNormalSample.color);
  assert.equal(sampleCell.styleTintHex, expectedNormalSample.tintHex);
  assert.ok(Math.abs(sampleCell.styleAlpha - expectedNormalSample.alpha) < 1e-9);

  // Cyberpunk: uses portraitFidelity, dark void background, no CRT, vivid cyan/violet/pink luminance-monotonic ramp
  const cyber = getStyleById(STYLE_IDS.CYBERPUNK);
  assert.equal(cyber.crt, false);
  assert.equal(cyber.usesPortraitFidelity, true);
  assert.equal(cyber.usesAdaptiveGlyphs, false);
  assert.equal(cyber.tintedUnderlay, true);
  cyber.mapCell(sampleCell, 80, 100);
  assert.match(sampleCell.styleColor, /^rgb\(\d+,\d+,\d+\)$/);

  const cyberDark = { ...darkEyeCell };
  const cyberMid = { ...midSkinCell };
  const cyberBright = { ...brightLidCell };
  const cyberThin = { ...litThinCell };
  const cyberDense = { ...litDenseCell };
  const cyberCtx = cyber.prepareContext(
    [cyberDark, cyberMid, cyberBright, cyberThin, cyberDense],
    80,
    100,
    mockTextRenderer
  );
  const cyberLuma = (cell) => {
    const [, r, g, b] = cell.styleColor.match(/^rgb\((\d+),(\d+),(\d+)\)$/).map(Number);
    return 0.299 * r + 0.587 * g + 0.114 * b;
  };
  const cyberChroma = (cell) => {
    const [, r, g, b] = cell.styleColor.match(/^rgb\((\d+),(\d+),(\d+)\)$/).map(Number);
    return Math.max(r, g, b) - Math.min(r, g, b);
  };
  for (const cc of [cyberDark, cyberMid, cyberBright, cyberThin, cyberDense]) {
    cyber.mapCell(cc, 80, 100, cyberCtx, mockTextRenderer);
  }
  const cDarkY = cyberLuma(cyberDark);
  const cMidY = cyberLuma(cyberMid);
  const cBrightY = cyberLuma(cyberBright);
  assert.ok(cDarkY < cMidY && cMidY < cBrightY, "Expected monotonic Cyberpunk luminance progression");
  assert.ok(cBrightY - cDarkY >= 100, `Expected strong Cyberpunk eye contrast gap, got ${cBrightY - cDarkY}`);
  assert.ok(cyberChroma(cyberDark) >= 40, "Expected vibrant violet saturation on Cyberpunk shadows");
  assert.ok(cyberChroma(cyberMid) >= 40, "Expected vibrant neon saturation on Cyberpunk midtones");
  assert.ok(
    cyberLuma(cyberThin) > cyberLuma(cyberDense),
    "Expected Cyberpunk ink-density compensation to lift thin 'I' > 'E'"
  );

  // Color distribution check: outer neutral/hair background stays violet while facial highlight gets selective cyan
  const outerHairCell = {
    c: 4,
    r: 4,
    R: 220,
    G: 220,
    B: 215,
    baseLum: 0.85,
    lum: 0.85,
    ink: 0.85,
    fd: 1.6,
    subjectWeight: 0.42,
    hair: 0.6,
    fade: 1,
    glyph: "O"
  };
  const faceHighlightCell = {
    c: 30,
    r: 30,
    R: 245,
    G: 218,
    B: 196,
    baseLum: 0.88,
    lum: 0.88,
    ink: 0.88,
    fd: 0.3,
    subjectWeight: 1,
    hair: 0,
    fade: 1,
    glyph: "O"
  };
  const distCtx = cyber.prepareContext([outerHairCell, faceHighlightCell], 80, 100, mockTextRenderer);
  cyber.mapCell(outerHairCell, 80, 100, distCtx, mockTextRenderer);
  cyber.mapCell(faceHighlightCell, 80, 100, distCtx, mockTextRenderer);
  const [, or, og, ob] = outerHairCell.styleColor.match(/^rgb\((\d+),(\d+),(\d+)\)$/).map(Number);
  const [, fr, fg, fb] = faceHighlightCell.styleColor.match(/^rgb\((\d+),(\d+),(\d+)\)$/).map(Number);
  assert.ok(ob > og && or > og * 0.9, `Expected violet tone on outer hair/wall, got ${outerHairCell.styleColor}`);
  assert.ok(fb > fr && fg > fr, `Expected selective cyan tone on facial highlight, got ${faceHighlightCell.styleColor}`);

  // Vintage Sepia: uses portraitFidelity, archival R >= G >= B warmth (R - B <= 70), monotonic contrast, and ink compensation
  assert.equal(sepia.usesPortraitFidelity, true);
  assert.equal(sepia.usesAdaptiveGlyphs, false);
  assert.equal(sepia.tintedUnderlay, true);
  assert.equal(sepia.crt, false);
  const sepiaDark = { ...darkEyeCell };
  const sepiaMid = { ...midSkinCell };
  const sepiaBright = { ...brightLidCell };
  const sepiaThin = { ...litThinCell };
  const sepiaDense = { ...litDenseCell };
  const sepiaCtx = sepia.prepareContext(
    [sepiaDark, sepiaMid, sepiaBright, sepiaThin, sepiaDense],
    80,
    100,
    mockTextRenderer
  );
  for (const sc of [sepiaDark, sepiaMid, sepiaBright, sepiaThin, sepiaDense]) {
    sepia.mapCell(sc, 80, 100, sepiaCtx, mockTextRenderer);
    const [, r, g, b] = sc.styleColor.match(/^rgb\((\d+),(\d+),(\d+)\)$/).map(Number);
    assert.ok(r >= g && g >= b, `Expected warm R>=G>=B sepia ordering, got ${sc.styleColor}`);
    assert.ok(r - b <= 70, `Expected restrained archival sepia warmth (R-B<=70), got ${sc.styleColor}`);
  }
  const sDarkY = cyberLuma(sepiaDark);
  const sMidY = cyberLuma(sepiaMid);
  const sBrightY = cyberLuma(sepiaBright);
  assert.ok(sDarkY < sMidY && sMidY < sBrightY, "Expected monotonic Vintage Sepia luminance progression");
  assert.ok(sBrightY - sDarkY >= 110, `Expected strong Vintage Sepia eye contrast gap, got ${sBrightY - sDarkY}`);
  assert.ok(
    cyberLuma(sepiaThin) > cyberLuma(sepiaDense),
    "Expected Vintage Sepia ink-density compensation to lift thin 'I' > 'E'"
  );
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

test("Shared portraitFidelity preserves polarity, headroom, lip separation, and grayscale fallback without mutating cells", () => {
  const cols = 8;
  const rows = 8;
  const gridCells = [];
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      gridCells.push({
        c,
        r,
        R: 130,
        G: 104,
        B: 92,
        baseLum: 0.44,
        lum: 0.44,
        ink: 0.44,
        detail: 0,
        featureContrast: 0,
        broadDetail: 0,
        localActivity: 0.08,
        subjectWeight: 1,
        fade: 1,
        glyph: "O"
      });
    }
  }

  const at = (c, r) => gridCells[r * cols + c];
  const pupil = Object.assign(at(2, 2), {
    R: 32,
    G: 30,
    B: 30,
    baseLum: 0.12,
    lum: 0.12,
    ink: 0.12,
    detail: -0.08,
    featureContrast: -0.1,
    eye: { u: 0, v: 0 }
  });
  const sclera = Object.assign(at(3, 2), {
    R: 240,
    G: 240,
    B: 242,
    baseLum: 0.9,
    lum: 0.9,
    ink: 0.9,
    detail: 0.08,
    featureContrast: 0.1,
    eye: { u: 0.3, v: 0 }
  });
  const shadedSkin = Object.assign(at(1, 3), {
    R: 112,
    G: 88,
    B: 74,
    baseLum: 0.36,
    lum: 0.36,
    ink: 0.36
  });
  const litCheek = Object.assign(at(5, 3), {
    R: 224,
    G: 185,
    B: 160,
    baseLum: 0.78,
    lum: 0.78,
    ink: 0.78
  });
  // Equal Rec.601 baseLum (0.44) as neutral cheek skin at (1, 5), but rosy chromatic lip tone
  const lipCell = Object.assign(at(4, 5), {
    R: 165,
    G: 75,
    B: 75,
    baseLum: 0.44,
    lum: 0.44,
    ink: 0.44
  });
  const adjCheek = at(1, 5);

  const mockTr = {
    getProfile: (g) => ({ inkDensity: g === "I" ? 0.22 : 0.64 })
  };
  const beforeLip = { R: lipCell.R, G: lipCell.G, B: lipCell.B, lum: lipCell.lum, ink: lipCell.ink };
  const ctx = analyzePortraitFidelity(gridCells, cols, rows, mockTr);

  // Zero mutation of core cell data
  assert.equal(lipCell.R, beforeLip.R);
  assert.equal(lipCell.G, beforeLip.G);
  assert.equal(lipCell.B, beforeLip.B);
  assert.equal(lipCell.lum, beforeLip.lum);
  assert.equal(lipCell.ink, beforeLip.ink);

  const tPupil = getCellFidelityTone(pupil, ctx);
  const tShaded = getCellFidelityTone(shadedSkin, ctx);
  const tLit = getCellFidelityTone(litCheek, ctx);
  const tSclera = getCellFidelityTone(sclera, ctx);
  const tLip = getCellFidelityTone(lipCell, ctx);
  const tCheek = getCellFidelityTone(adjCheek, ctx);

  assert.ok(tPupil < tShaded && tShaded < tLit && tLit < tSclera, "Expected strict tonal polarity");
  assert.ok(tLit < 0.90, `Expected highlight headroom < 0.90 on lit cheek, got ${tLit}`);
  assert.ok(tLip < tCheek - 0.03, `Expected rosy lip (${tLip}) darker than iso-luminant cheek (${tCheek})`);

  // Symmetric ink-density compensation preserves deep shadows while equalizing midtones
  const compThin = compensateGlyphInkTone(0.55, { glyph: "I" }, ctx, mockTr);
  const compDense = compensateGlyphInkTone(0.55, { glyph: "O" }, ctx, mockTr);
  assert.ok(compThin > compDense);
  const compDark = compensateGlyphInkTone(0.06, { glyph: "I" }, ctx, mockTr);
  assert.ok(Math.abs(compDark - 0.06) < 0.002);

  // Pure grayscale fallback produces zero chromatic shift
  const grayGrid = [
    { c: 0, r: 0, R: 80, G: 80, B: 80, baseLum: 0.31, glyph: "O" },
    { c: 1, r: 0, R: 180, G: 180, B: 180, baseLum: 0.71, glyph: "I" }
  ];
  const grayCtx = analyzePortraitFidelity(grayGrid, 2, 1, mockTr);
  assert.equal(grayCtx.chromaContrasts[0], 0);
  assert.equal(grayCtx.chromaContrasts[1], 0);
});
