# Contributing to `dsh-card-studio`

By participating in this project, you agree to follow our [Code of Conduct](./CODE_OF_CONDUCT.md). Before making structural changes, read [docs/DEVELOPMENT.md](./docs/DEVELOPMENT.md) ([简体中文](./docs/DEVELOPMENT.zh-CN.md)), [docs/adr/README.md](./docs/adr/README.md), and [AGENTS.md](./AGENTS.md).

## Architectural guardrails

Every pull request must pass `scripts/check-no-comments.mjs`, `scripts/check-invariants.mjs`, and `scripts/check-bundle-budget.mjs`.

1. **Zero code comments.** Keep `src/`, `build/`, `scripts/`, `tests/`, `tsdown.config.ts`, and `vitest.config.ts` free of comments, including `.css`, `.mts`, and `.cts` files (only `/* @__PURE__ */`, `/* #__PURE__ */`, `/* @__NO_SIDE_EFFECTS__ */`, and `/* #__NO_SIDE_EFFECTS__ */` are exempt). Record non-obvious architectural rationale in [docs/adr/](./docs/adr/README.md) instead of inline comments.
2. **Thin cold-boot shell.** Keep `lib/client.js` below `90 kB` raw and `28 kB` gzip, `lib/index.js` below `256 kB` raw and `75 kB` gzip, and `lib/client.studio.js` below `300 kB` raw and `96 kB` gzip. Never import `src/client/studio/*`, `src/client/api-client.ts`, or `zod` from cold-boot shell files.
3. **Pure shared domain.** Never import `react` or `react-dom`, and never reference `window`, `document`, or `localStorage` inside `src/shared/`.
4. **Light DOM, security sinks, and `@container` layout.** Use `@deepseek-ai/dsh-client-ui-primitives`, native HTML controls, CSS Modules, and `--dsw-alias-*` tokens. Do not add `attachShadow`, `<iframe>`, `dangerouslySetInnerHTML`, `eval`, `new Function`, `.innerHTML`, `.outerHTML`, `insertAdjacentHTML`, `document.write`, `react-aria-components`, or viewport `@media (max-width/min-width)` width queries in `src/client/**/*.css`.
5. **No `useEffect` outside `src/client/dom-hooks.ts`.** Derive state during render or subscribe with `useSyncExternalStore`. Keep imperative DOM bindings inside `src/client/dom-hooks.ts`, and use `StudioTopBar` and `selectBox` from `src/client/studio/ui-kit.tsx` inside Studio views.
6. **Locale parity.** Keep keys aligned across all 4 `locale/*.json` manifests (`zh-CN`, `zh-TW`, `zh`, `en`) and all 3 UI dictionaries (`zh-CN`, `zh-TW`, `en`) in `src/shared/i18n.ts`.

## Local development workflow (macOS, Linux, and Windows)

Requires Node.js `^22.18.0 || >=24.11.0` (`26.x` recommended, matching `.github/workflows/ci.yml`).

```bash
# 1. Install dependencies from the lockfile
npm ci

# 2. Run formatting, linting, invariants, typechecking, build, budgets, and tests
npm run format
npm run lint
npm run typecheck
npm run build
npm run check:bundle
npm test

# 3. Verify DSH Host API alignment when DeepSeek Harness is installed locally
npm run check:host-api

# 4. Run the isolated DeepSeek Harness web environment and 23-case live E2E suite
node scripts/dev-env.mjs setup
npm run qa:e2e
```

## Pull request checklist

- [ ] `npm run format` and `npm run lint` pass with 0 errors and 0 comments.
- [ ] `npm run typecheck` passes with 0 errors.
- [ ] `npm run build` and `npm run check:bundle` pass within every chunk budget.
- [ ] `npm test` passes, including regression tests for any bug fix or new behavior.
- [ ] `npm pack --dry-run --ignore-scripts` contains only the intended distribution files.
- [ ] `locale/zh-CN.json`, `locale/zh-TW.json`, `locale/zh.json`, `locale/en.json`, and `src/shared/i18n.ts` stay aligned.
- [ ] `README.md`, `README.en.md`, `docs/DETAIL.md`, `docs/DETAIL.zh.md`, and `docs/DETAIL.zh-TW.md` reflect user-visible changes, and any structural decision is documented in `docs/adr/`.
