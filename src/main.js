/**
 * Application bootstrap for Typographic Portrait Studio.
 */

import { createDefaultSettings } from "./config/defaults.js";
import { PortraitRenderer } from "./engine/portraitRenderer.js";
import { initControls } from "./ui/controls.js";
import { initExport } from "./ui/export.js";
import { initPerfMonitor } from "./ui/perfMonitor.js";
import { initPreview } from "./ui/preview.js";
import { initUpload } from "./ui/upload.js";

function bootstrap() {
  const canvas = document.getElementById("portraitCanvas");
  const previewStage = document.getElementById("previewStage");
  const emptyState = document.getElementById("emptyState");
  const dragOverlay = document.getElementById("dragOverlay");
  const stageHud = document.getElementById("stageHud");
  const toastEl = document.getElementById("toast");

  const headerPhotoInput = document.getElementById("headerPhotoInput");
  const emptyPhotoInput = document.getElementById("emptyPhotoInput");
  const demoPortraitBtn = document.getElementById("demoPortraitBtn");
  const headerReplayBtn = document.getElementById("headerReplayBtn");
  const headerResetBtn = document.getElementById("headerResetBtn");
  const headerExportBtn = document.getElementById("headerExportBtn");
  const panelExportBtn = document.getElementById("panelExportBtn");
  const panelResetBtn = document.getElementById("panelResetBtn");
  const clearPhotoBtn = document.getElementById("clearPhotoBtn");
  const hudCalibBtn = document.getElementById("hudCalibBtn");
  const hudGuideBtn = document.getElementById("hudGuideBtn");
  const calibBanner = document.getElementById("calibBanner");
  const calibPrompt = document.getElementById("calibPrompt");
  const calibConfirmBtn = document.getElementById("calibConfirmBtn");
  const calibResetBtn = document.getElementById("calibResetBtn");
  const calibCancelBtn = document.getElementById("calibCancelBtn");

  const settings = createDefaultSettings();
  const renderer = new PortraitRenderer(canvas, settings);

  let toastTimer = null;
  function notify(message, isError = false) {
    clearTimeout(toastTimer);
    if (!message) {
      toastEl.hidden = true;
      return;
    }
    toastEl.textContent = message;
    toastEl.classList.toggle("is-error", isError);
    toastEl.hidden = false;
    toastTimer = setTimeout(() => {
      toastEl.hidden = true;
    }, isError ? 5500 : 3800);
  }

  function syncActivePortraitUI() {
    const active = renderer.hasImage();
    emptyState.hidden = active;
    stageHud.hidden = !active;
    headerReplayBtn.disabled = !active;
    headerExportBtn.disabled = !active;
    panelExportBtn.disabled = !active;
    clearPhotoBtn.disabled = !active;
  }

  let controlsCtrl = null;

  const previewCtrl = initPreview({
    stageEl: previewStage,
    canvas,
    renderer,
    hudCalibBtn,
    hudGuideBtn,
    calibBanner,
    calibPromptEl: calibPrompt,
    calibConfirmBtn,
    calibResetBtn,
    calibCancelBtn,
    onTogglePlay: () => controlsCtrl?.togglePlayPause(),
    onCalibrationChange: () => controlsCtrl?.syncUIFromSettings(),
    onNotify: notify
  });

  controlsCtrl = initControls({
    elements: {
      textInput: document.getElementById("textInput"),
      textMeta: document.getElementById("textMeta"),
      textPresets: document.getElementById("textPresets"),
      distModeGroup: document.getElementById("distModeGroup"),
      distModeHelp: document.getElementById("distModeHelp"),
      distIntensityRange: document.getElementById("distIntensityRange"),
      distIntensityVal: document.getElementById("distIntensityVal"),
      distIntensityState: document.getElementById("distIntensityState"),
      // Emoji Mosaic Shape
      mosaicShapeBadge: document.getElementById("mosaicShapeBadge"),
      mosaicPreviewCanvas: document.getElementById("mosaicPreviewCanvas"),
      mosaicEnabledToggle: document.getElementById("mosaicEnabledToggle"),
      mosaicEmojiInput: document.getElementById("mosaicEmojiInput"),
      mosaicSubcontrols: document.getElementById("mosaicSubcontrols"),
      mosaicEmojiChips: document.getElementById("mosaicEmojiChips"),
      mosaicShapeGroup: document.getElementById("mosaicShapeGroup"),
      mosaicPosGroup: document.getElementById("mosaicPosGroup"),
      mosaicCustomXY: document.getElementById("mosaicCustomXY"),
      mosaicCustomXRange: document.getElementById("mosaicCustomXRange"),
      mosaicCustomXVal: document.getElementById("mosaicCustomXVal"),
      mosaicCustomYRange: document.getElementById("mosaicCustomYRange"),
      mosaicCustomYVal: document.getElementById("mosaicCustomYVal"),
      mosaicSizeRange: document.getElementById("mosaicSizeRange"),
      mosaicSizeVal: document.getElementById("mosaicSizeVal"),
      mosaicDensityRange: document.getElementById("mosaicDensityRange"),
      mosaicDensityVal: document.getElementById("mosaicDensityVal"),
      mosaicAnimToggle: document.getElementById("mosaicAnimToggle"),
      // Quality Preset
      qualityPresetBadge: document.getElementById("qualityPresetBadge"),
      qualityPresetGroup: document.getElementById("qualityPresetGroup"),
      qualityPresetHelp: document.getElementById("qualityPresetHelp"),
      // Style & Typography
      styleSelector: document.getElementById("styleSelector"),
      activeStyleBadge: document.getElementById("activeStyleBadge"),
      charSizeRange: document.getElementById("charSizeRange"),
      charSizeVal: document.getElementById("charSizeVal"),
      densityRange: document.getElementById("densityRange"),
      densityVal: document.getElementById("densityVal"),
      spacingRange: document.getElementById("spacingRange"),
      spacingVal: document.getElementById("spacingVal"),
      brightnessRange: document.getElementById("brightnessRange"),
      brightnessVal: document.getElementById("brightnessVal"),
      contrastRange: document.getElementById("contrastRange"),
      contrastVal: document.getElementById("contrastVal"),
      cutoutToggle: document.getElementById("cutoutToggle"),
      // Animation & Effects
      playPauseBtn: document.getElementById("playPauseBtn"),
      speedRange: document.getElementById("speedRange"),
      speedVal: document.getElementById("speedVal"),
      glowRange: document.getElementById("glowRange"),
      glowVal: document.getElementById("glowVal"),
      breathingToggle: document.getElementById("breathingToggle"),
      eyeCalibStatus: document.getElementById("eyeCalibStatus"),
      panelCalibBtn: document.getElementById("panelCalibBtn"),
      panelResetCalibBtn: document.getElementById("panelResetCalibBtn"),
      eyeBlinkRow: document.getElementById("eyeBlinkRow"),
      eyeBlinkHint: document.getElementById("eyeBlinkHint"),
      eyeBlinkToggle: document.getElementById("eyeBlinkToggle"),
      eyeTrackRow: document.getElementById("eyeTrackRow"),
      eyeTrackHint: document.getElementById("eyeTrackHint"),
      eyeTrackToggle: document.getElementById("eyeTrackToggle"),
      cursorToggle: document.getElementById("cursorToggle"),
      particlesToggle: document.getElementById("particlesToggle"),
      decorationIntentBadge: document.getElementById("decorationIntentBadge"),
      decorationsToggle: document.getElementById("decorationsToggle"),
      decoSubcontrols: document.getElementById("decoSubcontrols"),
      decoDensityRange: document.getElementById("decoDensityRange"),
      decoDensityVal: document.getElementById("decoDensityVal"),
      decoSizeRange: document.getElementById("decoSizeRange"),
      decoSizeVal: document.getElementById("decoSizeVal"),
      decoAnimToggle: document.getElementById("decoAnimToggle"),
      grainToggle: document.getElementById("grainToggle"),
      crtScanlineToggle: document.getElementById("crtScanlineToggle"),
      crtScanlineRow: document.getElementById("crtScanlineRow"),
      crtScanlineHint: document.getElementById("crtScanlineHint"),
      headerReplayBtn,
      headerResetBtn,
      panelResetBtn,
      clearPhotoBtn
    },
    renderer,
    onBeginCalibration: () => previewCtrl.beginCalibration(),
    onReset: () => {
      previewCtrl.cancelCalibration();
      renderer.showDebugOverlay = false;
      hudGuideBtn.classList.remove("is-active");
      notify("Settings restored to studio defaults.", false);
    },
    onClearPhoto: () => {
      previewCtrl.cancelCalibration();
      renderer.showDebugOverlay = false;
      hudGuideBtn.classList.remove("is-active");
      renderer.clearImage();
      syncActivePortraitUI();
      notify("Portrait cleared.", false);
    },
    onSyncState: syncActivePortraitUI
  });

  const disposeUpload = initUpload({
    headerInput: headerPhotoInput,
    emptyInput: emptyPhotoInput,
    demoBtn: demoPortraitBtn,
    dragOverlay,
    onImageLoaded: (imageResult) => {
      previewCtrl.cancelCalibration();
      renderer.showDebugOverlay = false;
      hudGuideBtn.classList.remove("is-active");
      // Reset eye animation toggles on new photo upload unless user calibrates & enables
      renderer.settings.effects.eyeBlink = false;
      renderer.settings.effects.eyeTracking = false;
      renderer.setImage(imageResult, true);
      controlsCtrl.syncUIFromSettings();
      syncActivePortraitUI();
    },
    onNotify: notify
  });

  const disposeExport = initExport({
    buttons: [headerExportBtn, panelExportBtn],
    renderer,
    onNotify: notify
  });

  const perfCtrl = initPerfMonitor({
    overlayEl: document.getElementById("perfOverlay"),
    toggleBtn: document.getElementById("hudPerfBtn"),
    renderer
  });

  function onVisibilityChange() {
    renderer.setVisibilityHidden(document.visibilityState === "hidden");
  }
  document.addEventListener("visibilitychange", onVisibilityChange);

  syncActivePortraitUI();
  renderer.start();

  window.addEventListener("pagehide", () => {
    clearTimeout(toastTimer);
    document.removeEventListener("visibilitychange", onVisibilityChange);
    perfCtrl.dispose();
    disposeUpload();
    disposeExport();
    controlsCtrl.dispose();
    previewCtrl.dispose();
    renderer.dispose();
  });
}

bootstrap();
