# Agent Engineering Guide (`dsh-card-studio`)

`dsh-card-studio` (**方寸卡片**) uses a three-chunk architecture for DeepSeek Harness (`>=0.2.2-0`) plugins: a Host store and HTTP plugin (`lib/index.js`), a thin cold-boot shell (`lib/client.js`), a lazy-loaded editorial Studio (`lib/client.studio.js`), pure framework-free shared domain logic (`src/shared/`), and Light DOM integration with DSH theme tokens. Architectural rationale lives in [docs/adr/README.md](./docs/adr/README.md).

## Rule-to-enforcement matrix

Every engineering invariant is enforced in local gates and CI:

| Invariant | Requirement | Automated gate |
|---|---|---|
| **Zero comments** | 0 comments across `src/`, `tests/`, `scripts/`, `build/`, `tsdown.config.ts`, and `vitest.config.ts`, including `.css`, `.mts`, and `.cts` files (only `/* @__PURE__ */`, `/* #__PURE__ */`, `/* @__NO_SIDE_EFFECTS__ */`, and `/* #__NO_SIDE_EFFECTS__ */` are exempt). | `npm run check:comments` (`.comment-ratchet.json` = `0`) |
| **No `useEffect` outside DOM hooks** | Zero `useEffect` or `useLayoutEffect` anywhere in `src/**/*.{ts,tsx}` except `src/client/dom-hooks.ts`. Derive state in render or subscribe via `useSyncExternalStore`. | `npm run check:invariants` + Biome `noRestrictedImports` (`src/**/*.tsx` & shell) + `tests/react-best-practices.spec.ts` |
| **Studio UI kit and shell boundaries** | Enforces `no-use-mount-task`, `studio-ui-kit-select` (use `selectBox` from `ui-kit.tsx`), `studio-ui-kit-topbar` (use `StudioTopBar` from `ui-kit.tsx`), `shell-studio-boundary`, `shell-api-client-boundary`, and `shell-zod-boundary`. | `npm run check:invariants` + Biome (`zod` & `react-aria-components` in shell) |
| **Zero `any` types** | Strict TypeScript and zero explicit `any`. | `npm run typecheck` + Biome `noExplicitAny: error` |
| **No `react-aria-components`** | Use `@deepseek-ai/dsh-client-ui-primitives` and native HTML elements. | `npm run check:invariants` + `build/preset.ts` |
| **Light DOM and security sinks** | No `attachShadow`, `<iframe>`, `dangerouslySetInnerHTML`, `eval`, `new Function`, `.innerHTML`, `.outerHTML`, `insertAdjacentHTML`, or `document.write`. | `npm run check:invariants` |
| **`@container` width queries and CSS integrity** | No viewport `@media (max-width/min-width)` width queries in `src/client/**/*.css`, no `@container` self-queries, no shadowed `@container` declarations, explicit Light and Dark `color-scheme` for `light-dark()`, and verified CSS Module keys. | `npm run check:invariants` + `tests/react-best-practices.spec.ts` |
| **Pure shared boundary** | Zero `react`, `react-dom`, `window.`, `document.`, `localStorage`, or `sessionStorage` in `src/shared/`. | `npm run check:invariants` + Biome `noRestrictedImports` (`react`/`react-dom`) |
| **Cold-boot shell split and bundle budgets** | `lib/index.js < 256 kB raw / < 75 kB gz`, `lib/client.js < 90 kB raw / < 28 kB gz`, `lib/client.studio.js < 300 kB raw / < 96 kB gz`; shell never imports `src/client/studio/*`, `api-client.ts`, or `zod`. | `npm run check:bundle` + `build/preset.ts` + `npm run check:invariants` |
| **Cordis 4 strict `inject`** | Never read undeclared service properties on `ctx` outside `export const inject = [...]` or `ctx.inject(['svc'], ...)`. | Code review + `tests/host-tools-and-http.spec.ts` |
| **Lossless HTTP JSON and atomic persistence** | Every Host HTTP route response serializes cleanly as JSON. Store writes use atomic temp-file replacement with `.bak` recovery, magic-byte checks, and workspace path containment. | `tests/host-tools-and-http.spec.ts` |
| **Official DSH Host API gate** | Verify `4` client inject modules, `5` platform modules, `3` slots, `31` primitives, and all `--dsw-*` CSS tokens against local `DeepSeek Harness.app/Contents/Resources/app.asar`. | `npm run check:host-api` |
| **Locale, icon, and screenshot parity** | 100% key parity across all 4 `locale/*.json` manifests (`zh-CN`, `zh-TW`, `zh`, `en`) and 3-locale `src/shared/i18n.ts`, DSH icon spec compliance, and `screenshots.json` parity in both READMEs. | `npm run check:invariants` + `tests/invariants-and-bundle.spec.ts` |

## `@container` layout and theme contract

- Mount `.root`, `.stagePane`, and `.inspectorPane` with `container-type: inline-size` so panels and the bottom canvas dock adapt inside split panes, sidebars, and embedded settings without viewport `@media` width breakpoints.
- `@media (prefers-reduced-motion: reduce)` is permitted for user motion preferences. Viewport width queries (`max-width` or `min-width`) are forbidden in `src/client/**/*.css`.
- Sync `color-scheme: light` on `.root` and `color-scheme: dark` on `.root[data-fc-dark="true"]` and `.modalBody[data-fc-dark="true"]` so native `<select>`, `<input type="number">`, `<input type="color">`, `light-dark()`, and scrollbars match DSH Dark and Light themes.
- Adopt DSH design tokens (`--dsw-alias-*`, `--dsw-radius-*`, `--dsh-font-family-*`) with explicit Light and Dark fallbacks.
- Measure `[data-fc-stage-canvas]` width and height via `useElementSize` and compute two-axis fit scales in render via `computeStageFitScale` and `computeGalleryFitScale` (`src/shared/constants.ts`) so portrait (`9:16`, `3:4`, tall custom) and landscape (`16:9`, `2.35:1`) cards fit without overflowing.

## 5-point visual geometry audit

Before shipping UI or CSS changes, verify all 5 points (detailed in `.agents/skills/dsh-card-visual-qa/SKILL.md`):

1. **Two-axis card fit.** Fixed-height presets (`9:16`, `3:4`, `16:9`, `2.35:1`, `5:4`, tall custom `1242x2690`) fit inside `[data-fc-stage-canvas]` on both width and height at `100%` zoom. `auto` fits width and scrolls cleanly from the top (`margin: auto`).
2. **Zero horizontal overflow.** `scrollWidth <= innerWidth + 4` across desktop, laptop, and `<720px` stacked narrow viewports.
3. **Zero vertical button text wrap.** Toolbar, footer, and inspector action buttons remain single-line (`white-space: nowrap; flex-shrink: 0;`).
4. **Zero control overlap and single canonical export.** Clean `52px` macOS and DSH draggable top titlebar (`.topBar` with `--dsh-frame-leading-clearance`, `-webkit-app-region: drag`, and `no-drag` on interactive controls; navigation, title, save status, and page count badge on the leading side, and inspector dock and collapse actions plus the relocated Export button only when the inspector is collapsed on the trailing side in Editor), `48px` bottom canvas toolbar dock (`.stageFooter` inside `.stagePane` with Undo and Redo on the left, dedicated `[data-fc-page-dock]` multi-page switcher and gallery toggle or clickable size chip in the center without duplicating inspector size presets, and zoom on the right with zero overlap), floating left and right stage carousel arrows on multi-page cards, and one `[data-fc-open-export]` CTA visible at a time (in `.inspectorFoot` when expanded, or `.topBar` trailing when collapsed).
5. **Dark and Light dual-theme parity.** Legible contrast and native control styling in both Light and Dark DSH themes.

## React rendering and bundle best practices

Apply these rules when editing `.tsx` or client modules:

- **Derive state in render, not effects.** Never mirror props or state with `useEffect`.
- **Avoid `useMemo` on simple primitives.** Compute scalar values like `autoFitScale` and `galleryScale` directly in render.
- **Avoid redundant state updates.** Bail out when `ResizeObserver` dimensions are unchanged.
- **Hoist static JSX and SVG icons.** Keep static icons as module-level constants.
- **Explicit ternary rendering.** Use `cond ? <Node /> : null`, never `count && <Node />`.
- **Dynamic studio chunk split.** Keep heavy editor, exporter, and paginator modules strictly behind `lib/client.studio.js`.

## Project-local `.agents/skills/` inventory

Project-local agent skills live under `.agents/skills/` (excluded from Git and npm publish `files` in `package.json`):

| Skill | Path | Purpose |
|---|---|---|
| `delete-comment` | `.agents/skills/delete-comment/SKILL.md` | Zero-comment enforcement workflow and replacement patterns. |
| `dsh-card-visual-qa` | `.agents/skills/dsh-card-visual-qa/SKILL.md` | 5-point DOM geometry audit and live real-DSH CDP visual QA protocol. |
| `vercel-react-best-practices` | `.agents/skills/vercel-react-best-practices/SKILL.md` | React rendering, state derivation, and bundle optimization guidelines. |

## Architecture decision records

See [docs/adr/README.md](./docs/adr/README.md) for the index of ADRs covering the three-chunk cold-boot split, zero-`useEffect` Light DOM and `@container` layout, single-DOM SVG raster export, and Host HTTP and atomic local store security.

## Verification commands

```bash
npm run format
npm run lint
npm run typecheck
npm run build
npm run check:bundle
npm run check:host-api
npm test
npm run qa:e2e
```
