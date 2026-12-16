# Meadow's home-screen icon (src/shell/icons/)

The icon a phone or tablet shows when Meadow is added to its home screen: a low sun over two hills, three blades of
grass, in the kit's colours (`src/kit/tokens.css`: paper, focus, ink-label, action).

| File | What | Source | License |
|---|---|---|---|
| `meadow.svg` | The drawing every size is made from | Created for Meadow on 2026-12-12 using Claude (Anthropic). The model generated SVG paths without a reference image. | [Apache-2.0](../../LICENSE) under the [project terms](../../NOTICE.md#brand-guidelines) |
| `icon-192.png`, `icon-512.png`, `icon-maskable-512.png`, `apple-touch-icon.png` | The same drawing at 192, 512 (and maskable, with the sun and grass a little smaller) and 180 pixels | Made from `meadow.svg` by `node tools/icons.mjs` | The same |

The launcher artwork is a reusable interface icon. The microphone glyph `hub-mic.svg` and the line icons in `src/kit/icons.js` use the same license.

Run `node tools/icons.mjs --preview` after changing the SVG.
