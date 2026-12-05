/**
 * Preview canvas stage controller:
 * Responsive ResizeObserver, pointer spotlight/ripples, interactive 3-point eye
 * calibration with visible markers + Confirm/Reset, facial guides, and shortcuts.
 */

import { clamp } from "../utils/canvas.js";

const CALIBRATION_PROMPTS = [
  "Step 1/3: Click the center of the left eye",
  "Step 2/3: Click the center of the right eye",
  "Step 3/3: Click the bottom of the chin"
];

export function initPreview({
  stageEl,
  canvas,
  renderer,
  hudCalibBtn,
  hudGuideBtn,
  calibBanner,
  calibPromptEl,
  calibConfirmBtn,
  calibResetBtn,
  calibCancelBtn,
  onTogglePlay,
  onCalibrationChange,
  onNotify
}) {
  let calibPts = [];
  let pendingCalibration = null;
  let isCalibrating = false;
  let resizeTimer = null;

  function syncCanvasSize() {
    const rect = stageEl.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      renderer.resize(rect.width, rect.height);
    }
  }

  const resizeObserver = new ResizeObserver(() => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(syncCanvasSize, 60);
  });
  resizeObserver.observe(stageEl);
  syncCanvasSize();

  function syncCalibButtons() {
    const readyToConfirm = Boolean(pendingCalibration);
    if (calibConfirmBtn) calibConfirmBtn.hidden = !readyToConfirm;
    if (calibResetBtn) calibResetBtn.hidden = calibPts.length === 0;
  }

  function beginCalibration() {
    if (!renderer.hasImage()) return;
    isCalibrating = true;
    calibPts = [];
    pendingCalibration = null;
    renderer.setCalibrating(true);
    renderer.setCalibrationPreview([], null);
    calibPromptEl.textContent = CALIBRATION_PROMPTS[0];
    calibBanner.hidden = false;
    hudCalibBtn.classList.add("is-active");
    syncCalibButtons();
  }

  function resetCalibrationPoints() {
    if (!isCalibrating) return;
    calibPts = [];
    pendingCalibration = null;
    renderer.setCalibrationPreview([], null);
    calibPromptEl.textContent = CALIBRATION_PROMPTS[0];
    syncCalibButtons();
  }

  function cancelCalibration() {
    isCalibrating = false;
    calibPts = [];
    pendingCalibration = null;
    renderer.setCalibrating(false);
    calibBanner.hidden = true;
    hudCalibBtn.classList.remove("is-active");
    syncCalibButtons();
  }

  function computeCalibrationFromPoints(pts) {
    const [[p1x, p1y], [p2x, p2y], [, rawChinY]] = pts;
    const leftEye = p1x <= p2x ? [p1x, p1y] : [p2x, p2y];
    const rightEye = p1x <= p2x ? [p2x, p2y] : [p1x, p1y];

    const eyeSpan = Math.max(0.04, rightEye[0] - leftEye[0]);
    const eyeY = (leftEye[1] + rightEye[1]) * 0.5;
    const chinY = Math.max(eyeY + 0.08, rawChinY);
    const aspect = renderer.imageData
      ? renderer.imageData.width / renderer.imageData.height
      : 0.8;

    const r3 = (v) => Math.round(v * 1000) / 1000;
    const ew = r3(clamp(eyeSpan * 0.36, 0.04, 0.13));
    const eh = r3(clamp(ew * aspect * 0.52, 0.024, 0.09));

    return {
      eyes: [
        { x: r3(leftEye[0]), y: r3(leftEye[1]), w: ew, h: eh },
        { x: r3(rightEye[0]), y: r3(rightEye[1]), w: ew, h: eh }
      ],
      face: {
        x: r3((leftEye[0] + rightEye[0]) * 0.5),
        y: r3(eyeY + (chinY - eyeY) * 0.28),
        w: r3(clamp(eyeSpan * 1.05, 0.10, 0.36)),
        h: r3(clamp((chinY - eyeY) * 0.86, 0.12, 0.42))
      }
    };
  }

  function recordCalibrationPoint(sx, sy) {
    const norm = renderer.screenToPhotoNormalized(sx, sy);
    if (!norm) return;

    // Allow refining points by resetting automatically if user clicks again after 3 points
    if (calibPts.length >= 3) {
      calibPts = [];
      pendingCalibration = null;
    }

    calibPts.push(norm);

    if (calibPts.length < 3) {
      renderer.setCalibrationPreview(calibPts, null);
      calibPromptEl.textContent = CALIBRATION_PROMPTS[calibPts.length];
      syncCalibButtons();
      return;
    }

    pendingCalibration = computeCalibrationFromPoints(calibPts);
    renderer.setCalibrationPreview(calibPts, pendingCalibration);
    calibPromptEl.textContent = "Preview eye markers — click Confirm or Reset";
    syncCalibButtons();
  }

  function confirmCalibration() {
    if (!pendingCalibration) return;
    renderer.setCalibration(pendingCalibration);
    cancelCalibration();
    onCalibrationChange?.(true);
    onNotify(
      "Eyes & face aligned. You can now enable Eye Blinking or Eye Tracking in Animation & Effects.",
      false
    );
  }

  function getCanvasCoords(e) {
    const rect = canvas.getBoundingClientRect();
    const scaleX = rect.width > 0 ? renderer.stageW / rect.width : 1;
    const scaleY = rect.height > 0 ? renderer.stageH / rect.height : 1;
    return [(e.clientX - rect.left) * scaleX, (e.clientY - rect.top) * scaleY];
  }

  function onPointerMove(e) {
    const [x, y] = getCanvasCoords(e);
    renderer.animation.setPointer(x, y);
    renderer.markDirty();
  }

  function onPointerLeave() {
    renderer.animation.clearPointer();
    renderer.markDirty();
  }

  function onPointerDown(e) {
    if (!renderer.hasImage()) return;
    const [x, y] = getCanvasCoords(e);
    if (isCalibrating) {
      recordCalibrationPoint(x, y);
      return;
    }
    renderer.animation.setPointer(x, y);
    if (renderer.settings.effects.cursorEffects) {
      renderer.animation.triggerRipple(x, y);
    }
    renderer.markDirty();
  }

  function onCalibBtnClick() {
    if (isCalibrating) {
      cancelCalibration();
    } else {
      beginCalibration();
    }
  }

  function onGuideBtnClick() {
    if (!renderer.hasImage()) return;
    renderer.showDebugOverlay = !renderer.showDebugOverlay;
    renderer.markDirty();
    hudGuideBtn.classList.toggle("is-active", renderer.showDebugOverlay);
  }

  function onKeyDown(e) {
    const activeTag = document.activeElement?.tagName;
    const typingInField =
      activeTag === "TEXTAREA" || activeTag === "INPUT";

    if (e.key === "Escape" && isCalibrating) {
      cancelCalibration();
      return;
    }

    if (e.key === "Enter" && isCalibrating && pendingCalibration && !typingInField) {
      confirmCalibration();
      return;
    }

    if (typingInField) return;

    const k = e.key.toLowerCase();
    if (k === "r" && renderer.hasImage()) {
      renderer.replayReveal();
    } else if (k === "d" && renderer.hasImage()) {
      onGuideBtnClick();
    } else if (e.code === "Space" && renderer.hasImage()) {
      e.preventDefault();
      onTogglePlay();
    }
  }

  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerleave", onPointerLeave);
  canvas.addEventListener("pointercancel", onPointerLeave);
  canvas.addEventListener("pointerdown", onPointerDown);
  window.addEventListener("blur", onPointerLeave);
  window.addEventListener("keydown", onKeyDown);
  hudCalibBtn.addEventListener("click", onCalibBtnClick);
  calibConfirmBtn?.addEventListener("click", confirmCalibration);
  calibResetBtn?.addEventListener("click", resetCalibrationPoints);
  calibCancelBtn.addEventListener("click", cancelCalibration);
  hudGuideBtn.addEventListener("click", onGuideBtnClick);

  return {
    beginCalibration,
    cancelCalibration,
    syncCanvasSize,
    dispose() {
      clearTimeout(resizeTimer);
      resizeObserver.disconnect();
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerleave", onPointerLeave);
      canvas.removeEventListener("pointercancel", onPointerLeave);
      canvas.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("blur", onPointerLeave);
      window.removeEventListener("keydown", onKeyDown);
      hudCalibBtn.removeEventListener("click", onCalibBtnClick);
      calibConfirmBtn?.removeEventListener("click", confirmCalibration);
      calibResetBtn?.removeEventListener("click", resetCalibrationPoints);
      calibCancelBtn.removeEventListener("click", cancelCalibration);
      hudGuideBtn.removeEventListener("click", onGuideBtnClick);
    }
  };
}
