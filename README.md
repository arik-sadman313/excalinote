# ExcaliNote

**ExcaliNote** (`id: excalinote`) is a 100% standalone, offline-first Obsidian plugin for handwritten note-taking, math, graphing, and precision CAD drafting across Desktop (Linux/macOS/Windows), iPadOS (Apple Pencil), and Android (touch & stylus), powered by `@excalidraw/excalidraw`.

## Features

- **Obsidian-Native `.excalinote.md` Format:** YAML frontmatter + auto-generated `## Note Index` (full-text searchable via Obsidian Global Search, Quick Switcher, tags, and `[[wikilinks]]`) + Excalidraw scene payload. Includes safe copy import for existing `.excalidraw.md` files.
- **Minimal Distraction-Free UI:** Slim single-row primary toolbar (top or bottom docked), collapsible Precision Geometry/CAD toolbar, floating Selection Action Bar, and collapsible Vault File Explorer Drawer.
- **Cross-Device Pen & Touch:** 3–5 customizable Quick Pen presets, Highlighter, Laser Pointer, `By Size` geometric stroke-splitting Eraser (preserving pressure) + `Whole Stroke` mode, Paint Bucket vector Region Fill, 4-font inline Text Editor, Pressure Sensitivity toggle, Stylus Only palm rejection, 2-finger pinch/pan, and 2-/3-finger tap Undo/Redo.
- **Offline Math & Graphing:** Live KaTeX equation preview with autocomplete + pure `<path>` vector SVG rendering via `mathjax-full` (double-click to re-edit); sandboxed `mathjs` Graph Plotter supporting explicit, parametric, and implicit (`x = y^2 - sin(x)`) equations, point tables, and interactive live preview.
- **Precision CAD Drafting:** Magnetic Snap Engine (endpoints, midpoints, intersections, arc quadrants, ruler edge), Virtual Ruler with angle/length locks & `pxPerCm` calibration, Virtual Drafting Compass with radius lock & arc sweep, Node/Vertex Editor (including shared co-located vertices), dynamic Length & Angle Dimensions, and CAD Intersection Trim.
- **Page Mode & PDFs:** Infinite Mode or Page Mode (A4, Letter, 16:9 Slide, Custom), paper rulings (Dark, AMOLED, Light, Ruled, Dot, Grid, Cornell), single-page PDF/image template repeat, lazy multi-page PDF deck import (`pdfjs-dist`), and vector-sharp PDF export (`pdf-lib`).

## Installation via Obsidian BRAT (Desktop, iPadOS & Android)

ExcaliNote ships as a **3-file standalone release** (`manifest.json`, `main.js`, `styles.css`) with all core canvas fonts, math rendering assets, and the PDF worker bundled offline — no extra `assets/` folder or CDN calls required.

1. Install and enable the **BRAT** community plugin in Obsidian.
2. Open **Settings → BRAT → Add Beta plugin**.
3. Enter the GitHub repository URL for this plugin and choose **Add Plugin**.
4. Enable **ExcaliNote** under **Settings → Community plugins**.
5. Calibrate **Pixels per cm (`pxPerCm`)** under **Settings → ExcaliNote** for accurate ruler/compass measurements on your device.

## Development & Build

```bash
npm install
npm run typecheck
npm test
npm run build
```

## Manual 3-File Installation into an Obsidian Vault

1. Run `npm run build` (or download `manifest.json`, `main.js`, and `styles.css` from a GitHub Release).
2. Copy those **3 files only** (`manifest.json`, `main.js`, `styles.css`) into:
   `<your-vault>/.obsidian/plugins/excalinote/`
   Or run:
   ```bash
   OBSIDIAN_PLUGIN_DIR="/path/to/vault/.obsidian/plugins/excalinote" npm run deploy
   ```
3. In Obsidian, open **Settings → Community plugins**, reload plugins, and enable **ExcaliNote**.
4. Calibrate **Pixels per cm (`pxPerCm`)** under **Settings → ExcaliNote**.
