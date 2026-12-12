# ADR-0001: Three-chunk cold-boot split and zero runtime npm dependencies

- **Status:** Accepted
- **Scope:** `build/preset.ts`, `build/web-platform.ts`, `tsdown.config.ts`, `.bundle-budget.json`, `src/client/index.ts`, `src/client/chunk-loader.ts`, `src/client/chunks/studio-chunk.ts`, `src/shared/shell-meta.ts`

## Context

DeepSeek Harness loads a plugin's browser entry (`lib/client.js`) during host startup, even when the user never opens Card Studio. Bundling the card editor, 48 themes, Markdown parser, QR encoder, ZIP writer, and exporter into `lib/client.js` would add startup parse and memory overhead to every session.

DeepSeek Harness also expects each browser bundle to register via `window.__ModuleLoader__.load`, forbids cross-chunk relative `require` calls outside `require.async`, and exposes shared React and Cordis modules from its frozen host module table. Pulling third-party runtime npm packages into `lib/` would inflate bundle size, widen supply-chain exposure, and risk duplicate React or schema copies.

## Decision

1. **Split build output into three self-contained chunks.**
   - `lib/index.js` (`src/index.ts`): Node.js ESM Cordis 4 Host plugin for HTTP routing and local persistence. Measured at `67.55 kB` raw and `25.68 kB` gzip against a `256 kB` raw and `75 kB` gzip budget.
   - `lib/client.js` (`src/client/index.ts`): Cold-boot browser shell that registers `sidebar.panellist`, `main`, and `settings.section` slots, subscribes to active session `workingDirectory`, and manages reversible plugin CSS sheets. Measured at `7.58 kB` raw and `3.07 kB` gzip against a `90 kB` raw and `28 kB` gzip budget.
   - `lib/client.studio.js` (`src/client/chunks/studio-chunk.ts`): Lazy-loaded Studio workspace containing `StudioApp`, `EmbeddedSettingsSection`, `CardRenderer`, `exporter`, and `api-client`. Measured at `256.02 kB` raw and `90.11 kB` gzip against a `300 kB` raw and `96 kB` gzip budget.

2. **Isolate shell strings and bridge state from Studio modules.**
   - Keep the 4 shell UI strings (`panelLabel`, `loadingStudio`, `loadFailed`, `retry`) in `src/shared/shell-meta.ts` so `lib/client.js` never pulls `src/shared/i18n.ts` or `src/shared/schema.ts`.
   - Load `lib/client.studio.js` on demand through `src/client/chunk-loader.ts`. Under bundled builds (`__DSH_BUNDLED_CLIENT__ === true`), it calls `require.async('./client.studio.js')`; under Vitest and Node tests, it falls back to dynamic `import('./chunks/studio-chunk.ts')`.
   - On load failure, `chunk-loader.ts` clears `inflight` and records the error snapshot so `retryStudioChunk()` can recover without restarting the host.
   - After writing `lib/client.studio.js`, `build/preset.ts` updates `lib/client.js` `mtime` via `utimes` so DSH hot-reload watchers detect sub-chunk rebuilds.

3. **Externalize host modules and ship zero third-party runtime npm dependencies.**
   - `build/web-platform.ts` externalizes `react`, `react/jsx-runtime`, `react-dom`, `react-dom/client`, `@deepseek-ai/cordis`, `@deepseek-ai/dsh-client-ui-slots`, and `@deepseek-ai/dsh-client-ui-primitives`.
   - `build/preset.ts` stubs Node built-ins in browser chunks, rejects any non-platform `@deepseek-ai/*` import or `react-aria-components` import at bundle time, and inlines LightningCSS-minified CSS Modules with short class names (`fc_<hash><id>`) directly into JS call sites.
   - `package.json` declares zero runtime `dependencies`. Markdown parsing, QR encoding, ZIP archiving, lunar calendar conversion, and schema normalization are first-party TypeScript under `src/shared/`.

## Consequences

- Host startup loads only `7.58 kB` (`3.07 kB` gzip) of client JavaScript until the user opens **Card Studio** or **Settings**.
- Opening Card Studio for the first time triggers one local async fetch for `lib/client.studio.js`, covered by the loading and retry states in `LazyStudioMain.tsx` and `LazySettingsSection.tsx`.
- Any new shell helper must stay in the allowlisted shell module set and must never import `src/client/studio/*`, `src/client/api-client.ts`, or `zod`.
- Published npm tarballs contain 19 distribution files (`npm pack --dry-run --ignore-scripts`) with zero third-party runtime packages to audit.

## Enforcement

- `build/preset.ts` fails production builds (`assertChunkBudget`) when any chunk exceeds `.bundle-budget.json` or when `lib/client.js` reaches `100 kB` raw.
- `npm run check:bundle` (`scripts/check-bundle-budget.mjs`) verifies all three chunks against `.bundle-budget.json` at gzip level 9.
- `npm run check:invariants` (`scripts/check-invariants.mjs`) enforces `[shell-studio-boundary]`, `[shell-api-client-boundary]`, `[shell-zod-boundary]`, and `[no-react-aria]`.
- `biome.json` restricts `zod` and `react-aria-components` imports in `src/client/shell/**` and `src/client/index.ts`.
- `tests/invariants-and-bundle.spec.ts` exercises runtime and type-only boundary checks across all cold-boot shell files and verifies that all budget scripts exit `0`.
