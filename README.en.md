# Card Studio · 方寸卡片 (`dsh-card-studio`)

[简体中文](./README.md) | **English** | [Detailed Guide](./docs/DETAIL.md) | [Traditional Chinese Guide](./docs/DETAIL.zh-TW.md) | [Developer and Architecture Guide](https://github.com/Geekhyt/dsh-card-studio/blob/main/docs/DEVELOPMENT.md)

[![CI](https://github.com/Geekhyt/dsh-card-studio/actions/workflows/ci.yml/badge.svg)](https://github.com/Geekhyt/dsh-card-studio/actions/workflows/ci.yml) [![npm version](https://img.shields.io/npm/v/dsh-card-studio.svg)](https://www.npmjs.com/package/dsh-card-studio) [![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE) [![DSH: >= 0.2.2](https://img.shields.io/badge/DeepSeek%20Harness-%3E%3D%200.2.2-4f46e5.svg)](./package.json)

**Give your notes and prose a clean local container and export share-ready editorial cards.**

`dsh-card-studio` is a standalone local card studio plugin for DeepSeek Harness. It mounts only a left-sidebar workspace and a native Settings section, leaving chat threads and Agent tools untouched. All cards, presets, and assets stay on disk with zero telemetry and zero forced watermarks.

## Quick Start

**Option 1: Install from the DeepSeek Harness UI (recommended)**

Open **Plugins** in the DeepSeek Harness sidebar, click **Add Plugin**, enter `dsh-card-studio`, and enable it. **Card Studio** appears in the left sidebar immediately.

**Option 2: Install from the CLI**

```bash
# Install (Desktop profile)
dsh plugin --profile desktop add dsh-card-studio

# Or install into the Web profile
dsh plugin --profile web add dsh-card-studio

# Upgrade to the latest release
dsh plugin --profile desktop add dsh-card-studio@latest

# Uninstall
dsh plugin --profile desktop remove dsh-card-studio
```

Use `--profile desktop` for the CLI bundled with DeepSeek Harness Desktop. Use `--profile web` for standalone CLI hosts, or install from the Desktop **Plugins** UI.

To run from a local checkout:

```bash
npm ci
npm run build
dsh plugin --profile desktop add link:.
```

## Previews

Studio chrome adopts DeepSeek Harness semantic Light and Dark tokens (`--dsw-alias-*`) and 31 verified `@deepseek-ai/dsh-client-ui-primitives` host exports, syncing automatically with the host theme. The 9 live captures below cover all 7 templates, all 4 inspector tabs, custom gradients, photo backdrops, vertical writing, the multi-page gallery, and the local library. Footers are optional and span footerless posters, minimal date or page markers, and full QR footnotes.

### 1. Article card: inline WYSIWYG editing and 48 built-in themes

Click any text on the card to edit in place with a docked formatting bar (Heading, Bold, Italic, Highlight, Quote, List, Split Page) and a collapsible 296px right or left inspector (`Cmd+\`).

| Light mode | Dark mode |
| :---: | :---: |
| ![Article card and editor in light mode](https://raw.githubusercontent.com/Geekhyt/dsh-card-studio/main/assets/screenshots/hero-editor-light.png) | ![Article card and editor in dark mode](https://raw.githubusercontent.com/Geekhyt/dsh-card-studio/main/assets/screenshots/hero-editor-dark.png) |

### 2. Cover poster: custom 2–3 stop gradients and adaptive contrast

Add or remove stops (2 to 3 colors), reverse direction, adjust angle (`0–355°` slider plus `45°`, `90°`, `135°`, and `180°` presets), and save custom gradients to **My Backgrounds**. Shown here with a 120° Nordic Sage gradient (`#E6F0EC -> #C8DFDA -> #E9DFCE`), LXGW WenKai typography, a transparent surface that adapts automatically to deep charcoal, and the footer turned off for a pure poster canvas.

| Light mode | Dark mode |
| :---: | :---: |
| ![Custom gradient cover poster in light mode](https://raw.githubusercontent.com/Geekhyt/dsh-card-studio/main/assets/screenshots/custom-gradient-light.png) | ![Custom gradient cover poster in dark mode](https://raw.githubusercontent.com/Geekhyt/dsh-card-studio/main/assets/screenshots/custom-gradient-dark.png) |

### 3. Photo backdrop: local image upload, blur, dim, and frosted glass

Upload any local image under **Backdrop -> Image**, dial in blur (`0–28 px`) and dim (`20%–75%`), and pair it with the frosted surface, spacious corners, and a minimal avatarless caption (with date and QR off) so artwork shines through while foreground typography stays crisp.

| Light mode | Dark mode |
| :---: | :---: |
| ![Photo backdrop with frosted glass in light mode](https://raw.githubusercontent.com/Geekhyt/dsh-card-studio/main/assets/screenshots/photo-backdrop-light.png) | ![Photo backdrop with frosted glass in dark mode](https://raw.githubusercontent.com/Geekhyt/dsh-card-studio/main/assets/screenshots/photo-backdrop-dark.png) |

### 4. 16:9 Q&A card: 8 SIL OFL 1.1 font pairings and typography controls

Pick from 8 open-source SIL OFL 1.1 font pairings with independent font size, tracking, line height, paragraph gap, alignment, and per-role font overrides. Shown in the Inkstone dark theme with Zhuque Fangsong on a `16:9` widescreen canvas with signature hidden and only a subtle date shown.

| Light mode | Dark mode |
| :---: | :---: |
| ![16:9 Q&A card and typography inspector in light mode](https://raw.githubusercontent.com/Geekhyt/dsh-card-studio/main/assets/screenshots/qa-typography-light.png) | ![16:9 Q&A card and typography inspector in dark mode](https://raw.githubusercontent.com/Geekhyt/dsh-card-studio/main/assets/screenshots/qa-typography-dark.png) |

### 5. Xuanzhi vertical note: `vertical-rl` and Chinese lunar dates

Switch between horizontal and traditional vertical (`vertical-rl`) writing on Xuanzhi paper with Yozai handwriting and Chinese lunar dates while the Layout inspector controls aspect ratios, templates, and card density.

| Light mode | Dark mode |
| :---: | :---: |
| ![Vertical Xuanzhi note in light mode](https://raw.githubusercontent.com/Geekhyt/dsh-card-studio/main/assets/screenshots/vertical-layout-light.png) | ![Vertical Xuanzhi note in dark mode](https://raw.githubusercontent.com/Geekhyt/dsh-card-studio/main/assets/screenshots/vertical-layout-dark.png) |

### 6. Cyanotype quote: customizable footnotes and vector QR codes

Configure per-card avatars (`image`, `text`, `emoji`, `none`), avatar shapes (`circle`, `rounded`, `square`), author name, handle, custom footnote copy, 5 date formats, and ISO/IEC 18004 vector QR codes from the Footnote tab, or save them as default in one click.

| Light mode | Dark mode |
| :---: | :---: |
| ![Cyanotype quote and footnote inspector in light mode](https://raw.githubusercontent.com/Geekhyt/dsh-card-studio/main/assets/screenshots/quote-footnote-light.png) | ![Cyanotype quote and footnote inspector in dark mode](https://raw.githubusercontent.com/Geekhyt/dsh-card-studio/main/assets/screenshots/quote-footnote-dark.png) |

### 7. Grid paper checklist: numbered steps and task items

Pair the grid paper texture with Chill Round on a `4:5` canvas with the footer switched off. Ordered lists render as numbered pills, and Markdown task items (`- [x]` / `- [ ]`) render with checkboxes and completed strikethrough styling.

| Light mode | Dark mode |
| :---: | :---: |
| ![Grid paper checklist card in light mode](https://raw.githubusercontent.com/Geekhyt/dsh-card-studio/main/assets/screenshots/checklist-paper-light.png) | ![Grid paper checklist card in dark mode](https://raw.githubusercontent.com/Geekhyt/dsh-card-studio/main/assets/screenshots/checklist-paper-dark.png) |

### 8. Multi-page deck: horizontal gallery and drag reorder

Collapse the inspector and open the multi-page gallery to inspect every slide in one row (shown with signature and date hidden, leaving only clean `1/3`, `2/3`, `3/3` page numbers), drag cards to reorder, duplicate or add slides, and export all pages as PNGs or a ZIP archive from the top bar.

| Light mode | Dark mode |
| :---: | :---: |
| ![Multi-page gallery view in light mode](https://raw.githubusercontent.com/Geekhyt/dsh-card-studio/main/assets/screenshots/gallery-multipage-light.png) | ![Multi-page gallery view in dark mode](https://raw.githubusercontent.com/Geekhyt/dsh-card-studio/main/assets/screenshots/gallery-multipage-dark.png) |

### 9. Minimalist local card library: all 7 templates at a glance

A 52px draggable titlebar holds search, settings, and a single **New Card** button above a responsive grid displaying all 7 templates (Note, Quote, Article, Q&A, List, Cover, Post) with instant duplicate, delete, and search.

| Light mode | Dark mode |
| :---: | :---: |
| ![Local card library in light mode](https://raw.githubusercontent.com/Geekhyt/dsh-card-studio/main/assets/screenshots/card-library-light.png) | ![Local card library in dark mode](https://raw.githubusercontent.com/Geekhyt/dsh-card-studio/main/assets/screenshots/card-library-dark.png) |

## Features

- **Standalone local container (zero chat intrusion)**: Mounts only via `sidebar.panellist`, `main`, and `settings.section`, aligning with 31 verified `@deepseek-ai/dsh-client-ui-primitives` exports while reserving artistic styling for the card canvas.
- **48 themes, custom gradients, solid HEX, and photo backdrops**: Five built-in families (Daylight, Neon, Ink, Traditional Solids, Paper Textures), a 2–3 stop linear gradient builder with saved custom themes, custom solid HEX colors with 6 recent swatches, and local photo backdrops with blur and dim controls.
- **7 templates and rich content blocks**: Note, Quote, Article, Q&A, List, Cover, and Post; headings, quotes, bulleted and numbered lists, task checklists, 6 highlight presets plus custom highlight color, multi-image grids (columns, aspect ratio, fit mode, zoom, pan, drag reorder, crop height), manual and auto `---page---` pagination, and a multi-page horizontal gallery view.
- **8 SIL OFL 1.1 font pairings and per-role overrides**: Built-in pairings use open-source SIL OFL 1.1 fonts (`LXGW WenKai`, `Noto Serif SC`, `Inter + Noto Sans SC`, `Smiley Sans Oblique`, `Zhuque Fangsong`, `Chill Round`, `LXGW Marker Gothic`, `Yozai`), with independent title and body overrides across 10 built-in families plus local TTF, OTF, and WOFF2 font import.
- **Customizable footnotes (zero forced watermarks)**: Edit avatar (`image`, `text`, `emoji`, `none`), shape (`circle`, `rounded`, `square`), author name, subtitle or handle, custom footnote text, 5 timestamp formats (date+time, short date, full date, Chinese lunar date, off) plus custom locked date text, ISO/IEC 18004 vector QR codes with caption, and reusable brand presets.
- **8+1 canvas sizes and 3x WYSIWYG export**: Includes `3:4`, `1:1`, `9:16`, `16:9`, `auto` long card, `2.35:1`, `4:5`, `5:4`, and custom pixels (`240–4096 px` with orientation swap, aspect lock, and up to 6 saved presets). Export PNG, JPG, or WebP at `1x`, `2x`, or `3x`, multi-page ZIP archives, clipboard images, or workspace files under `cards/exports/`.
- **Reliable local persistence**: Zero telemetry and zero cloud upload, atomic JSON writes with `.bak` corruption recovery, and full `zh-CN`, `zh-TW`, and `en` UI localization.

## Architecture and Bundle Budgets

`dsh-card-studio` bundles zero third-party runtime npm packages and splits into three budgeted chunks:

| Chunk | Role | Measured (raw / gzip) | Budget (raw / gzip) |
| :--- | :--- | :--- | :--- |
| `lib/index.js` | Host plugin (local store and authenticated HTTP routes) | `67.55 kB` / `25.68 kB` | `256 kB` / `75 kB` |
| `lib/client.js` | Thin cold-boot shell (sidebar entry, main view, and lazy bridge) | `7.58 kB` / `3.07 kB` | `90 kB` / `28 kB` |
| `lib/client.studio.js` | Lazy-loaded Studio workspace (library, inline editor, settings, exporter) | `256.02 kB` / `90.11 kB` | `300 kB` / `96 kB` |

Run `npm run build && npm run check:bundle` to reproduce these measurements.

## Local Development and Verification

Requires Node.js `^22.18.0 || >=24.11.0`.

```bash
npm ci
npm run format
npm run lint
npm run typecheck
npm run build
npm run check:bundle
npm run check:host-api
npm test
```

Run the 23-case end-to-end suite against an isolated local DeepSeek Harness web instance:

```bash
node scripts/dev-env.mjs setup
npm run qa:e2e
```

## Documentation, Security, and License

- [Detailed Guide (English)](./docs/DETAIL.md) | [详细功能说明（简体中文）](./docs/DETAIL.zh.md) | [Traditional Chinese Guide](./docs/DETAIL.zh-TW.md)
- [Developer and Architecture Guide (English)](https://github.com/Geekhyt/dsh-card-studio/blob/main/docs/DEVELOPMENT.md) | [开发与架构文档（简体中文）](https://github.com/Geekhyt/dsh-card-studio/blob/main/docs/DEVELOPMENT.zh-CN.md) | [Architecture Decision Records (ADR)](https://github.com/Geekhyt/dsh-card-studio/tree/main/docs/adr)
- [Contributing](https://github.com/Geekhyt/dsh-card-studio/blob/main/CONTRIBUTING.md) | [Code of Conduct](https://github.com/Geekhyt/dsh-card-studio/blob/main/CODE_OF_CONDUCT.md) | [Security Policy](https://github.com/Geekhyt/dsh-card-studio/blob/main/SECURITY.md) | [Changelog](https://github.com/Geekhyt/dsh-card-studio/blob/main/CHANGELOG.md)
- Licensed under the [MIT License](./LICENSE). See [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md) for font and toolchain notices.
