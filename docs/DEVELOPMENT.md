# Developer and Architecture Guide (`dsh-card-studio`)

**English** | [简体中文](./DEVELOPMENT.zh-CN.md) | [ADRs](./adr/README.md) | [Back to README](../README.en.md)

This reference documents the three-chunk architecture, DeepSeek Harness (DSH) extension seams, Host HTTP route contract, local atomic persistence, repository layout, and local verification workflows for `dsh-card-studio@0.1.0`. Architectural rationale for non-obvious constraints lives in [docs/adr/README.md](./adr/README.md).

## 1. Three-chunk architecture and module boundaries

`dsh-card-studio` separates Node.js Host persistence (Cordis 4), pure shared domain logic (framework-free TypeScript), and the browser Studio UI (React 18, Light DOM) into three self-contained bundles with zero bundled third-party runtime npm dependencies:

```mermaid
flowchart TB
  subgraph HOST["Host Plugin · lib/index.js (Node.js / Cordis 4)"]
    ENTRY["src/index.ts · ctx.inject(['webServer', 'connection'])"]
    HTTP["src/host/http-routes.ts · Loopback + Origin + Auth + JSON/Binary Router"]
    STORE["src/host/store.ts + fs-security.ts · Containment + Magic Bytes + Atomic Writes"]
    DISK["Local Disk · <workspace>/cards/ or $DSH_HOME/card-studio/ (.bak recovery)"]
    ENTRY --> HTTP
    HTTP --> STORE
    STORE --> DISK
  end

  subgraph SHELL["Cold-Boot Shell · lib/client.js (7.58 kB raw)"]
    CENTRY["src/client/index.ts · slots + sessions workspace bridge"]
    SLOTS["DSH Slots · sidebar.panellist / main / settings.section"]
    LOADER["src/client/chunk-loader.ts · require.async('./client.studio.js')"]
    STYLE["src/client/style-lifecycle.ts · Reversible style[data-plugin] registry"]
    CENTRY --> SLOTS
    CENTRY --> STYLE
    SLOTS -->|"First panel or settings mount"| LOADER
  end

  subgraph STUDIO["Lazy Studio Chunk · lib/client.studio.js (256.02 kB raw)"]
    APP["StudioApp · HomeView / EditorView / EditorInspector / SettingsView"]
    HOOKS["src/client/dom-hooks.ts · Sole useEffect / ResizeObserver / DOM boundary"]
    SHARED["src/shared/* · schema / themes / fonts / markdown / paginator / qrcode / zip"]
    RENDER["CardRenderer.tsx · Single Light DOM renderer (stage + gallery + offscreen)"]
    EXPORT["exporter.ts · SVG foreignObject + active font/image inline -> Canvas PNG/JPG/WebP/ZIP"]
    API["src/client/api-client.ts · Same-origin fetch('/api/card-studio/*')"]
    APP --> HOOKS
    APP --> SHARED
    APP --> RENDER
    RENDER --> EXPORT
    APP --> API
  end

  LOADER --> APP
  API -->|"Authenticated loopback HTTP"| HTTP
```

| Artifact | Entry point | Responsibility | Measured (raw / gzip) | Budget (raw / gzip) |
| :--- | :--- | :--- | :--- | :--- |
| `lib/index.js` | `src/index.ts` | Cordis 4 Host plugin, atomic local store (`src/host/store.ts`), and authenticated HTTP routes (`src/host/http-routes.ts`) | `67.55 kB` / `25.68 kB` | `256 kB` / `75 kB` |
| `lib/client.js` | `src/client/index.ts` | Thin cold-boot shell registering `sidebar.panellist`, `main`, and `settings.section` slots with lazy Studio loader | `7.58 kB` / `3.07 kB` | `90 kB` / `28 kB` |
| `lib/client.studio.js` | `src/client/chunks/studio-chunk.ts` | Lazy-loaded Studio workspace (card library, inline editor, inspector, settings, renderer, exporter) | `256.02 kB` / `90.11 kB` | `300 kB` / `96 kB` |

Run `npm run build && npm run check:bundle` to regenerate and verify these bundle sizes.

Enforced boundary rules (checked by `scripts/check-invariants.mjs`, `biome.json`, and `build/preset.ts`):

- Cold-boot shell files (`src/client/index.ts`, `chunk-loader.ts`, `locale.ts`, `theme.ts`, `studio-bus.ts`, `style-lifecycle.ts`, `notify.ts`, `i18n.ts`, and `src/client/shell/*`) must never import `src/client/studio/*`, `src/client/api-client.ts`, or `zod`.
- `src/shared/` must remain pure and framework-free (no `react`, `react-dom`, `window.`, `document.`, or `localStorage`).
- `useEffect` and `useLayoutEffect` are restricted to `src/client/dom-hooks.ts`.
- React and DSH client modules are externalized via `build/web-platform.ts`. No third-party runtime npm packages are bundled.

## 2. DeepSeek Harness seams and theme contract

- **UI slots:** `sidebar.panellist`, `main`, and `settings.section`.
- **Injected client modules (`package.json` `dsh.client.inject`):** `@deepseek-ai/dsh-api-session-controller`, `@deepseek-ai/dsh-client-ui-slots`, `@deepseek-ai/dsh-client-ui-primitives`, and `@deepseek-ai/dsh-client-ui-layout`.
- **Platform externals (`build/web-platform.ts`):** `react`, `react/jsx-runtime`, `react-dom`, `react-dom/client`, `@deepseek-ai/cordis`, `@deepseek-ai/dsh-client-ui-slots`, and `@deepseek-ai/dsh-client-ui-primitives`.
- **Light DOM, security sinks, and `@container` layout:** `attachShadow`, `<iframe>`, `dangerouslySetInnerHTML`, `eval`, `new Function`, `.innerHTML`, `.outerHTML`, `insertAdjacentHTML`, `document.write`, `react-aria-components`, and viewport `@media (max-width/min-width)` width queries in `src/client/**/*.css` are forbidden. Layout responsiveness uses `container-type: inline-size` on `.root`, `.stagePane`, and `.inspectorPane` with `@container` breakpoints.
- **Theme sync:** Studio chrome uses `--dsw-alias-*`, `--dsw-radius-*`, and `--dsh-font-family-*` tokens with `color-scheme: light` and `dark` synced on `.root`, `.modalBody`, and `.shellStateBox`.

## 3. Host HTTP route contract

`src/index.ts` registers `createCardHttpHandler` from `src/host/http-routes.ts` under the Cordis `webServer` prefix `/api/card-studio`.

Every request must pass three guards before dispatch:

1. **Loopback socket check:** `req.socket.remoteAddress` must match `127.0.0.0/8`, `::ffff:127.0.0.0/8`, or `::1`, or the handler returns `403 Loopback access only`.
2. **Host, Origin, and Fetch Metadata check:** `Host` must match strict loopback (`127.0.0.1`, `localhost`, or `[::1]` with optional port), `Sec-Fetch-Site` must not be `cross-site`, and `Origin` must be empty (with `Sec-Fetch-Site` empty, `same-origin`, or `none`), `null` (with `same-origin` or `none`), a trusted Electron scheme (`dsh-app:`, `dsh:`, `app:`), or same-port HTTP/HTTPS loopback, or the handler returns `403 Origin not allowed`.
3. **Cordis connection auth:** `connection.requestRejection(req)` runs fail-closed. Missing `connection` service returns `401 Unauthorized`; explicit rejection returns `401` or `403`.

Request and response limits:

- JSON bodies are capped at `46 MiB` (`46 * 1024 * 1024` bytes, returning `413 BODY_TOO_LARGE`) with a `15 s` read timeout (`408 BODY_TIMEOUT`).
- JSON responses set `Cache-Control: no-store` and `X-Content-Type-Options: nosniff`.
- Binary responses set `ETag` (`304 Not Modified` on matching `If-None-Match`), `Cache-Control: private, max-age=3600`, `X-Content-Type-Options: nosniff`, and `Content-Security-Policy: default-src 'none'; sandbox`.
- Error status mapping: `400` (`BAD_JSON`, `INVALID_EXPORT_BUFFER`, `INVALID_PAGE_INDEX`, `UNSUPPORTED_FONT_FORMAT`, `INVALID_FONT_SIZE`, `INVALID_FONT_DATA`), `403` (`INVALID_WORKSPACE`, `READ_ONLY_WORKSPACE`, `INVALID_PATH`, `ACCESS_DENIED`), `408` (`BODY_TIMEOUT`), `409` (`MIGRATION_FAILED`), `413` (`BODY_TOO_LARGE`), `500` (unexpected server errors).

| Method | Path | Workspace handling | Payload cap and validation | Response |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/card-studio/health` | Optional `?workspace=<absPath>` | No body | `{ ok, readOnly, workspace }` |
| `GET` | `/api/card-studio/cards` | Optional `?workspace=<absPath>`, `?q=`, `?kind=` | No body; filters migrated cards sorted by `updatedAt` desc | `{ ok, cards, readOnly }` |
| `POST` | `/api/card-studio/cards` | `body.workspaceDir` or `?workspace=` | JSON `<= 46 MiB`; `{ card, workspaceDir? }` or raw card; validated via `migrateCardDocument` | `{ ok, card, path, relativePath, persisted, readOnly }` |
| `DELETE` | `/api/card-studio/cards` | Optional `?workspace=<absPath>`; requires `?id=<cardId>` | No body; returns `400` if `id` missing | `{ ok, deleted }` |
| `POST` | `/api/card-studio/cards/duplicate` | `body.workspaceDir` or `?workspace=` | JSON `{ id, workspaceDir?, locale? }`; `404` if card missing | `{ ok, card, path, relativePath, persisted, readOnly }` |
| `POST` | `/api/card-studio/assets` | `body.workspaceDir` or `?workspace=` | JSON `{ dataUrl, workspaceDir? }`; raster `png/jpeg/webp/gif`, magic-byte check, decoded `<= 8 MiB` | `{ ok, hash, fileName, urlPath }` |
| `GET` | `/api/card-studio/assets/:fileName` | Optional `?workspace=<absPath>` (checks workspace then global) | Filename matches `/^[a-zA-Z0-9_-]+\.(png\|jpe?g\|webp\|gif)$/i`; symlink rejected | `200` sandboxed binary or `304` (`ETag`) |
| `POST` | `/api/card-studio/export` | `body.workspaceDir` or `?workspace=` | JSON `{ title, pageIndex?, ext, base64Data, workspaceDir?, locale? }`; `ext` in `png\|jpg\|webp\|zip`, `pageIndex >= 0`, decoded `<= 32 MiB`, magic-byte check | `{ ok, path, relativePath, bytes }` |
| `GET` | `/api/card-studio/settings` | Optional `?workspace=<absPath>` (for `readOnly` probe) | Global `$DSH_HOME/card-studio/settings.json` | `{ ok, settings, readOnly }` |
| `POST` | `/api/card-studio/settings` | `body.workspaceDir` or `?workspace=` when `migrateCards: true` | JSON `{ settings, migrateCards?, workspaceDir? }` or raw settings; transactional rollback on migration failure (`409`) | `{ ok, settings }` |
| `GET` | `/api/card-studio/themes` | Global only | Reads validated `$DSH_HOME/card-studio/themes.json` | `{ ok, themes }` |
| `POST` | `/api/card-studio/themes` | Global only | JSON `{ theme }` or raw theme; `validateThemeJson`; rejects built-in theme ID shadow (`400`) | `{ ok, theme, themes }` |
| `DELETE` | `/api/card-studio/themes` | Global only; query `?id=<themeId>` | No body | `{ ok, themes }` |
| `GET` | `/api/card-studio/fonts` | Global only | Reads `$DSH_HOME/card-studio/fonts/index.json` with stat cache | `{ ok, fonts, totalBytes }` |
| `POST` | `/api/card-studio/fonts` | Global only | JSON `{ family, fileName, base64Data }`; `.ttf/.otf/.woff2`, decoded `<= 24 MiB`, magic-byte check (`wOF2`/SFNT/`OTTO`) | `{ ok, font, fonts, totalBytes }` |
| `DELETE` | `/api/card-studio/fonts` | Global only; `?id=<fontId>` or `?id=__all__` | No body | `{ ok, fonts, totalBytes }` |
| `GET` | `/api/card-studio/fonts/:fileName` | Global only | Filename matches `/^[a-zA-Z0-9_-]+\.(ttf\|otf\|woff2)$/i`; symlink rejected | `200` sandboxed binary or `304` (`ETag`) |

## 4. Shared domain, rendering, and local persistence

- **Shared domain (`src/shared/`):** Schema normalization (`schema.ts`), 48 built-in themes and worst-stop luminance contrast calculation (`themes.ts`, verified against `themes/catalog.json`), 8 SIL OFL 1.1 font pairings and 10 role-font stacks (`fonts.ts`), AST Markdown parser with HTML stripping (`markdown.ts`), horizontal and `vertical-rl` pagination (`paginator.ts`), multi-image layout math (`image-layout.ts`), lunar date formatting (`lunar.ts`), first-party ISO/IEC 18004 QR encoder (`qrcode.ts`), and PKZIP STORE writer (`zip.ts`).
- **Single Light DOM renderer and exporter:** `CardRenderer.tsx` renders stage previews, gallery tiles, library thumbnails, and offscreen `[data-fc-offscreen-stage]` nodes. `exporter.ts` clones the live DOM node, inlines same-origin `/api/card-studio/assets/*` images and only codepoint-matched WOFF2/TTF/OTF font faces, wraps the markup in `<svg><foreignObject>`, and rasterizes onto `<canvas>` (capped at `16,384 px` per side and `48M` total pixels) to emit PNG, JPG, WebP, or multi-page ZIP output.
- **Atomic local store (`src/host/store.ts` and `src/host/fs-security.ts`):** Supports workspace (`<workspace>/cards/`) and global (`$DSH_HOME/card-studio/cards/`) modes with transactional migration rollback, blocks system directories and sensitive dotfiles on POSIX and Windows, rejects symlinks and `..` traversal via `assertWithinRoot`, writes via temp-file `renameSync` with `.bak` recovery, and falls back to in-memory saves when read-only.

## 5. Key repository layout

| Path | Role |
| :--- | :--- |
| `src/index.ts` | Cordis 4 Host plugin entry registering `/api/card-studio` prefix routes with fail-closed `connection` auth |
| `src/host/` | `store.ts` (card/settings/theme/font/export persistence), `http-routes.ts` (loopback HTTP router), `fs-security.ts` (containment, symlink rejection, magic bytes, atomic writes, rollback) |
| `src/shared/` | Pure framework-free domain modules: `constants.ts`, `schema.ts`, `themes.ts`, `fonts.ts`, `templates.ts`, `markdown.ts`, `paginator.ts`, `image-layout.ts`, `lunar.ts`, `qrcode.ts`, `zip.ts`, `i18n.ts`, `shell-meta.ts` |
| `src/client/index.ts` | Thin cold-boot client entry mounting `sidebar.panellist`, `main`, and `settings.section` slots and subscribing to active session `workingDirectory` |
| `src/client/dom-hooks.ts` | Sole `useEffect` / `useLayoutEffect` boundary (ResizeObserver, abortable loads, debounced save, keyboard/paste listeners, font preloading, contenteditable sync) |
| `src/client/style-lifecycle.ts` | Reversible `style[data-plugin="dsh-card-studio"]` registry mounted and unmounted cleanly across plugin lifecycles |
| `src/client/shell/` | Cold-boot shell UI (`BrandIcon.tsx`, `LazyStudioMain.tsx`, `LazySettingsSection.tsx`, `Shell.module.css`) paired with shell modules (`chunk-loader.ts`, `locale.ts`, `theme.ts`, `studio-bus.ts`, `notify.ts`, `i18n.ts`) |
| `src/client/studio/` | Lazy Studio chunk (`StudioApp.tsx`, `HomeView.tsx`, `EditorView.tsx`, `EditorInspector.tsx`, `EditorExportModal.tsx`, `SettingsView.tsx`, `CardRenderer.tsx`, `exporter.ts`, `rich-editor.ts`, `font-loader.ts`, `image-upload.ts`, `ui-kit.tsx`, `Studio.module.css`, plus `card/`, `editor/`, `inspector/`, `styles/`), exported via `src/client/chunks/studio-chunk.ts` and backed by `src/client/api-client.ts` |
| `build/` | `preset.ts` (3-target `tsdown` build, LightningCSS module class minification, chunk wrapper, budget gates) and `web-platform.ts` (host external module list) |
| `scripts/` | Verification gates (`check-no-comments.mjs`, `check-invariants.mjs`, `check-bundle-budget.mjs`, `check-host-api.mjs`), isolated dev host (`dev-env.mjs`, `mock-llm.mjs`, `mock-overlay.yml`), and 23-case Chrome CDP E2E runner (`qa-e2e-bot.mjs`) |
| `locale/` | 4 DSH manifest locale files (`zh-CN.json`, `zh-TW.json`, `zh.json`, `en.json`) |
| `themes/` | Published theme catalog (`catalog.json`, parity-tested against `src/shared/themes.ts`) |
| `docs/adr/` | Architecture Decision Records (`README.md`, `ADR-0001` through `ADR-0004`) |
| `AGENTS.md` | Engineering rule-to-enforcement matrix, `@container` contract, 5-point visual geometry audit, and `.agents/skills/` inventory |

## 6. Local dev harness, E2E suite, and verification gates

Requires Node.js `^22.18.0 || >=24.11.0` (`26.x` recommended).

| Command | Checks |
| :--- | :--- |
| `npm run format` / `npx biome check .` | Biome formatting write (`--write`) and read-only format/lint check (2 spaces, 100 width, single quotes, no semicolons) |
| `npm run lint` | `biome check .` + `check:comments` (0-comment gate across code and CSS) + `check:invariants` (boundaries, zero `useEffect` outside `dom-hooks.ts`, Light DOM and security sinks, `@container` CSS rules, Studio UI kit, locale parity) |
| `npm run typecheck` | Strict `tsc --noEmit` with zero explicit `any` |
| `npm run build && npm run check:bundle` | `tsdown` 3-chunk build and `.bundle-budget.json` raw + gzip budget gate |
| `npm run check:host-api` | Verifies 4 client inject modules, 5 platform modules, 3 slots, 31 primitives, and `--dsw-*` CSS tokens against a local DeepSeek Harness `app.asar` (skips cleanly if not installed; pass `--strict` to require) |
| `npm test` | Vitest Node and Happy DOM test suites (230 tests across 12 test files) |
| `npm pack --dry-run --ignore-scripts` | Confirms the npm tarball contains the exact 19 distribution files |

### Isolated DeepSeek Harness web dev server and live E2E

Use `scripts/dev-env.mjs` to link your local build into an isolated `.dsh-dev` `DSH_HOME` directory without touching your personal Desktop profile:

```bash
# 1. Build and link the repo into .dsh-dev using the web profile
npm run build
node scripts/dev-env.mjs setup

# 2. Launch the isolated DSH Web host (http://127.0.0.1:18995) + local Mock LLM (127.0.0.1:18996)
node scripts/dev-env.mjs serve
```

Override defaults with `DSH_DEV_PORT`, `MOCK_LLM_PORT`, `DSH_DEV_CWD`, or `DSH_BIN` when needed.

Run the 23-case headless Chrome CDP E2E suite against the isolated DSH web server:

```bash
npm run qa:e2e
```

`scripts/qa-e2e-bot.mjs` boots its own isolated workspace and DSH web instance on ephemeral ports, audits geometry across Light and Dark modes plus narrow viewports, verifies file exports and live `settings.section` sync, and writes `e2e-results.json`, `e2e-rects.json`, and screenshots to `reports/live-qa/` (override via `--out-dir=<path>`).

For the full design rationale behind these constraints, see [docs/adr/README.md](./adr/README.md).
