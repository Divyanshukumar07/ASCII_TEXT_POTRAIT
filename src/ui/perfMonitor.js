/**
 * Lightweight development-only performance monitor overlay.
 * Updates DOM at a throttled 4 Hz cadence to avoid adding layout or GC overhead.
 */

export function isPerfMonitorSupported() {
  try {
    if (import.meta?.env?.DEV) return true;
  } catch {
    // ignore outside Vite
  }
  if (typeof window !== "undefined") {
    return new URLSearchParams(window.location.search).get("perf") === "1";
  }
  return false;
}

export function initPerfMonitor({ overlayEl, toggleBtn, renderer }) {
  const supported = isPerfMonitorSupported();
  if (!supported || !overlayEl) {
    if (toggleBtn) toggleBtn.hidden = true;
    if (overlayEl) overlayEl.hidden = true;
    return {
      isEnabled: () => false,
      toggle: () => {},
      dispose: () => {}
    };
  }

  let enabled = new URLSearchParams(window.location.search).get("perf") === "1";
  let lastDomUpdate = 0;

  overlayEl.innerHTML = `
    <div class="perf-row"><span>FPS</span><strong data-k="fps">--</strong></div>
    <div class="perf-row"><span>Frame</span><strong data-k="ms">--</strong></div>
    <div class="perf-row"><span>Chars</span><strong data-k="chars">0</strong></div>
    <div class="perf-row"><span>Draws</span><strong data-k="draws">0</strong></div>
    <div class="perf-row"><span>Particles</span><strong data-k="particles">0</strong></div>
    <div class="perf-row"><span>Quality</span><strong data-k="quality">High</strong></div>
  `;

  const fields = {
    fps: overlayEl.querySelector('[data-k="fps"]'),
    ms: overlayEl.querySelector('[data-k="ms"]'),
    chars: overlayEl.querySelector('[data-k="chars"]'),
    draws: overlayEl.querySelector('[data-k="draws"]'),
    particles: overlayEl.querySelector('[data-k="particles"]'),
    quality: overlayEl.querySelector('[data-k="quality"]')
  };

  function syncVisibility() {
    overlayEl.hidden = !enabled;
    if (toggleBtn) {
      toggleBtn.hidden = false;
      toggleBtn.classList.toggle("is-active", enabled);
    }
    renderer.onStatsUpdate = enabled ? handleStats : null;
  }

  function handleStats(stats) {
    const now = performance.now();
    if (now - lastDomUpdate < 250) return;
    lastDomUpdate = now;

    fields.fps.textContent = `${stats.fps}`;
    fields.ms.textContent = `${stats.avgFrameMs.toFixed(2)} ms`;
    fields.chars.textContent = `${stats.renderedChars}`;
    fields.draws.textContent = `~${stats.drawCalls}`;
    fields.particles.textContent = `${stats.activeParticles}`;
    fields.quality.textContent = stats.quality;
  }

  function toggle() {
    enabled = !enabled;
    syncVisibility();
  }

  function onBtnClick() {
    toggle();
  }

  function onKeyDown(e) {
    const tag = document.activeElement?.tagName;
    if (tag === "TEXTAREA" || tag === "INPUT") return;
    if (e.key.toLowerCase() === "p") {
      toggle();
    }
  }

  if (toggleBtn) {
    toggleBtn.addEventListener("click", onBtnClick);
  }
  window.addEventListener("keydown", onKeyDown);
  syncVisibility();

  return {
    isEnabled: () => enabled,
    toggle,
    dispose() {
      renderer.onStatsUpdate = null;
      if (toggleBtn) {
        toggleBtn.removeEventListener("click", onBtnClick);
      }
      window.removeEventListener("keydown", onKeyDown);
    }
  };
}
