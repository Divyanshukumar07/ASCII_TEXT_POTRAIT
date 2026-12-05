/**
 * High-resolution PNG export handler.
 * Renders clean studio portrait frame offscreen without UI controls or debug overlays.
 */

export function initExport({ buttons, renderer, onNotify }) {
  async function handleExport() {
    if (!renderer.hasImage()) {
      onNotify("Upload a photograph first before exporting.", true);
      return;
    }

    for (const btn of buttons) {
      btn.disabled = true;
    }

    try {
      const exportCanvas = renderer.renderExportCanvas(1800);
      if (!exportCanvas) {
        throw new Error("Could not prepare export frame.");
      }

      const blob = await new Promise((resolve, reject) => {
        exportCanvas.toBlob((b) => {
          if (b) resolve(b);
          else reject(new Error("Browser failed to encode PNG."));
        }, "image/png");
      });

      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
      link.download = `typographic-portrait-${renderer.settings.style}-${stamp}.png`;
      link.href = url;
      document.body.appendChild(link);
      link.click();
      link.remove();

      setTimeout(() => URL.revokeObjectURL(url), 1500);
      onNotify(
        `Exported PNG (${exportCanvas.width}×${exportCanvas.height} px).`,
        false
      );
    } catch (err) {
      onNotify(err.message || "PNG export failed.", true);
    } finally {
      const hasImg = renderer.hasImage();
      for (const btn of buttons) {
        btn.disabled = !hasImg;
      }
    }
  }

  for (const btn of buttons) {
    btn.addEventListener("click", handleExport);
  }

  return function dispose() {
    for (const btn of buttons) {
      btn.removeEventListener("click", handleExport);
    }
  };
}
