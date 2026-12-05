# Typographic Portrait Studio

An interactive, privacy-first web studio that transforms photographs into animated living portraits rendered entirely from custom text, words, sentences, symbols, and emojis.

Built with HTML5, CSS3, Vanilla ES Modules, HTML5 Canvas, `requestAnimationFrame`, and Vite.

## Features

- **Custom Text & Unicode Engine**
  - Supports single letters, names, multiple words, complete sentences, multiline poetry, punctuation, Unicode symbols, and multi-codepoint emoji sequences (ZWJ chains, variation selectors, skin tones, and flags).
  - Uses `Intl.Segmenter` grapheme segmentation with a cluster-aware fallback and dynamic canvas glyph measurement so mixed Latin text and emojis stay visually balanced.
- **Portrait Quality Presets & Two Distribution Algorithms**
  - **Balanced (Default) / Detailed / Artistic**: Adjust character resolution scale, detail sensitivity, and edge emphasis to fit sharp close-up portraits or stylized wide-spacing art.
  - **Repeating Sequence**: Flows your complete text phrase continuously across the portrait silhouette while modulating tone and contrast.
  - **Intelligent Distribution**: Maps character visual weight, multi-scale luminance/contrast contrast, Sobel edge detail, golden-ratio row stagger, and Bayer ordered dithering to preserve facial structure while keeping dark shadows clean.
- **Emoji Mosaic Shape Generator**
  - Generates large geometric or symbolic silhouette shapes (**Heart**, **Star**, **Butterfly**, **Flower**, **Circle**, or **Custom Emoji Silhouette**) composed of miniature styled copies of your chosen emoji, positioned cleanly around the portrait without obscuring facial features.
- **Five Modular Visual Styles**
  - **Original Colors**: Samples RGB colors directly from your photograph with natural contrast.
  - **80s Retro CRT**: Strict pure-black background with white/grey monochrome phosphor text, vintage horizontal scanlines, subtle phosphor glow, and micro screen flicker.
  - **Clean Monochrome**: Crisp pure-black background with white/grey editorial typography (zero scanlines or flicker).
  - **Cyberpunk**: Cyan, electric purple, and neon pink gradients with controlled neon bloom.
  - **Vintage Sepia**: Warm archival brown and cream tones with photographic film grain.
- **Real-Time Animation Engine**
  - Breathing chest/shoulder motion, strand-based hair wind sway, gentle mosaic motion, optional eye blinking & cursor-following gaze tracking (disabled by default until calibrated via the 3-click **Align Eyes** wizard), decoding character reveal, optional ambient particles, cursor spotlight, and click/tap ripple waves.
  - Full animation controls: Play/Pause, Animation Speed, Glow Intensity, and per-effect toggles.
- **100% Local Processing & Privacy**
  - All image decoding, pixel analysis, canvas rendering, and PNG exports run locally in your browser. Photographs are never uploaded to external servers.
- **High-Resolution PNG Export**
  - Renders a clean, control-free offscreen frame up to `1800px` matching your active style, text distribution, and visual effects.

## Quick Start

### Prerequisites

- [Node.js](https://nodejs.org/) 18 or newer
- `npm`

### Local Development

```bash
npm install
npm run dev
```

Open the local URL printed by Vite (typically `http://localhost:5173`).

### Unit Tests & Production Build

```bash
npm test
npm run build
npm run preview
```

## Configuration

Create a `.env` file (see `.env.example`) to override the default initial text shown in the studio:

```env
VITE_PORTRAIT_TEXT="I LOVE YOU ❤️"
```

Visitors can always edit or replace this text live inside the studio UI without rebuilding or redeploying.

> **Security Note:** Variables prefixed with `VITE_` are embedded into the client-side JavaScript bundle at build time and are publicly visible in the browser. Never place API keys, tokens, or secrets in `VITE_` variables.

## Deploying to Render (Static Site)

1. Push this repository to GitHub.
2. In the [Render Dashboard](https://dashboard.render.com/), select **New +** &rarr; **Static Site**.
3. Connect your GitHub repository.
4. Configure the build settings:
   - **Build Command:** `npm install && npm run build`
   - **Publish Directory:** `dist`
5. *(Optional)* Add an environment variable under **Environment**:
   - **Key:** `VITE_PORTRAIT_TEXT`
   - **Value:** `I LOVE YOU ❤️` *(or any custom default phrase)*
6. Click **Create Static Site**.

## Project Architecture

```text
src/
  main.js                  # Application bootstrap and lifecycle wiring
  config/defaults.js       # Default settings, presets, limits, VITE_PORTRAIT_TEXT
  engine/
    imageProcessor.js      # Offscreen pixel sampling, local contrast, Sobel edges, feathering
    glyphAtlas.js          # Reusable offscreen glyph & emoji texture atlas
    textRenderer.js        # Canvas glyph measurement, density ranking, atlas sprite blitting
    characterDistributor.js# Repeating & Intelligent distribution engines
    emojiMosaic.js         # Miniature emoji mosaic shape builder & mini preview
    animationEngine.js     # Clock, pointer smoothing, gaze/blink, pre-allocated ripple pool
    qualityManager.js      # Adaptive quality tiers (High / Balanced / Performance) & telemetry
    portraitRenderer.js    # Layered scene renderer (static head, torso slices, dynamic atlas, export)
  effects/
    crtEffects.js          # Monochrome CRT scanlines & subtle flicker (Retro CRT only)
    glow.js                # Two-stage low-res bloom pyramid & cached cursor spotlight
    grain.js               # Reusable tiled photographic film grain
    particles.js           # Cached light beam & opacity-batched floating particles
  styles/
    normal.js              # Original Colors
    retro.js               # 80s Retro CRT
    monochrome.js          # Clean Monochrome
    cyberpunk.js           # Cyberpunk
    sepia.js               # Vintage Sepia
    registry.js            # Style lookup & live cell re-mapping
  ui/
    controls.js            # Text editor, presets, style cards, sliders, effect toggles
    upload.js              # File validation, drag-and-drop, demo portrait loader
    preview.js             # ResizeObserver stage, ripples, 3-click eye calibration, shortcuts
    perfMonitor.js         # Development-only telemetry overlay (toggle via P or ?perf=1)
    export.js              # Offscreen PNG blob export & download
  utils/
    unicode.js             # Intl.Segmenter & fallback grapheme cluster parser
    canvas.js              # Math, geometry, DPR cap, filter detection helpers
    imageValidation.js     # MIME + magic-byte validation, safe downscaling, demo portrait
  styles/
    main.css               # Layout shell and dark-first tokens
    components.css         # Studio controls, dropzone, style cards, sliders, toggles
    responsive.css         # Tablet and mobile responsive layouts
tests/
  core.test.mjs            # Unit tests for Unicode, defaults, EmojiMosaic, styles, and layout
  engine.test.mjs          # Integration tests for PortraitRenderer, calibration, QualityManager, and export
```

## Maintainer

Maintained by **Divyanshu Kumar** — [GitHub (@Divyanshukumar07)](https://github.com/Divyanshukumar07)

## License & Attribution

MIT License — see [LICENSE](LICENSE).

Portions of the portrait animation and image-processing formulas (breathing motion, strand-based hair sway, eye blink/gaze offsets, and distance-based edge feathering) were adapted from the MIT-licensed Animated ASCII Portrait reference baseline preserved in this repository's initial commit history; its copyright notice is retained in [LICENSE](LICENSE).
