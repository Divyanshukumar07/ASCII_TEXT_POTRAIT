import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

/**
 * Lightweight Canvas2D & DOM mock for running the complete image-processing,
 * text-measurement, distribution, animation, style-switching, and export pipeline in Node.
 */
function installBrowserEnvMock() {
  class MockCanvasContext {
    constructor(canvas) {
      this.canvas = canvas;
      this.font = "12px monospace";
      this.fillStyle = "#000000";
      this.strokeStyle = "#000000";
      this.globalAlpha = 1;
      this.globalCompositeOperation = "source-over";
      this.textBaseline = "top";
      this.textAlign = "left";
      this.filter = "none";
      this.imageSmoothingEnabled = true;
      this.imageSmoothingQuality = "high";
      this.lineWidth = 1;
      this.drawCalls = [];
      this.textCalls = [];
      this._pixels = null;
    }

    _ensurePixels() {
      const len = this.canvas.width * this.canvas.height * 4;
      if (!this._pixels || this._pixels.length !== len) {
        this._pixels = new Uint8ClampedArray(len);
      }
      return this._pixels;
    }

    save() {}
    restore() {}
    setTransform() {}
    translate() {}
    scale() {}
    beginPath() {}
    closePath() {}
    moveTo() {}
    lineTo() {}
    arc() {}
    ellipse() {}
    stroke() {}
    fill() {}
    clip() {}
    clearRect(x, y, w, h) {
      const px = this._ensurePixels();
      px.fill(0);
    }
    fillRect() {}
    createRadialGradient() {
      return { addColorStop() {} };
    }
    createLinearGradient() {
      return { addColorStop() {} };
    }
    createPattern() {
      return {};
    }
    measureText(str) {
      // Simulate wider metrics for emojis/pictographs vs Latin glyphs
      const cp = str.codePointAt(0) || 0;
      const isEmoji = cp >= 0x1f000 || str.includes("\uFE0F") || str.includes("\u200D");
      const m = this.font.match(/(\d+(?:\.\d+)?)px/);
      const size = m ? parseFloat(m[1]) : 16;
      return { width: size * (isEmoji ? 1.15 : 0.6) };
    }
    fillText(text, x, y) {
      this.textCalls.push({
        text,
        x,
        y,
        fillStyle: this.fillStyle,
        globalAlpha: this.globalAlpha
      });
      // Populate synthetic ink into tiny measure canvas so inkDensity differs across glyphs
      if (this.canvas.width <= 64 && this.canvas.height <= 64) {
        const px = this._ensurePixels();
        const isLightGlyph = [".", "-", ":", "I", "i", "l", "✨"].includes(text);
        const coverage = isLightGlyph ? 0.22 : 0.65;
        const limit = Math.floor((px.length / 4) * coverage);
        const isColor = (text.codePointAt(0) || 0) >= 0x1f000 || text.includes("\uFE0F");
        for (let i = 0; i < limit; i += 1) {
          const j = i * 4;
          px[j] = isColor ? 240 : 255;
          px[j + 1] = isColor ? 60 : 255;
          px[j + 2] = isColor ? 80 : 255;
          px[j + 3] = 255;
        }
      }
    }
    drawImage(src, dx, dy, dw, dh) {
      this.drawCalls.push({ src, dx, dy, dw, dh });
      if (src && src._mockPixels) {
        // Resample synthetic portrait pixels onto target grid
        const dstPx = this._ensurePixels();
        const sw = src.width;
        const sh = src.height;
        const tw = this.canvas.width;
        const th = this.canvas.height;
        for (let r = 0; r < th; r += 1) {
          for (let c = 0; c < tw; c += 1) {
            const sc = Math.min(sw - 1, Math.floor((c / tw) * sw));
            const sr = Math.min(sh - 1, Math.floor((r / th) * sh));
            const si = (sr * sw + sc) * 4;
            const di = (r * tw + c) * 4;
            dstPx[di] = src._mockPixels[si];
            dstPx[di + 1] = src._mockPixels[si + 1];
            dstPx[di + 2] = src._mockPixels[si + 2];
            dstPx[di + 3] = src._mockPixels[si + 3];
          }
        }
      }
    }
    createImageData(w, h) {
      return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
    }
    putImageData(imgData) {
      this._pixels = new Uint8ClampedArray(imgData.data);
    }
    getImageData(x, y, w, h) {
      const px = this._ensurePixels();
      return { width: w, height: h, data: px.slice(0, w * h * 4) };
    }
  }

  class MockCanvas {
    constructor(w = 300, h = 150) {
      this.width = w;
      this.height = h;
      this.style = {};
      this._ctx = new MockCanvasContext(this);
    }
    getContext() {
      return this._ctx;
    }
  }

  globalThis.document = {
    createElement(tag) {
      if (tag === "canvas") return new MockCanvas();
      return {};
    }
  };

  globalThis.window = {
    devicePixelRatio: 2,
    matchMedia: () => ({ matches: false })
  };

  let nextRafId = 1;
  globalThis.requestAnimationFrame = () => nextRafId++;
  globalThis.cancelAnimationFrame = () => {};

  return { MockCanvas };
}

const { MockCanvas } = installBrowserEnvMock();

const { createDefaultSettings, DISTRIBUTION_MODES, STYLE_IDS } = await import(
  "../src/config/defaults.js"
);
const { PortraitRenderer } = await import("../src/engine/portraitRenderer.js");
const { QualityManager, QUALITY_TIERS } = await import("../src/engine/qualityManager.js");
const { validateImageFile } = await import("../src/utils/imageValidation.js");

function createSyntheticPortraitSource(w = 120, h = 150, transparentBg = false) {
  const src = new MockCanvas(w, h);
  const px = new Uint8ClampedArray(w * h * 4);
  for (let r = 0; r < h; r += 1) {
    for (let c = 0; c < w; c += 1) {
      const i = (r * w + c) * 4;
      const nx = c / w;
      const ny = r / h;
      const distFace = Math.hypot((nx - 0.5) / 0.22, (ny - 0.42) / 0.26);
      const inShoulders = ny > 0.68 && Math.abs(nx - 0.5) < 0.36;
      if (distFace < 1.0) {
        // Face shading (bright forehead/cheeks, darker eyes/lips)
        const eyeL = Math.hypot((nx - 0.42) / 0.04, (ny - 0.37) / 0.025) < 1;
        const eyeR = Math.hypot((nx - 0.58) / 0.04, (ny - 0.37) / 0.025) < 1;
        if (eyeL || eyeR) {
          px[i] = 30;
          px[i + 1] = 25;
          px[i + 2] = 30;
        } else {
          px[i] = 225;
          px[i + 1] = 175;
          px[i + 2] = 148;
        }
        px[i + 3] = 255;
      } else if (inShoulders) {
        px[i] = 48;
        px[i + 1] = 65;
        px[i + 2] = 105;
        px[i + 3] = 255;
      } else if (transparentBg) {
        px[i] = 0;
        px[i + 1] = 0;
        px[i + 2] = 0;
        px[i + 3] = 0;
      } else {
        // White studio backdrop
        px[i] = 248;
        px[i + 1] = 248;
        px[i + 2] = 248;
        px[i + 3] = 255;
      }
    }
  }
  src._mockPixels = px;
  return {
    source: src,
    width: w,
    height: h,
    originalWidth: w,
    originalHeight: h,
    name: "Synthetic Portrait"
  };
}

test("Image validation inspects magic bytes for JPEG, PNG, WebP and rejects spoofed or invalid files", async () => {
  const scratchDir =
    "C:/Users/Divyanshu Kumar/.gemini/antigravity/brain/06115524-cecd-43c0-b082-50b1037c967d/scratch";

  const makeMockFile = (filePath, mime) => {
    const buf = fs.readFileSync(filePath);
    return {
      name: path.basename(filePath),
      type: mime,
      size: buf.length,
      slice(start, end) {
        const sub = buf.subarray(start, end);
        return {
          async arrayBuffer() {
            return sub.buffer.slice(sub.byteOffset, sub.byteOffset + sub.byteLength);
          }
        };
      }
    };
  };

  const jpgRes = await validateImageFile(
    makeMockFile(path.join(scratchDir, "test-portrait.jpg"), "image/jpeg")
  );
  assert.equal(jpgRes.valid, true);
  assert.equal(jpgRes.format, "image/jpeg");

  const pngRes = await validateImageFile(
    makeMockFile(path.join(scratchDir, "test-transparent.png"), "image/png")
  );
  assert.equal(pngRes.valid, true);
  assert.equal(pngRes.format, "image/png");

  const webpRes = await validateImageFile(
    makeMockFile(path.join(scratchDir, "test-portrait.webp"), "image/webp")
  );
  assert.equal(webpRes.valid, true);
  assert.equal(webpRes.format, "image/webp");

  const fakePngRes = await validateImageFile(
    makeMockFile(path.join(scratchDir, "invalid-fake.png"), "image/png")
  );
  assert.equal(fakePngRes.valid, false);
  assert.match(fakePngRes.error, /not a valid/i);

  const oversizedRes = await validateImageFile({
    name: "huge.jpg",
    type: "image/jpeg",
    size: 30 * 1024 * 1024,
    slice: () => ({ arrayBuffer: async () => new ArrayBuffer(16) })
  });
  assert.equal(oversizedRes.valid, false);
  assert.match(oversizedRes.error, /too large/i);
});

test("PortraitRenderer processes opaque & transparent portraits, switches modes/styles live, animates, and exports cleanly", () => {
  const mainCanvas = new MockCanvas(1024, 768);
  const settings = createDefaultSettings();
  const renderer = new PortraitRenderer(mainCanvas, settings);

  renderer.resize(1024, 768);
  renderer.setImage(createSyntheticPortraitSource(120, 150, false), true);
  assert.equal(renderer.hasImage(), true);
  assert.ok(renderer.portrait.cells.length > 100);
  const opaqueNoCutoutCount = renderer.portrait.cells.length;

  // Enabling Auto Backdrop Cutout isolates uniform white studio walls cleanly
  renderer.updateImageSettings({ cutoutBackdrop: true });
  assert.ok(renderer.portrait.cells.length < opaqueNoCutoutCount);
  renderer.updateImageSettings({ cutoutBackdrop: false });

  // Verify Distribution Intensity ONLY controls placement/coverage/spacing,
  // leaving processed image brightness, contrast, luminance, and glyph lighting unchanged
  const snapshotBaseLum = renderer.portrait.cells.map((c) => c.baseLum);
  const snapshotLum = renderer.portrait.cells.map((c) => c.lum);

  renderer.updateCompositionSettings({ distributionIntensity: 10 });
  const lowSnapshot = renderer.portrait.cells.map((c) => ({
    glyph: c.glyph,
    ink: c.ink,
    scale: c.glyphScale,
    bold: c.isBold,
    color: c.styleColor
  }));
  const lowNonSpace = lowSnapshot.filter((c) => c.glyph !== " ").length;

  renderer.updateCompositionSettings({ distributionIntensity: 50 });
  const midNonSpace = renderer.portrait.cells.filter((c) => c.glyph !== " ").length;

  renderer.updateCompositionSettings({ distributionIntensity: 95 });
  const highSnapshot = renderer.portrait.cells.map((c) => ({
    glyph: c.glyph,
    ink: c.ink,
    scale: c.glyphScale,
    bold: c.isBold,
    color: c.styleColor
  }));
  const highNonSpace = highSnapshot.filter((c) => c.glyph !== " ").length;

  // Image brightness & contrast features must remain bit-for-bit invariant across Distribution Intensity changes
  for (let i = 0; i < renderer.portrait.cells.length; i += 1) {
    assert.equal(renderer.portrait.cells[i].baseLum, snapshotBaseLum[i]);
    assert.equal(renderer.portrait.cells[i].lum, snapshotLum[i]);
    if (lowSnapshot[i].glyph !== " " && highSnapshot[i].glyph !== " ") {
      assert.equal(highSnapshot[i].ink, lowSnapshot[i].ink);
      assert.equal(highSnapshot[i].scale, lowSnapshot[i].scale);
      assert.equal(highSnapshot[i].bold, lowSnapshot[i].bold);
      assert.equal(highSnapshot[i].color, lowSnapshot[i].color);
    }
  }
  assert.ok(
    lowNonSpace > midNonSpace && midNonSpace >= highNonSpace,
    `Expected Low (${lowNonSpace}) > Med (${midNonSpace}) >= High (${highNonSpace}) coverage`
  );
  renderer.updateCompositionSettings({ distributionIntensity: 70 });

  // Verify brightness & contrast controls measurably shift processed luminance without altering distributionIntensity
  const intensityBeforeImageEdit = renderer.settings.distributionIntensity;
  const avgLumBefore =
    renderer.portrait.cells.reduce((s, c) => s + c.baseLum, 0) /
    renderer.portrait.cells.length;
  renderer.updateImageSettings({ brightness: 35, contrast: 25 });
  const avgLumAfter =
    renderer.portrait.cells.reduce((s, c) => s + c.baseLum, 0) /
    renderer.portrait.cells.length;
  assert.ok(avgLumAfter > avgLumBefore);
  assert.equal(renderer.settings.distributionIntensity, intensityBeforeImageEdit);

  // Verify single-character ("/") and multi-word ("I LOVE YOU", "LOVE FOREVER") strategies cleanly
  renderer.updateText("/");
  const slashFaceCells = renderer.portrait.cells.filter((c) => c.fd <= 1.0);
  assert.ok(slashFaceCells.length > 20);
  assert.ok(
    slashFaceCells.every((c) => c.glyph === "/"),
    "Single-character face cells must stay 100% solid '/' without checkerboard spacing"
  );

  renderer.updateText("I LOVE YOU");
  const validTokens = new Set(["I", "LOVE", "YOU"]);
  for (let r = 8; r < renderer.portrait.layout.rows - 4; r += 1) {
    const lineWords = renderer.portrait.grid[r]
      .filter(Boolean)
      .map((c) => c.glyph)
      .join("")
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    for (let wi = 0; wi < Math.max(0, lineWords.length - 1); wi += 1) {
      // Every non-trailing interior word must remain unbroken (trailing word can clip cleanly at right edge)
      assert.ok(
        validTokens.has(lineWords[wi]),
        `Unexpected fragmented interior word "${lineWords[wi]}" on row ${r}: "${lineWords.join(" ")}"`
      );
    }
  }

  // Test Repeating vs Intelligent distribution + Emoji Mosaic Shape across all 5 test inputs
  assert.equal(renderer.isCalibrated(), false);
  assert.equal(renderer.portrait.eyes.length, 0); // No guessed eye zones when uncalibrated

  renderer.updateText("I ❤️ YOU\nDIVYANSHU ✨");
  renderer.setDistributionMode(DISTRIBUTION_MODES.REPEATING);
  const repeatingGlyphs = renderer.portrait.cells.map((c) => c.glyph);
  assert.ok(repeatingGlyphs.includes("I"));
  assert.ok(repeatingGlyphs.includes("D"));

  renderer.setDistributionMode(DISTRIBUTION_MODES.INTELLIGENT);
  const intelGlyphs = renderer.portrait.cells.map((c) => c.glyph);
  assert.ok(intelGlyphs.some((g) => g !== " "));

  const compositionInputs = [
    "I LOVE YOU ❤️",
    "DIVYANSHU ⭐",
    "LOVE 💕 FOREVER",
    "YOU ARE MY 🌙",
    "🌸 BEAUTIFUL 🌸"
  ];

  for (const input of compositionInputs) {
    renderer.updateText(input);
    // Emoji Mosaic Shape is built from many smaller emoji tiles outside the face
    assert.ok(
      renderer.emojiMosaic.points.length >= 20,
      `Expected >=20 mosaic tiles for ${input}, got ${renderer.emojiMosaic.points.length}`
    );

    const { offsetX, offsetY, portraitW, portraitH } = renderer.portrait.layout;
    const f = renderer.portrait.activeFace;
    const faceCx = offsetX + f.x * portraitW;
    const faceCy = offsetY + f.y * portraitH;
    const faceRx = Math.max(portraitW * 0.2, f.w * portraitW);
    const faceRy = Math.max(portraitH * 0.2, f.h * portraitH);

    for (const pt of renderer.emojiMosaic.points) {
      const mx = renderer.emojiMosaic.centerX + pt.rx;
      const my = renderer.emojiMosaic.centerY + pt.ry;
      const dist = Math.hypot((mx - faceCx) / faceRx, (my - faceCy) / faceRy);
      assert.ok(dist >= 0.9, `Mosaic tile overlapped face for ${input}: dist=${dist}`);
    }

    // Verify anti-banding: adjacent non-empty rows do not repeat identically at matching columns
    const rowStarts = [];
    for (let r = 10; r < Math.min(22, renderer.portrait.layout.rows); r += 1) {
      const rowSlice = renderer.portrait.grid[r]
        .slice(2, 16)
        .filter(Boolean)
        .map((c) => c.glyph)
        .join("");
      if (rowSlice.trim().length >= 4) rowStarts.push(rowSlice);
    }
    const uniqueRowPrefixes = new Set(rowStarts);
    assert.ok(
      uniqueRowPrefixes.size >= Math.min(3, rowStarts.length),
      `Expected varied non-banded row starts for ${input}, got ${rowStarts.join(", ")}`
    );
  }

  // Test eye calibration workflow & resize coordinate persistence
  renderer.setCalibration({
    eyes: [
      { x: 0.42, y: 0.37, w: 0.07, h: 0.04 },
      { x: 0.58, y: 0.37, w: 0.07, h: 0.04 }
    ],
    face: { x: 0.5, y: 0.44, w: 0.18, h: 0.25 }
  });
  assert.equal(renderer.isCalibrated(), true);
  assert.equal(renderer.portrait.eyes.length, 2);
  renderer.resize(800, 700);
  assert.equal(renderer.portrait.eyes.length, 2);
  renderer.resetCalibration();
  assert.equal(renderer.isCalibrated(), false);
  assert.equal(renderer.portrait.eyes.length, 0);

  // Verify portrait quality presets adjust resolution appropriately
  renderer.updateCompositionSettings({ portraitQuality: "detailed" });
  const detailedCount = renderer.portrait.cells.length;
  renderer.updateCompositionSettings({ portraitQuality: "artistic" });
  const artisticCount = renderer.portrait.cells.length;
  assert.ok(detailedCount > artisticCount);
  renderer.updateCompositionSettings({ portraitQuality: "balanced" });

  // Verify Retro style forces monochrome mosaic tiles and disabling mosaic hides it
  renderer.updateText("I LOVE YOU ❤️");
  renderer.setStyle(STYLE_IDS.RETRO);
  assert.ok(renderer.emojiMosaic.tiles.length > 0);
  renderer.updateCompositionSettings({ mosaicEnabled: false });
  renderer.animation.skipReveal();
  renderer.renderFrame(1100);
  assert.equal(renderer.emojiMosaic.lastActiveCount, 0);
  renderer.updateCompositionSettings({ mosaicEnabled: true });

  // Verify live style switching updates cell colors WITHOUT altering cell count or image pipeline,
  // verify Clean Monochrome atlas tiles preserve grayscale shading (never pure #ffffff everywhere),
  // and verify Original Colors produces identical live & export outputs before & after style switches
  const initialCellRef = renderer.portrait.cells[0];
  renderer.staticHeadLayer.ctx.textCalls.length = 0;
  renderer.torsoLayer.ctx.textCalls.length = 0;
  renderer.setStyle(STYLE_IDS.NORMAL);
  renderer.animation.skipReveal();
  renderer.renderFrame(980);
  const originalColorsBaseline = renderer.portrait.cells.map((c) => ({
    glyph: c.glyph,
    ink: c.ink,
    lum: c.lum,
    color: c.styleColor,
    alpha: c.styleAlpha,
    tintHex: c.styleTintHex,
    atlasColor: c.atlasColor
  }));
  const normalBakedHeadBefore = renderer.staticHeadLayer.ctx.textCalls.slice();
  const normalBakedTorsoBefore = renderer.torsoLayer.ctx.textCalls.slice();
  const normalExportBefore = renderer.renderExportCanvas(1200).getContext().textCalls;

  renderer.setStyle(STYLE_IDS.MONOCHROME);
  const monoAtlasColors = new Set(renderer.visibleCells.map((c) => c.atlasColor));
  assert.ok(
    monoAtlasColors.size >= 3,
    `Expected Clean Monochrome atlas to quantize multiple grayscale levels, got ${[...monoAtlasColors]}`
  );
  assert.ok(
    !([...monoAtlasColors].length === 1 && monoAtlasColors.has("#ffffff")),
    "Clean Monochrome must not force every cell atlas tile to pure #ffffff"
  );
  const monoExportAfter = renderer.renderExportCanvas(1200).getContext().textCalls;
  assert.ok(monoExportAfter.length > 50);

  renderer.setStyle(STYLE_IDS.RETRO);
  assert.equal(renderer.portrait.cells[0], initialCellRef);
  assert.equal(renderer.activeStyle.background, "#000000");
  assert.equal(renderer.activeStyle.crt, true);
  const retroAtlasColors = new Set(renderer.visibleCells.map((c) => c.atlasColor));
  assert.ok(
    retroAtlasColors.size >= 3,
    `Expected Retro CRT atlas to quantize multiple grayscale levels, got ${[...retroAtlasColors]}`
  );
  for (const c of renderer.visibleCells) {
    const m = c.styleColor.match(/^rgb\((\d+),(\d+),(\d+)\)$/);
    assert.ok(m && m[1] === m[2] && m[2] === m[3], `Expected strict R=G=B in Retro CRT, got ${c.styleColor}`);
  }
  const retroExportAfter = renderer.renderExportCanvas(1200).getContext().textCalls;
  assert.ok(retroExportAfter.length > 50);

  renderer.setStyle(STYLE_IDS.CYBERPUNK);
  assert.equal(renderer.activeStyle.usesPortraitFidelity, true);
  assert.equal(renderer.activeStyle.crt, false);
  const cyberAtlasColors = new Set(renderer.visibleCells.map((c) => c.atlasColor));
  assert.ok(
    cyberAtlasColors.size >= 3,
    `Expected Cyberpunk atlas to quantize multiple neon tones, got ${[...cyberAtlasColors]}`
  );
  assert.ok(
    renderer.visibleCells.some((c) => {
      const m = c.styleColor.match(/^rgb\((\d+),(\d+),(\d+)\)$/);
      return m && Math.max(Number(m[1]), Number(m[2]), Number(m[3])) - Math.min(Number(m[1]), Number(m[2]), Number(m[3])) >= 40;
    }),
    "Expected Cyberpunk to keep vivid chromatic saturation rather than monochrome"
  );
  const cyberExportAfter = renderer.renderExportCanvas(1200).getContext().textCalls;
  assert.ok(cyberExportAfter.length > 50);

  renderer.setStyle(STYLE_IDS.SEPIA);
  assert.equal(renderer.activeStyle.usesPortraitFidelity, true);
  assert.equal(renderer.activeStyle.crt, false);
  const sepiaAtlasColors = new Set(renderer.visibleCells.map((c) => c.atlasColor));
  assert.ok(
    sepiaAtlasColors.size >= 3,
    `Expected Vintage Sepia atlas to quantize multiple warm tones, got ${[...sepiaAtlasColors]}`
  );
  for (const c of renderer.visibleCells) {
    const m = c.styleColor.match(/^rgb\((\d+),(\d+),(\d+)\)$/);
    assert.ok(m, `Expected rgb() in Vintage Sepia, got ${c.styleColor}`);
    const [r, g, b] = [Number(m[1]), Number(m[2]), Number(m[3])];
    assert.ok(r >= g && g >= b && r - b <= 70, `Expected restrained archival sepia R>=G>=B (R-B<=70), got ${c.styleColor}`);
  }
  const sepiaExportAfter = renderer.renderExportCanvas(1200).getContext().textCalls;
  assert.ok(sepiaExportAfter.length > 50);

  for (const styleId of Object.values(STYLE_IDS)) {
    renderer.setStyle(styleId);
    renderer.animation.skipReveal();
    renderer.renderFrame(1000);
    renderer.renderFrame(1033);
  }

  renderer.staticHeadLayer.ctx.textCalls.length = 0;
  renderer.torsoLayer.ctx.textCalls.length = 0;
  renderer.setStyle(STYLE_IDS.NORMAL);
  for (let i = 0; i < renderer.portrait.cells.length; i += 1) {
    const c = renderer.portrait.cells[i];
    const base = originalColorsBaseline[i];
    assert.equal(c.glyph, base.glyph);
    assert.equal(c.ink, base.ink);
    assert.equal(c.lum, base.lum);
    assert.equal(c.styleColor, base.color);
    assert.equal(c.styleAlpha, base.alpha);
    assert.equal(c.styleTintHex, base.tintHex);
    assert.equal(c.atlasColor, base.atlasColor);
  }
  assert.deepEqual(renderer.staticHeadLayer.ctx.textCalls, normalBakedHeadBefore);
  assert.deepEqual(renderer.torsoLayer.ctx.textCalls, normalBakedTorsoBefore);
  const normalExportAfter = renderer.renderExportCanvas(1200).getContext().textCalls;
  assert.deepEqual(normalExportAfter, normalExportBefore);

  // Test play/pause clock freeze & idle frame skipping
  renderer.updateAnimationSettings({ playing: false });
  renderer.animation.mouse.presence = 0;
  renderer.animation.mouse.active = false;
  renderer.renderFrame(1400); // draws dirty paused frame once
  const pausedT = renderer.animation.elapsed;
  const statsDrawsBeforeIdle = renderer.quality.stats.drawCalls;
  renderer.renderFrame(1500);
  assert.equal(renderer.animation.elapsed, pausedT);
  assert.equal(renderer.quality.stats.drawCalls, statsDrawsBeforeIdle);

  // Test visibility pause halts rAF scheduling cleanly
  renderer.setVisibilityHidden(true);
  assert.equal(renderer.hidden, true);
  assert.equal(renderer.rafId, null);
  renderer.setVisibilityHidden(false);
  assert.equal(renderer.hidden, false);

  // Verify GlyphAtlas deduplication across cells sharing same grapheme/style
  const tileCounts = new Set(
    renderer.visibleCells.map((c) => c.atlasTile).filter(Boolean)
  );
  assert.ok(tileCounts.size < renderer.visibleCells.length);

  // Test high-res offscreen export
  const exportCanvas = renderer.renderExportCanvas(1800);
  assert.ok(exportCanvas);
  assert.ok(exportCanvas.width >= 1024);
  assert.ok(exportCanvas.getContext().textCalls.length > 50);

  // Test transparent PNG portrait handling
  renderer.setImage(createSyntheticPortraitSource(100, 125, true), true);
  assert.ok(renderer.portrait.cells.length > 80);
  assert.ok(renderer.portrait.cells.length < 100 * 125); // transparent edges excluded

  renderer.dispose();
});

test("QualityManager adapts tiers under slow frames without losing portrait density", () => {
  const qm = new QualityManager();
  qm.tier = QUALITY_TIERS.HIGH;
  qm.frameCounter = 40;
  qm.lastAdaptAt = 0;
  qm.emaFrameMs = 30;
  qm.emaRenderMs = 20;

  const downgraded = qm.recordFrame(3000, 22, 4000, 120, 32, "cached-layers");
  assert.equal(downgraded, true);
  assert.equal(qm.tier, QUALITY_TIERS.BALANCED);

  qm.lastRafTs = 5990;
  qm.emaFrameMs = 8;
  qm.emaRenderMs = 3;
  const recovered = qm.recordFrame(6000, 2.5, 4000, 65, 32, "cached-layers");
  assert.equal(recovered, true);
  assert.equal(qm.tier, QUALITY_TIERS.HIGH);
});
