# Changelog

All notable changes to `dsh-card-studio` are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.1] - 2026-12-29

### Fixed

- **DeepSeek Harness 0.4 Host HTTP authentication**: Register `/api/card-studio` with `auth: 'required'` and authorize incoming requests from the `webServer`-supplied `peer` (requiring `principal.kind === 'owner'`), falling back to `connection.admit` and legacy `connection.requestRejection` (`>=0.2.2-0`) while staying fail-closed (`401` / `403` / `503`).
- **Narrow Web drawer top bar alignment**: Reset `.topBar` left padding to `14px` under non-macOS `[data-sidebar-drawer]` frames where DeepSeek Harness `0.4` already offsets `.mainPanel[data-global-panel]` below the floating drawer button.
- **Primitive IDs and tabpanel semantics**: Scope each `SegmentedControl` instance with a unique React `useId()` suffix to prevent DOM ID collisions when standalone and native DSH settings mount together, bind `EditorInspector` with `role="tabpanel"` and `aria-labelledby`, and align `TagProps` and `ModalProps` types with DSH `0.4`.

### Changed

- **Host API verification gate (`check:host-api`)**: Parse `app.asar` headers directly to inspect package files, fail closed on corrupt `.asar` archives, and verify Host webserver/connection auth contracts alongside client `sessions` workspace contracts (`retainedBy`, `mainView`, `workingDirectory`).

## [0.1.0] - 2026-12-12

### Added

- **Standalone Local Card Studio for DeepSeek Harness**:
  - Mounts via official DSH seams (`sidebar.panellist`, `main`, and `settings.section`) with zero chat message injection or Agent tool intrusion.
  - Reuses `@deepseek-ai/dsh-client-ui-primitives` and `--dsw-alias-*` Light/Dark semantic tokens across studio chrome with container-query (`@container`) responsive layouts.
  - Ships a 3-chunk architecture: `lib/index.js` (Host local store and HTTP routes), `lib/client.js` (thin cold-boot shell), and `lib/client.studio.js` (lazy-loaded Studio workspace).
- **Direct Inline Editor, Templates, Themes, and Typography**:
  - Minimalist card library above the fold, click-to-edit WYSIWYG canvas, docked formatting bar (`Heading`, `Bold`, `Italic`, `Highlight`, `Quote`, `List`, `Split Page`), and collapsible left/right-dockable 296px inspector (`Footnote`, `Backdrop`, `Layout`, `Type`).
  - **7 templates**: Note, Quote, Article, Q&A, List, Cover, and Post.
  - **48 built-in themes** across 5 families (Daylight, Neon, Ink, Traditional Solids, Paper Textures), plus a **custom 2–3 stop linear gradient builder** (midpoint add/remove, reverse, `0–355°` angle with `45°/90°/135°/180°` presets, save to custom themes), custom solid HEX picker with 6 recent colors, and local photo backdrop with blur/dim controls.
  - **8 SIL OFL 1.1 open-source font pairings** (`LXGW WenKai`, `Noto Serif SC`, `Inter + Noto Sans SC`, `Smiley Sans Oblique`, `Zhuque Fangsong`, `Chill Round`, `LXGW Marker Gothic`, `Yozai`), 10 built-in role-font overrides (title, body), and local TTF/OTF/WOFF2 font import.
  - **6 highlight marker presets** plus custom highlight color, multi-image grid layout controls, horizontal and vertical (`vertical-rl`) writing modes, and `---page---` pagination with multi-page horizontal gallery overview.
- **Custom Footnotes, 8+1 Canvas Sizes, and 3x Export**:
  - Per-card editable avatar (`image` / `text` / `emoji` / `none`), shape (`circle` / `rounded` / `square`), author name, subtitle/handle, custom footnote text, 5 timestamp formats (date+time, short date, full date, Chinese lunar date, off) plus custom locked date text, ISO/IEC 18004 vector QR code with caption, and multi-brand preset management.
  - **8+1 canvas sizes**: `3:4`, `1:1`, `9:16`, `16:9`, `auto` long card, `2.35:1`, `4:5`, `5:4`, and custom pixels (`240–4096 px`, swap orientation, lock ratio, up to 6 saved presets).
  - **WYSIWYG export**: PNG, JPG, and WebP at `1x` / `2x` / `3x` or exact custom pixel dimensions, multi-page PKZIP archive download, clipboard copy, and direct workspace save to `cards/exports/` with zero-padded page numbering.
- **Reliable Local Storage & Internationalization**:
  - Atomic JSON writes with `.bak` corruption recovery, workspace vs global storage migration, and full `zh-CN`, `zh-TW`, and `en` localization.
- **Open-Source Engineering Gates & CI**:
  - Automated Biome checking/formatting, zero-comment ratchet, architectural invariants, bundle budgets, Host API verification, Vitest suite (`230` tests across `12` files), live DeepSeek Harness E2E suite (`23/23`), and GitHub Actions CI/Release workflows.
