![Card Studio editor preview](../assets/screenshots/hero-editor-light.png)

`dsh-card-studio` (Card Studio) is a standalone local card studio for DeepSeek Harness. It reuses native host primitives and Light/Dark tokens with zero chat intrusion and zero Agent tools, turning notes and prose into share-ready editorial cards stored strictly on disk.

**How to open:** Click **Card Studio** in the left sidebar after enabling the plugin. Cards and assets save to `<workspace>/cards/` in workspace mode or `$DSH_HOME/card-studio/cards/` in global mode, configurable in **Settings**.

## Highlights

- **Standalone local container (zero chat coupling)**: Mounts only via `sidebar.panellist`, `main`, and `settings.section`.
- **DSH-native chrome**: Verifies 31 `@deepseek-ai/dsh-client-ui-primitives` host exports and adopts `--dsw-alias-*` Light/Dark tokens so studio chrome tracks host themes automatically.
- **Minimalist library and inline WYSIWYG editor**: Direct click-to-edit canvas with docked formatting bar, auto-fit stage, multi-page horizontal gallery toggle, and a collapsible 296px left/right inspector.
- **Customizable footnotes (zero watermarks)**: Per-card live editing for avatar (`image`, `text`, `emoji`, `none`), shape (`circle`, `rounded`, `square`), author name, subtitle, custom footnote text, 5 timestamp formats (date+time, short date, full date, Chinese lunar date, off) plus custom locked date text, personal QR code with caption, and one-click "Set Default" brand presets.
- **48 built-in themes and custom backdrops**: Daylight, Neon, Ink, Traditional Solids, and Paper Textures; custom 2–3 stop linear gradient builder with saved custom themes; custom solid HEX picker with 6 recent swatches; local photo backdrop with blur and dim sliders.
- **7 templates, 8 open-source font pairings, and 8+1 sizes**: Note, Quote, Article, Q&A, List, Cover, and Post; 8 SIL OFL 1.1 pairings with 10 built-in title and body role overrides, local TTF/OTF/WOFF2 font import, horizontal and vertical (`vertical-rl`) writing modes, 6 highlight presets, and multi-image grids.
- **Smart auto-pagination and 3x WYSIWYG export**: Paragraph-aware pagination, 1x / 2x / 3x PNG, JPG, and WebP export, exact custom pixel sizes (`240–4096 px`), multi-page ZIP archives, clipboard copy, and direct workspace export to `cards/exports/`.

## Feature Summary

| Area | Built-in specifications |
| :--- | :--- |
| **7 templates** | Note (`note`), Quote (`quote`), Article (`article`), Q&A (`qa`), List (`list`), Cover (`cover`), Post (`post`) |
| **Backdrops** | 48 built-in themes across 5 families + custom 2–3 stop linear gradients + custom solid HEX + local photo backdrop |
| **Typography** | 8 SIL OFL 1.1 pairings (`LXGW WenKai`, `Noto Serif SC`, `Inter + Noto Sans SC`, `Smiley Sans Oblique`, `Zhuque Fangsong`, `Chill Round`, `LXGW Marker Gothic`, `Yozai`) + 10 role overrides + local fonts |
| **8+1 canvas sizes** | `3:4`, `1:1`, `9:16`, `16:9`, `auto` long card, `2.35:1`, `4:5`, `5:4`, and custom pixels (`240–4096 px`, up to 6 saved presets) |
| **Shortcuts** | `Cmd+Z` / `Shift+Cmd+Z` undo/redo, `Cmd+E` open export modal, `Cmd+\` collapse inspector, `Cmd+B` / `Cmd+I` / `Shift+Cmd+H` inline bold/italic/highlight, `ArrowLeft` / `ArrowRight` switch pages |

- **Repository and documentation**: [github.com/Geekhyt/dsh-card-studio](https://github.com/Geekhyt/dsh-card-studio)
