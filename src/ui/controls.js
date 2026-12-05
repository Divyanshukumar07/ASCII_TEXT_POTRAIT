/**
 * Studio customization controls controller.
 * Synchronizes text editor, distribution mode, Emoji Mosaic Shape,
 * portrait quality presets, visual styles, image adjustments, eye calibration,
 * animation effects, and reset actions cleanly with PortraitRenderer.
 */

import {
  createDefaultSettings,
  DEFAULT_PORTRAIT_TEXT,
  DISTRIBUTION_MODES,
  MOSAIC_EMOJI_CHOICES,
  MOSAIC_POSITIONS,
  PORTRAIT_QUALITIES,
  TEXT_PRESETS
} from "../config/defaults.js";
import { describeDecorationIntent } from "../effects/decorations.js";
import { getAllStyles } from "../styles/registry.js";
import { parsePortraitText } from "../utils/unicode.js";

const MODE_DESCRIPTIONS = {
  [DISTRIBUTION_MODES.REPEATING]:
    "Flows your exact phrase continuously across the portrait silhouette.",
  [DISTRIBUTION_MODES.INTELLIGENT]:
    "Sculpts facial details using local luminance, edge contrast, and ordered dithering."
};

const QUALITY_DESCRIPTIONS = {
  [PORTRAIT_QUALITIES.BALANCED]:
    "Recognizable facial structure with clear, readable custom typography.",
  [PORTRAIT_QUALITIES.DETAILED]:
    "Higher character resolution preserving fine eyes, hair, and facial detail.",
  [PORTRAIT_QUALITIES.ARTISTIC]:
    "Prominent typographic phrasing with bold chiaroscuro shadow spacing."
};

function formatDistributionIntensityState(value) {
  const pct = Math.round(value);
  if (pct <= 34) {
    return "More uniform text coverage.";
  }
  if (pct <= 69) {
    return "Balanced text distribution.";
  }
  return "More varied text placement and spacing.";
}

const SHAPE_LABELS = {
  auto: "Auto",
  heart: "Heart",
  star: "Star",
  butterfly: "Butterfly",
  flower: "Flower",
  circle: "Circle",
  custom: "Emoji"
};

export function initControls({
  elements,
  renderer,
  onBeginCalibration,
  onReset,
  onClearPhoto,
  onSyncState
}) {
  const {
    textInput,
    textMeta,
    textPresets,
    distModeGroup,
    distModeHelp,
    distIntensityRange,
    distIntensityVal,
    distIntensityState,
    // Emoji Mosaic Shape
    mosaicShapeBadge,
    mosaicPreviewCanvas,
    mosaicEnabledToggle,
    mosaicEmojiInput,
    mosaicSubcontrols,
    mosaicEmojiChips,
    mosaicShapeGroup,
    mosaicPosGroup,
    mosaicCustomXY,
    mosaicCustomXRange,
    mosaicCustomXVal,
    mosaicCustomYRange,
    mosaicCustomYVal,
    mosaicSizeRange,
    mosaicSizeVal,
    mosaicDensityRange,
    mosaicDensityVal,
    mosaicAnimToggle,
    // Portrait Quality
    qualityPresetBadge,
    qualityPresetGroup,
    qualityPresetHelp,
    // Styles
    styleSelector,
    activeStyleBadge,
    // Typography & Image
    charSizeRange,
    charSizeVal,
    densityRange,
    densityVal,
    spacingRange,
    spacingVal,
    brightnessRange,
    brightnessVal,
    contrastRange,
    contrastVal,
    cutoutToggle,
    // Animation & Effects
    playPauseBtn,
    speedRange,
    speedVal,
    glowRange,
    glowVal,
    breathingToggle,
    eyeCalibStatus,
    panelCalibBtn,
    panelResetCalibBtn,
    eyeBlinkRow,
    eyeBlinkHint,
    eyeBlinkToggle,
    eyeTrackRow,
    eyeTrackHint,
    eyeTrackToggle,
    cursorToggle,
    particlesToggle,
    decorationIntentBadge,
    decorationsToggle,
    decoSubcontrols,
    decoDensityRange,
    decoDensityVal,
    decoSizeRange,
    decoSizeVal,
    decoAnimToggle,
    grainToggle,
    crtScanlineToggle,
    crtScanlineRow,
    crtScanlineHint,
    headerReplayBtn,
    headerResetBtn,
    panelResetBtn,
    clearPhotoBtn
  } = elements;

  let textDebounceTimer = null;
  let sliderDebounceTimer = null;

  // Build quick text preset chips
  textPresets.innerHTML = "";
  for (const preset of TEXT_PRESETS) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "chip-btn";
    btn.textContent = preset.label;
    btn.addEventListener("click", () => {
      textInput.value = preset.text;
      renderer.updateText(preset.text);
      syncUIFromSettings();
    });
    textPresets.appendChild(btn);
  }

  // Build quick Emoji Mosaic emoji chips
  const emojiChipButtons = new Map();
  if (mosaicEmojiChips) {
    mosaicEmojiChips.innerHTML = "";
    for (const em of MOSAIC_EMOJI_CHOICES) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "emoji-chip-btn";
      btn.textContent = em;
      btn.title = `Use ${em} for mosaic shape`;
      btn.addEventListener("click", () => {
        renderer.updateCompositionSettings({ mosaicEmoji: em });
        syncUIFromSettings();
      });
      mosaicEmojiChips.appendChild(btn);
      emojiChipButtons.set(em, btn);
    }
  }

  // Build 5 visual style selector cards
  const styles = getAllStyles();
  styleSelector.innerHTML = "";
  const styleButtons = new Map();

  for (const st of styles) {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "style-card";
    card.setAttribute("role", "radio");
    card.dataset.styleId = st.id;

    const meta = document.createElement("span");
    meta.className = "style-card-meta";

    const nameEl = document.createElement("span");
    nameEl.className = "style-card-name";
    nameEl.textContent = st.name;

    const descEl = document.createElement("span");
    descEl.className = "style-card-desc";
    descEl.textContent = st.description;

    meta.appendChild(nameEl);
    meta.appendChild(descEl);

    const swatches = document.createElement("span");
    swatches.className = "style-swatches";
    for (const hex of st.swatches) {
      const dot = document.createElement("span");
      dot.className = "swatch-dot";
      dot.style.background = hex;
      swatches.appendChild(dot);
    }

    card.appendChild(meta);
    card.appendChild(swatches);
    card.addEventListener("click", () => {
      renderer.setStyle(st.id);
      syncUIFromSettings();
    });

    styleSelector.appendChild(card);
    styleButtons.set(st.id, card);
  }

  function updateTextMeta(rawText) {
    const parsed = parsePortraitText(rawText, DEFAULT_PORTRAIT_TEXT);
    const glyphLabel = parsed.graphemeCount === 1 ? "glyph" : "glyphs";
    const lineLabel = parsed.lineCount === 1 ? "line" : "lines";
    textMeta.textContent = `${parsed.graphemeCount} ${glyphLabel} · ${parsed.lineCount} ${lineLabel}`;
    if (decorationIntentBadge) {
      decorationIntentBadge.textContent = parsed.decorations.hasDecorations
        ? describeDecorationIntent(parsed.decorations)
        : "Secondary accents";
    }
    if (decoSubcontrols) {
      decoSubcontrols.hidden = !renderer.settings.decorationsEnabled;
      const dim =
        !renderer.settings.decorationsEnabled || !parsed.decorations.hasDecorations;
      decoSubcontrols.classList.toggle("is-dimmed", dim);
    }
  }

  function syncMosaicUI() {
    const s = renderer.settings;
    if (mosaicEnabledToggle) mosaicEnabledToggle.checked = Boolean(s.mosaicEnabled);
    if (mosaicSubcontrols) {
      mosaicSubcontrols.classList.toggle("is-dimmed", !s.mosaicEnabled);
    }
    if (mosaicEmojiInput && document.activeElement !== mosaicEmojiInput) {
      mosaicEmojiInput.value = s.mosaicEmoji || "";
    }

    const activeEmoji = s.mosaicEmoji || renderer.emojiMosaic.activeEmoji || "❤️";
    for (const [em, btn] of emojiChipButtons.entries()) {
      btn.classList.toggle("is-active", em === activeEmoji);
    }

    if (mosaicShapeGroup) {
      for (const btn of mosaicShapeGroup.querySelectorAll("[data-shape]")) {
        btn.setAttribute("aria-checked", String(btn.dataset.shape === s.mosaicShape));
      }
    }
    if (mosaicShapeBadge) {
      const resolved =
        s.mosaicShape === "auto"
          ? renderer.emojiMosaic.resolvedShape || "heart"
          : s.mosaicShape;
      mosaicShapeBadge.textContent = SHAPE_LABELS[resolved] || "Heart";
    }

    if (mosaicPosGroup) {
      for (const btn of mosaicPosGroup.querySelectorAll("[data-pos]")) {
        btn.setAttribute("aria-checked", String(btn.dataset.pos === s.mosaicPosition));
      }
    }
    if (mosaicCustomXY) {
      mosaicCustomXY.hidden = s.mosaicPosition !== MOSAIC_POSITIONS.CUSTOM;
      mosaicCustomXRange.value = String(Math.round(s.mosaicCustomX * 100));
      mosaicCustomXVal.textContent = `${Math.round(s.mosaicCustomX * 100)}%`;
      mosaicCustomYRange.value = String(Math.round(s.mosaicCustomY * 100));
      mosaicCustomYVal.textContent = `${Math.round(s.mosaicCustomY * 100)}%`;
    }

    if (mosaicSizeRange) {
      mosaicSizeRange.value = String(s.mosaicSize);
      mosaicSizeVal.textContent = `${Number(s.mosaicSize).toFixed(2)}×`;
    }
    if (mosaicDensityRange) {
      mosaicDensityRange.value = String(s.mosaicDensity);
      mosaicDensityVal.textContent = `${Math.round(s.mosaicDensity)}%`;
    }
    if (mosaicAnimToggle) {
      mosaicAnimToggle.checked = Boolean(s.mosaicAnimation);
    }

    if (mosaicPreviewCanvas) {
      renderer.emojiMosaic.renderMiniPreview(
        mosaicPreviewCanvas,
        s,
        renderer.activeStyle,
        renderer.textRenderer.atlas
      );
    }
  }

  function syncEyeCalibrationUI() {
    const hasImg = renderer.hasImage();
    const calibrated = renderer.isCalibrated();
    const s = renderer.settings;

    if (eyeCalibStatus) {
      eyeCalibStatus.textContent = calibrated ? "Calibrated" : "Not Calibrated";
    }
    if (panelCalibBtn) {
      panelCalibBtn.disabled = !hasImg;
      panelCalibBtn.textContent = calibrated ? "Re-align" : "Align Eyes";
    }
    if (panelResetCalibBtn) {
      panelResetCalibBtn.hidden = !calibrated;
    }

    if (eyeBlinkToggle && eyeBlinkRow && eyeBlinkHint) {
      eyeBlinkToggle.disabled = !calibrated;
      eyeBlinkToggle.checked = Boolean(calibrated && s.effects.eyeBlink);
      eyeBlinkRow.classList.toggle("is-dimmed", !calibrated);
      eyeBlinkHint.textContent = calibrated
        ? "Natural periodic eye blink"
        : "Calibrate eyes first to enable";
    }

    if (eyeTrackToggle && eyeTrackRow && eyeTrackHint) {
      eyeTrackToggle.disabled = !calibrated;
      eyeTrackToggle.checked = Boolean(calibrated && s.effects.eyeTracking);
      eyeTrackRow.classList.toggle("is-dimmed", !calibrated);
      eyeTrackHint.textContent = calibrated
        ? "Pupils follow pointer"
        : "Requires eye calibration";
    }
  }

  function syncUIFromSettings() {
    const s = renderer.settings;

    if (textInput.value !== s.text) {
      textInput.value = s.text;
    }
    updateTextMeta(s.text);

    // Distribution mode buttons
    for (const btn of distModeGroup.querySelectorAll("[data-mode]")) {
      btn.setAttribute("aria-checked", String(btn.dataset.mode === s.distributionMode));
    }
    distModeHelp.textContent =
      MODE_DESCRIPTIONS[s.distributionMode] || MODE_DESCRIPTIONS.intelligent;

    if (distIntensityRange) {
      distIntensityRange.value = String(s.distributionIntensity);
      distIntensityVal.textContent = `${Math.round(s.distributionIntensity)}%`;
      if (distIntensityState) {
        distIntensityState.textContent = formatDistributionIntensityState(
          s.distributionIntensity
        );
      }
    }

    // Portrait Quality presets
    if (qualityPresetGroup) {
      for (const btn of qualityPresetGroup.querySelectorAll("[data-quality]")) {
        btn.setAttribute("aria-checked", String(btn.dataset.quality === s.portraitQuality));
      }
      qualityPresetBadge.textContent =
        s.portraitQuality.charAt(0).toUpperCase() + s.portraitQuality.slice(1);
      qualityPresetHelp.textContent =
        QUALITY_DESCRIPTIONS[s.portraitQuality] || QUALITY_DESCRIPTIONS.balanced;
    }

    // Emoji Mosaic Shape
    syncMosaicUI();

    // Style cards
    let activeStyleName = "Original";
    for (const st of styles) {
      const card = styleButtons.get(st.id);
      const active = st.id === s.style;
      card.setAttribute("aria-checked", String(active));
      if (active) activeStyleName = st.name;
    }
    activeStyleBadge.textContent = activeStyleName;

    // Typography & Image sliders
    charSizeRange.value = String(s.charSize);
    charSizeVal.textContent = `${Number(s.charSize).toFixed(1).replace(/\.0$/, "")} px`;

    densityRange.value = String(s.density);
    densityVal.textContent = `${Math.round(s.density)}%`;

    spacingRange.value = String(s.charSpacing);
    spacingVal.textContent = `${Number(s.charSpacing).toFixed(2)}×`;

    brightnessRange.value = String(s.brightness);
    brightnessVal.textContent =
      s.brightness > 0 ? `+${s.brightness}` : `${s.brightness}`;

    contrastRange.value = String(s.contrast);
    contrastVal.textContent =
      s.contrast > 0 ? `+${s.contrast}` : `${s.contrast}`;

    cutoutToggle.checked = Boolean(s.cutoutBackdrop);

    // Animation & effects
    playPauseBtn.textContent = s.playing ? "Pause" : "Play";
    speedRange.value = String(s.animationSpeed);
    speedVal.textContent = `${Number(s.animationSpeed).toFixed(2)}×`;

    const glowPct = Math.round(s.glowIntensity * 100);
    glowRange.value = String(glowPct);
    glowVal.textContent = `${glowPct}%`;

    breathingToggle.checked = s.effects.breathingAndHair;
    syncEyeCalibrationUI();
    cursorToggle.checked = s.effects.cursorEffects;
    particlesToggle.checked = s.effects.particles;
    grainToggle.checked = s.effects.grain;
    crtScanlineToggle.checked = s.effects.crtScanlines;

    if (decorationsToggle) {
      decorationsToggle.checked = Boolean(s.decorationsEnabled);
      decoDensityRange.value = String(s.decorationDensity);
      decoDensityVal.textContent = `${Math.round(s.decorationDensity)}%`;
      decoSizeRange.value = String(s.decorationSize);
      decoSizeVal.textContent = `${Number(s.decorationSize).toFixed(2)}×`;
      decoAnimToggle.checked = Boolean(s.decorationAnimation);
      updateTextMeta(s.text);
    }

    const isRetro = s.style === "retro";
    crtScanlineRow.classList.toggle("is-dimmed", !isRetro);
    crtScanlineToggle.disabled = !isRetro;
    crtScanlineHint.textContent = isRetro
      ? "Vintage monochrome horizontal scanlines"
      : "Only active in 80s Retro CRT style";

    onSyncState?.();
  }

  function scheduleImageRebuild(partial) {
    Object.assign(renderer.settings, partial);
    syncUIFromSettings();
    clearTimeout(sliderDebounceTimer);
    sliderDebounceTimer = setTimeout(() => {
      renderer.updateImageSettings(partial);
    }, 35);
  }

  function onTextInput() {
    const val = textInput.value;
    updateTextMeta(val);
    clearTimeout(textDebounceTimer);
    textDebounceTimer = setTimeout(() => {
      renderer.updateText(val);
      syncMosaicUI();
    }, 90);
  }

  function onModeClick(e) {
    const btn = e.target.closest("[data-mode]");
    if (!btn) return;
    renderer.setDistributionMode(btn.dataset.mode);
    syncUIFromSettings();
  }

  function onQualityPresetClick(e) {
    const btn = e.target.closest("[data-quality]");
    if (!btn) return;
    renderer.updateCompositionSettings({ portraitQuality: btn.dataset.quality });
    syncUIFromSettings();
  }

  function onMosaicShapeClick(e) {
    const btn = e.target.closest("[data-shape]");
    if (!btn) return;
    renderer.updateCompositionSettings({ mosaicShape: btn.dataset.shape });
    syncUIFromSettings();
  }

  function onMosaicPosClick(e) {
    const btn = e.target.closest("[data-pos]");
    if (!btn) return;
    renderer.updateCompositionSettings({ mosaicPosition: btn.dataset.pos });
    syncUIFromSettings();
  }

  function onMosaicEmojiChange() {
    const val = mosaicEmojiInput.value.trim();
    renderer.updateCompositionSettings({ mosaicEmoji: val });
    syncMosaicUI();
  }

  function togglePlayPause() {
    renderer.updateAnimationSettings({ playing: !renderer.settings.playing });
    syncUIFromSettings();
  }

  function handleReset() {
    const defaults = createDefaultSettings();
    Object.assign(renderer.settings, defaults);
    renderer.setStyle(defaults.style);
    renderer.updateText(defaults.text);
    renderer.rebuildPortraitPipeline();
    syncUIFromSettings();
    onReset?.();
  }

  const onCharSize = () =>
    scheduleImageRebuild({ charSize: parseFloat(charSizeRange.value) });
  const onDensity = () =>
    scheduleImageRebuild({ density: parseInt(densityRange.value, 10) });
  const onSpacing = () =>
    scheduleImageRebuild({ charSpacing: parseFloat(spacingRange.value) });
  const onBrightness = () =>
    scheduleImageRebuild({ brightness: parseInt(brightnessRange.value, 10) });
  const onContrast = () =>
    scheduleImageRebuild({ contrast: parseInt(contrastRange.value, 10) });
  const onCutout = () => {
    renderer.updateImageSettings({ cutoutBackdrop: cutoutToggle.checked });
  };

  const onDistIntensity = () => {
    const val = parseInt(distIntensityRange.value, 10);
    distIntensityVal.textContent = `${val}%`;
    if (distIntensityState) {
      distIntensityState.textContent = formatDistributionIntensityState(val);
    }
    clearTimeout(sliderDebounceTimer);
    sliderDebounceTimer = setTimeout(() => {
      renderer.updateCompositionSettings({ distributionIntensity: val });
    }, 30);
  };

  const onMosaicToggle = () => {
    renderer.updateCompositionSettings({
      mosaicEnabled: mosaicEnabledToggle.checked
    });
    syncUIFromSettings();
  };

  const onMosaicSize = () => {
    const val = parseFloat(mosaicSizeRange.value);
    mosaicSizeVal.textContent = `${val.toFixed(2)}×`;
    renderer.updateCompositionSettings({ mosaicSize: val });
  };

  const onMosaicDensity = () => {
    const val = parseInt(mosaicDensityRange.value, 10);
    mosaicDensityVal.textContent = `${val}%`;
    renderer.updateCompositionSettings({ mosaicDensity: val });
    syncMosaicUI();
  };

  const onMosaicCustomXY = () => {
    const x = parseInt(mosaicCustomXRange.value, 10) / 100;
    const y = parseInt(mosaicCustomYRange.value, 10) / 100;
    mosaicCustomXVal.textContent = `${Math.round(x * 100)}%`;
    mosaicCustomYVal.textContent = `${Math.round(y * 100)}%`;
    renderer.updateCompositionSettings({ mosaicCustomX: x, mosaicCustomY: y });
  };

  const onMosaicAnim = () => {
    renderer.updateCompositionSettings({
      mosaicAnimation: mosaicAnimToggle.checked
    });
  };

  const onDecorationsToggle = () => {
    renderer.updateCompositionSettings({
      decorationsEnabled: decorationsToggle.checked
    });
    syncUIFromSettings();
  };

  const onDecoDensity = () => {
    const val = parseInt(decoDensityRange.value, 10);
    decoDensityVal.textContent = `${val}%`;
    renderer.updateCompositionSettings({ decorationDensity: val });
  };

  const onDecoSize = () => {
    const val = parseFloat(decoSizeRange.value);
    decoSizeVal.textContent = `${val.toFixed(2)}×`;
    renderer.updateCompositionSettings({ decorationSize: val });
  };

  const onDecoAnim = () => {
    renderer.updateCompositionSettings({
      decorationAnimation: decoAnimToggle.checked
    });
  };

  const onSpeed = () => {
    renderer.updateAnimationSettings({
      animationSpeed: parseFloat(speedRange.value)
    });
    syncUIFromSettings();
  };

  const onGlow = () => {
    renderer.updateAnimationSettings({
      glowIntensity: parseInt(glowRange.value, 10) / 100
    });
    syncUIFromSettings();
  };

  const onEffectsChange = () => {
    const calibrated = renderer.isCalibrated();
    renderer.updateAnimationSettings({
      effects: {
        breathingAndHair: breathingToggle.checked,
        eyeBlink: calibrated ? eyeBlinkToggle.checked : false,
        eyeTracking: calibrated ? eyeTrackToggle.checked : false,
        cursorEffects: cursorToggle.checked,
        particles: particlesToggle.checked,
        grain: grainToggle.checked,
        crtScanlines: crtScanlineToggle.checked
      }
    });
    syncEyeCalibrationUI();
  };

  const onPanelCalib = () => onBeginCalibration?.();
  const onPanelResetCalib = () => {
    renderer.resetCalibration();
    syncEyeCalibrationUI();
  };
  const onReplay = () => renderer.replayReveal();

  textInput.addEventListener("input", onTextInput);
  distModeGroup.addEventListener("click", onModeClick);
  distIntensityRange.addEventListener("input", onDistIntensity);
  qualityPresetGroup.addEventListener("click", onQualityPresetClick);
  mosaicEnabledToggle.addEventListener("change", onMosaicToggle);
  mosaicEmojiInput.addEventListener("input", onMosaicEmojiChange);
  mosaicShapeGroup.addEventListener("click", onMosaicShapeClick);
  mosaicPosGroup.addEventListener("click", onMosaicPosClick);
  mosaicCustomXRange.addEventListener("input", onMosaicCustomXY);
  mosaicCustomYRange.addEventListener("input", onMosaicCustomXY);
  mosaicSizeRange.addEventListener("input", onMosaicSize);
  mosaicDensityRange.addEventListener("input", onMosaicDensity);
  mosaicAnimToggle.addEventListener("change", onMosaicAnim);
  decorationsToggle.addEventListener("change", onDecorationsToggle);
  decoDensityRange.addEventListener("input", onDecoDensity);
  decoSizeRange.addEventListener("input", onDecoSize);
  decoAnimToggle.addEventListener("change", onDecoAnim);
  charSizeRange.addEventListener("input", onCharSize);
  densityRange.addEventListener("input", onDensity);
  spacingRange.addEventListener("input", onSpacing);
  brightnessRange.addEventListener("input", onBrightness);
  contrastRange.addEventListener("input", onContrast);
  cutoutToggle.addEventListener("change", onCutout);
  playPauseBtn.addEventListener("click", togglePlayPause);
  speedRange.addEventListener("input", onSpeed);
  glowRange.addEventListener("input", onGlow);
  breathingToggle.addEventListener("change", onEffectsChange);
  eyeBlinkToggle.addEventListener("change", onEffectsChange);
  eyeTrackToggle.addEventListener("change", onEffectsChange);
  panelCalibBtn.addEventListener("click", onPanelCalib);
  panelResetCalibBtn.addEventListener("click", onPanelResetCalib);
  cursorToggle.addEventListener("change", onEffectsChange);
  particlesToggle.addEventListener("change", onEffectsChange);
  grainToggle.addEventListener("change", onEffectsChange);
  crtScanlineToggle.addEventListener("change", onEffectsChange);
  headerReplayBtn.addEventListener("click", onReplay);
  headerResetBtn.addEventListener("click", handleReset);
  panelResetBtn.addEventListener("click", handleReset);
  clearPhotoBtn.addEventListener("click", onClearPhoto);

  syncUIFromSettings();

  return {
    syncUIFromSettings,
    togglePlayPause,
    dispose() {
      clearTimeout(textDebounceTimer);
      clearTimeout(sliderDebounceTimer);
      textInput.removeEventListener("input", onTextInput);
      distModeGroup.removeEventListener("click", onModeClick);
      distIntensityRange.removeEventListener("input", onDistIntensity);
      qualityPresetGroup.removeEventListener("click", onQualityPresetClick);
      mosaicEnabledToggle.removeEventListener("change", onMosaicToggle);
      mosaicEmojiInput.removeEventListener("input", onMosaicEmojiChange);
      mosaicShapeGroup.removeEventListener("click", onMosaicShapeClick);
      mosaicPosGroup.removeEventListener("click", onMosaicPosClick);
      mosaicCustomXRange.removeEventListener("input", onMosaicCustomXY);
      mosaicCustomYRange.removeEventListener("input", onMosaicCustomXY);
      mosaicSizeRange.removeEventListener("input", onMosaicSize);
      mosaicDensityRange.removeEventListener("input", onMosaicDensity);
      mosaicAnimToggle.removeEventListener("change", onMosaicAnim);
      decorationsToggle.removeEventListener("change", onDecorationsToggle);
      decoDensityRange.removeEventListener("input", onDecoDensity);
      decoSizeRange.removeEventListener("input", onDecoSize);
      decoAnimToggle.removeEventListener("change", onDecoAnim);
      charSizeRange.removeEventListener("input", onCharSize);
      densityRange.removeEventListener("input", onDensity);
      spacingRange.removeEventListener("input", onSpacing);
      brightnessRange.removeEventListener("input", onBrightness);
      contrastRange.removeEventListener("input", onContrast);
      cutoutToggle.removeEventListener("change", onCutout);
      playPauseBtn.removeEventListener("click", togglePlayPause);
      speedRange.removeEventListener("input", onSpeed);
      glowRange.removeEventListener("input", onGlow);
      breathingToggle.removeEventListener("change", onEffectsChange);
      eyeBlinkToggle.removeEventListener("change", onEffectsChange);
      eyeTrackToggle.removeEventListener("change", onEffectsChange);
      panelCalibBtn.removeEventListener("click", onPanelCalib);
      panelResetCalibBtn.removeEventListener("click", onPanelResetCalib);
      cursorToggle.removeEventListener("change", onEffectsChange);
      particlesToggle.removeEventListener("change", onEffectsChange);
      grainToggle.removeEventListener("change", onEffectsChange);
      crtScanlineToggle.removeEventListener("change", onEffectsChange);
      headerReplayBtn.removeEventListener("click", onReplay);
      headerResetBtn.removeEventListener("click", handleReset);
      panelResetBtn.removeEventListener("click", handleReset);
      clearPhotoBtn.removeEventListener("click", onClearPhoto);
    }
  };
}
