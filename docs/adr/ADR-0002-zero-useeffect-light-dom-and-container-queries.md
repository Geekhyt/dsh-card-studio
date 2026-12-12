# ADR-0002: Zero `useEffect` outside `dom-hooks.ts`, Light DOM, and `@container` layout

- **Status:** Accepted
- **Scope:** `src/client/dom-hooks.ts`, `src/client/style-lifecycle.ts`, `src/client/studio/ui-kit.tsx`, `src/client/studio/Studio.module.css`, `src/client/studio/styles/*.css`, `src/client/shell/Shell.module.css`, `biome.json`

## Context

DeepSeek Harness renders plugin views inside resizable split panes, sidebars, and embedded settings dialogs that switch dynamically between Light and Dark themes. Scattered `useEffect` hooks across UI components cause stale state mirroring, double renders, leaked DOM listeners, and race conditions during workspace switches.

Shadow DOM or `<iframe>` isolation would break `--dsw-alias-*` CSS variable inheritance, host focus management, and keyboard shortcuts. Viewport `@media (max-width/min-width)` breakpoints fail when a `1360px` desktop window hosts a narrow plugin pane or settings section.

## Decision

1. **Restrict all `useEffect` and `useLayoutEffect` calls to `src/client/dom-hooks.ts`.**
   - Compute derived values (such as `autoFitScale`, `galleryScale`, and resolved canvas dimensions) directly during render.
   - Subscribe to external host and store state via `useSyncExternalStore` (`chunk-loader.ts`, `theme.ts`, `locale.ts`, `studio-bus.ts`).
   - Route imperative browser work through named hooks in `src/client/dom-hooks.ts`: `useAbortableLoad` (replacing the removed `useMountTask` escape hatch), `useElementSize`, `useElementLayoutHeight`, `useDebouncedCallback`, `useWindowKeydown`, `useWindowPaste`, `useDocumentSelectionChange`, font preloading hooks, and contenteditable sync hooks.
   - Bail out inside `ResizeObserver` state setters when rounded width and height are unchanged to avoid redundant renders.

2. **Render exclusively in Light DOM with reversible CSS lifecycle management.**
   - Ban `attachShadow`, `<iframe>`, `dangerouslySetInnerHTML`, `eval`, `new Function`, `.innerHTML`, `.outerHTML`, `insertAdjacentHTML`, `document.write`, and `react-aria-components`.
   - Register inline `<style data-plugin="dsh-card-studio">` sheets in `globalThis['__dshPluginCss__:dsh-card-studio']` via `build/preset.ts` and manage mount and teardown in `src/client/style-lifecycle.ts` inside `ctx.effect` so disabling or hot-reloading the plugin leaves zero orphan `<style>` tags.
   - Route Studio header bars and native dropdowns through `StudioTopBar` and `selectBox` in `src/client/studio/ui-kit.tsx` so window drag clearance (`--dsh-frame-leading-clearance`), theme tokens, and `:focus-visible` rings stay uniform.

3. **Use `@container` width queries and explicit `color-scheme` sync.**
   - Declare `container-type: inline-size` on `.root`, `.stagePane`, and `.inspectorPane`, and adapt toolbar, footer, and inspector layouts with `@container` breakpoints rather than viewport `@media (max-width/min-width)`.
   - Preserve `@media (prefers-reduced-motion: reduce)` for motion accessibility.
   - Set `color-scheme: light` on `.root`, `.modalBody`, and `.shellStateBox`, switching to `color-scheme: dark` under `[data-fc-dark="true"]` (for Studio surfaces) and `:global([data-ds-dark-theme])`, `:global(.dark)`, and `:global([data-theme="dark"])` (for `.shellStateBox`) so `light-dark()` fallbacks, native `<select>`, `<input type="color">`, and scrollbars track the active host theme.

## Consequences

- Every browser side effect has one auditable location in `src/client/dom-hooks.ts`, simplifying listener cleanup and abort-signal review.
- Studio chrome inherits DSH Light and Dark tokens and adapts accurately to container width inside split panes, sidebars, and embedded settings without viewport coupling.
- Adding a new DOM subscription requires exporting a focused, cleanup-safe hook from `src/client/dom-hooks.ts` rather than placing an ad-hoc `useEffect` in a view component.
- Raw `<header>` or `<select>` elements inside `src/client/studio/*.tsx` fail lint until routed through `src/client/studio/ui-kit.tsx`.

## Enforcement

- `biome.json` bans `useEffect`, `useLayoutEffect`, and `react-aria-components` via `noRestrictedImports` across `src/**/*.tsx` and shell files.
- `scripts/check-invariants.mjs` enforces `[no-use-effect-outside-dom-hooks]`, `[no-use-mount-task]`, `[studio-ui-kit-select]`, `[studio-ui-kit-topbar]`, `[no-react-aria]`, `[light-dom-only]` (including `dangerouslySetInnerHTML`, `attachShadow`, `<iframe>`, `eval`, `Function`, `innerHTML`/`outerHTML`, `insertAdjacentHTML`, `document.write`), and `@container` / `color-scheme` / CSS Module checks.
- `tests/react-best-practices.spec.ts` parses CSS rules to verify `container-type: inline-size`, zero `@media` width queries, `color-scheme` parity, `prefers-reduced-motion`, `:focus-visible`, and two-axis fit scale math.
- `npm run check:host-api` verifies all 3 slots, 31 primitives, and `--dsw-*` CSS tokens against local `DeepSeek Harness` `app.asar`.
