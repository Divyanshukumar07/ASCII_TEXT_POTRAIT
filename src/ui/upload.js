/**
 * Local photograph upload, drag-and-drop handling, validation, and demo portrait loader.
 */

import {
  createDemoPortrait,
  loadAndNormalizeImageFile
} from "../utils/imageValidation.js";

export function initUpload({
  headerInput,
  emptyInput,
  demoBtn,
  dragOverlay,
  onImageLoaded,
  onNotify
}) {
  let dragDepth = 0;

  async function handleFile(file) {
    if (!file) return;
    try {
      const result = await loadAndNormalizeImageFile(file);
      onImageLoaded(result);
      onNotify(
        `Loaded "${result.name}" (${result.originalWidth}×${result.originalHeight}) locally.`,
        false
      );
    } catch (err) {
      onNotify(err.message || "Could not load selected image.", true);
    }
  }

  function onInputChange(e) {
    const file = e.target.files?.[0];
    if (file) handleFile(file);
    e.target.value = "";
  }

  function onDemoClick() {
    const demo = createDemoPortrait();
    onImageLoaded(demo);
    onNotify("Demo portrait loaded locally. Upload your own photo anytime.", false);
  }

  function onDragEnter(e) {
    if (!e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes("Files")) {
      return;
    }
    e.preventDefault();
    dragDepth += 1;
    if (dragOverlay) dragOverlay.hidden = false;
  }

  function onDragOver(e) {
    if (!e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes("Files")) {
      return;
    }
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
  }

  function onDragLeave(e) {
    if (!e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes("Files")) {
      return;
    }
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0 && dragOverlay) {
      dragOverlay.hidden = true;
    }
  }

  function onDrop(e) {
    e.preventDefault();
    dragDepth = 0;
    if (dragOverlay) dragOverlay.hidden = true;
    const file = e.dataTransfer?.files?.[0];
    if (file) {
      handleFile(file);
    }
  }

  headerInput.addEventListener("change", onInputChange);
  emptyInput.addEventListener("change", onInputChange);
  demoBtn.addEventListener("click", onDemoClick);
  window.addEventListener("dragenter", onDragEnter);
  window.addEventListener("dragover", onDragOver);
  window.addEventListener("dragleave", onDragLeave);
  window.addEventListener("drop", onDrop);

  return function dispose() {
    headerInput.removeEventListener("change", onInputChange);
    emptyInput.removeEventListener("change", onInputChange);
    demoBtn.removeEventListener("click", onDemoClick);
    window.removeEventListener("dragenter", onDragEnter);
    window.removeEventListener("dragover", onDragOver);
    window.removeEventListener("dragleave", onDragLeave);
    window.removeEventListener("drop", onDrop);
  };
}
