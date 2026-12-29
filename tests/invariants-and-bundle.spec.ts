import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  evaluateBundleBudgets,
  HARD_MAX_CLIENT_RAW_BYTES,
  loadBundleBudget,
  measureBufferBytes,
  ratchetBundleBudgets,
} from '../scripts/check-bundle-budget.mjs'
import { checkHostApiArchive } from '../scripts/check-host-api.mjs'
import {
  checkCssInvariants,
  checkCssModuleKeys,
  checkLocaleParity,
  checkSourceInvariants,
  checkWorkspaceInvariants,
  readExpandedCss,
} from '../scripts/check-invariants.mjs'
import {
  evaluateRatchet,
  formatRatchet,
  isAllowedDirective,
  loadRatchet,
  scanCssComments,
  scanSourceComments,
  scanWorkspaceComments,
} from '../scripts/check-no-comments.mjs'
import { MESSAGES } from '../src/shared/i18n.ts'

const ROOT = resolve(import.meta.dirname, '..')

function collectClientTsFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...collectClientTsFiles(full))
    else if (full.endsWith('.ts') || full.endsWith('.tsx')) out.push(full)
  }
  return out
}

describe('engineering invariants, locale parity, and bundle budgets', () => {
  it('maintains 100% key parity across zh-CN, zh-TW, and en UI dictionaries', () => {
    const zhKeys = Object.keys(MESSAGES['zh-CN']).sort()
    const twKeys = Object.keys(MESSAGES['zh-TW']).sort()
    const enKeys = Object.keys(MESSAGES.en).sort()
    expect(twKeys).toEqual(zhKeys)
    expect(enKeys).toEqual(zhKeys)
    expect(MESSAGES['zh-TW'].confirm).toBe('確定')
    expect(MESSAGES['zh-CN'].qaQ).toBe('问')
    expect(MESSAGES['zh-TW'].qaQ).toBe('問')
    expect(MESSAGES.en.qaQ).toBe('Q')
    expect(MESSAGES['zh-CN'].qaA).toBe('答')
    expect(MESSAGES['zh-TW'].qaA).toBe('答')
    expect(MESSAGES.en.qaA).toBe('A')
    expect(MESSAGES['zh-CN'].autoHeight).toBe('自适应')
    expect(MESSAGES['zh-TW'].autoHeight).toBe('自適應')
    expect(MESSAGES.en.autoHeight).toBe('auto')
    expect(MESSAGES['zh-CN'].untitledCard).toBe('未命名卡片')
    expect(MESSAGES.en.untitledCard).toBe('Untitled Card')
    expect(MESSAGES['zh-CN'].customFontFallback).toBe('自定义字体')
    expect(MESSAGES['zh-TW'].customFontFallback).toBe('自訂字體')
    expect(MESSAGES.en.customFontFallback).toBe('Custom Font')
    expect(MESSAGES['zh-CN'].qrCodeAriaLabel).toBe('二维码')
    expect(MESSAGES['zh-TW'].qrCodeAriaLabel).toBe('二維碼')
    expect(MESSAGES.en.qrCodeAriaLabel).toBe('QR Code')
    expect(MESSAGES['zh-CN'].inspectorTabsLabel).toBe('属性面板')
    expect(MESSAGES['zh-TW'].inspectorTabsLabel).toBe('屬性面板')
    expect(MESSAGES.en.inspectorTabsLabel).toBe('Inspector Tabs')
    expect(MESSAGES['zh-CN'].exportCopyPath).toBe('复制路径')
    expect(MESSAGES['zh-TW'].exportCopyPath).toBe('複製路徑')
    expect(MESSAGES.en.exportCopyPath).toBe('Copy Path')
    expect(MESSAGES['zh-CN'].exportPathCopied).toBe('已复制路径')
    expect(MESSAGES['zh-TW'].exportPathCopied).toBe('已複製路徑')
    expect(MESSAGES.en.exportPathCopied).toBe('Path Copied')
    expect(MESSAGES['zh-CN'].exportPathCopyFailed).toBe('复制路径失败')
    expect(MESSAGES['zh-TW'].exportPathCopyFailed).toBe('複製路徑失敗')
    expect(MESSAGES.en.exportPathCopyFailed).toBe('Copy Path Failed')
    expect(MESSAGES['zh-CN'].defaultBrandName).toBe('默认名片')
    expect(MESSAGES['zh-TW'].defaultBrandName).toBe('預設名片')
    expect(MESSAGES.en.defaultBrandName).toBe('Default Profile')
    expect(MESSAGES['zh-CN'].defaultBrandAuthor).toBe('你的署名')
    expect(MESSAGES['zh-TW'].defaultBrandAuthor).toBe('你的署名')
    expect(MESSAGES.en.defaultBrandAuthor).toBe('Your Name')
    expect(MESSAGES['zh-CN'].defaultBrandHandle).toBe('@你的账号')
    expect(MESSAGES['zh-TW'].defaultBrandHandle).toBe('@你的帳號')
    expect(MESSAGES.en.defaultBrandHandle).toBe('@yourhandle')
    expect(MESSAGES['zh-CN'].defaultBrandAvatarText).toBe('方')
    expect(MESSAGES['zh-TW'].defaultBrandAvatarText).toBe('方')
    expect(MESSAGES.en.defaultBrandAvatarText).toBe('C')
  })

  it('Wave A: localizes zh/zh-CN/zh-TW manifest titles to 方寸卡片 while keeping en Card Studio and key parity', () => {
    const manifests = [
      'locale/zh-CN.json',
      'locale/zh-TW.json',
      'locale/zh.json',
      'locale/en.json',
    ].map((rel) => ({
      rel,
      json: JSON.parse(readFileSync(resolve(ROOT, rel), 'utf8')) as {
        readonly meta: Record<string, string>
      },
    }))
    const expectedKeys = Object.keys(manifests[0]!.json.meta).sort()
    for (const item of manifests) {
      expect(Object.keys(item.json.meta).sort(), item.rel).toEqual(expectedKeys)
    }
    expect(manifests[0]!.json.meta.title).toBe('方寸卡片')
    expect(manifests[1]!.json.meta.title).toBe('方寸卡片')
    expect(manifests[2]!.json.meta.title).toBe('方寸卡片')
    expect(manifests[3]!.json.meta.title).toBe('Card Studio')
  })

  it('aligns plugin marketplace icon and client icons with DSH icon spec', () => {
    const iconSvg = readFileSync(resolve(ROOT, 'assets/icon.svg'), 'utf8')
    expect(iconSvg).toContain('viewBox="0 0 36 36"')
    expect(iconSvg).not.toMatch(/<style[\s>]/i)

    for (const file of collectClientTsFiles(resolve(ROOT, 'src/client'))) {
      const source = readFileSync(file, 'utf8')
      expect(source, `${file} must not use strokeWidth={1.35}`).not.toContain('strokeWidth={1.35}')
      expect(source, `${file} must not use size={15}`).not.toContain('size={15}')
    }

    for (const rel of [
      'src/client/studio/CardRenderer.tsx',
      'src/client/studio/Studio.module.css',
    ]) {
      const source = rel.endsWith('.css')
        ? readExpandedCss(resolve(ROOT, rel))
        : readFileSync(resolve(ROOT, rel), 'utf8')
      expect(source, `${rel} must not contain raw task checkbox glyphs`).not.toMatch(/[☑☐]/)
    }
  })

  it('passes check-no-comments, check-invariants, and check-bundle-budget gates on the live workspace', () => {
    for (const script of [
      'scripts/check-no-comments.mjs',
      'scripts/check-invariants.mjs',
      'scripts/check-bundle-budget.mjs',
    ]) {
      const res = spawnSync(process.execPath, [resolve(ROOT, script)], {
        cwd: ROOT,
        encoding: 'utf8',
      })
      expect(res.status, `${script}: ${res.stderr || res.stdout}`).toBe(0)
    }

    const commentScan = scanWorkspaceComments(ROOT)
    const commentRatchet = loadRatchet(resolve(ROOT, '.comment-ratchet.json'))
    const commentEval = evaluateRatchet(commentScan, commentRatchet)
    expect(commentScan.files.length).toBeGreaterThan(50)
    expect(commentEval.ok).toBe(true)
    expect(commentEval.totalActual).toBe(0)
    expect(commentEval.totalLimit).toBe(0)

    const invReport = checkWorkspaceInvariants(ROOT)
    expect(invReport.filesScanned).toBeGreaterThan(50)
    expect(invReport.violations).toEqual([])
    expect(invReport.ok).toBe(true)

    const budget = loadBundleBudget(resolve(ROOT, '.bundle-budget.json'))
    const budgetReport = evaluateBundleBudgets(ROOT, budget)
    expect(budgetReport.ok).toBe(true)
    expect(budgetReport.results).toHaveLength(3)
    expect(budgetReport.violations).toEqual([])
  })

  it('keeps docs, screenshots.json, and e2e selectors in sync', () => {
    const qaBotSrc = readFileSync(resolve(ROOT, 'scripts/qa-e2e-bot.mjs'), 'utf8')
    expect(qaBotSrc).not.toContain('radiogroup')
    expect(qaBotSrc).toContain('segCount > 0')
    expect(qaBotSrc).toContain('data-fc-offscreen-stage')
    expect(qaBotSrc).not.toContain('[class*="offscreenStage"]')
    expect(qaBotSrc).toContain("el.hasAttribute('data-active')")
    expect(readFileSync(resolve(ROOT, 'src/client/studio/EditorView.tsx'), 'utf8')).toContain(
      'data-fc-offscreen-stage',
    )

    for (const rel of [
      'README.md',
      'README.en.md',
      'docs/DETAIL.md',
      'docs/DETAIL.zh.md',
      'docs/DETAIL.zh-TW.md',
    ]) {
      const doc = readFileSync(resolve(ROOT, rel), 'utf8')
      expect(doc, `${rel} must not link missing reports/`).not.toContain('live-qa-report')
      expect(doc, `${rel} must reference 31 primitives`).toContain('31')
    }
    expect(readFileSync(resolve(ROOT, 'README.md'), 'utf8')).toContain('圆形 / 圆角 / 方形')
    expect(readFileSync(resolve(ROOT, 'docs/DETAIL.zh.md'), 'utf8')).toContain('圆 / 圆角 / 方')
    expect(readFileSync(resolve(ROOT, 'docs/DETAIL.zh-TW.md'), 'utf8')).toContain('圓 / 圓角 / 方')
    expect(readFileSync(resolve(ROOT, 'README.en.md'), 'utf8')).toContain('square')
    expect(readFileSync(resolve(ROOT, 'docs/DETAIL.md'), 'utf8')).toContain('square')

    expect(existsSync(resolve(ROOT, 'assets/icon-180.png'))).toBe(true)

    const shotList = JSON.parse(
      readFileSync(resolve(ROOT, 'screenshots.json'), 'utf8'),
    ) as readonly string[]
    expect(shotList.length).toBeGreaterThanOrEqual(1)
    expect(shotList.length).toBeLessThanOrEqual(8)
    const readmeZh = readFileSync(resolve(ROOT, 'README.md'), 'utf8')
    const readmeEn = readFileSync(resolve(ROOT, 'README.en.md'), 'utf8')
    for (const relShot of shotList) {
      expect(existsSync(resolve(ROOT, relShot)), `missing screenshot ${relShot}`).toBe(true)
      expect(readmeZh, `README.md missing ${relShot}`).toContain(relShot)
      expect(readmeEn, `README.en.md missing ${relShot}`).toContain(relShot)
    }
    const allShotFiles = readdirSync(resolve(ROOT, 'assets/screenshots'))
      .filter((name) => name.endsWith('.png'))
      .sort()
    expect(allShotFiles.length).toBeGreaterThanOrEqual(16)
    for (const fileName of allShotFiles) {
      const relShot = `assets/screenshots/${fileName}`
      expect(readmeZh, `README.md missing ${relShot}`).toContain(relShot)
      expect(readmeEn, `README.en.md missing ${relShot}`).toContain(relShot)
    }
  })

  it('check-no-comments catches TS/JS/CSS comments, allows bundler directives, ignores strings, and enforces monotonic ratcheting', () => {
    const sampleTsx = [
      'const url = "https://example.com/a//b/*c*/"',
      'const re = /\\/\\*foo\\*\\//',
      'const pure = /* @__PURE__ */ (() => 1)()',
      'const noSide = /* #__NO_SIDE_EFFECTS__ */ (() => 2)()',
      'function demo() {',
      '  // line comment',
      '  /* block comment */',
      '  return pure + noSide',
      '}',
      'export const view = () => <div>{/* jsx comment */}</div>',
    ].join('\n')

    const tsFound = scanSourceComments(sampleTsx, 'src/sample.tsx')
    expect(tsFound.map((c) => c.raw)).toEqual([
      '// line comment',
      '/* block comment */',
      '/* jsx comment */',
    ])
    expect(isAllowedDirective('/* @__PURE__ */')).toBe(true)
    expect(isAllowedDirective('/* #__PURE__ */')).toBe(true)
    expect(isAllowedDirective('/* @__NO_SIDE_EFFECTS__ */')).toBe(true)
    expect(isAllowedDirective('/* #__NO_SIDE_EFFECTS__ */')).toBe(true)
    expect(isAllowedDirective('/* regular comment */')).toBe(false)

    const sampleCss = [
      '.a::before { content: "/* keep double */"; }',
      '/* real css comment */',
      ".b::after { content: '/* keep \\'single\\' */'; }",
    ].join('\n')
    const cssFound = scanCssComments(sampleCss, 'src/client/sample.css')
    expect(cssFound).toHaveLength(1)
    expect(cssFound[0]?.raw).toBe('/* real css comment */')
    expect(cssFound[0]?.startLine).toBe(2)

    const baseline = {
      version: 1,
      allowDirectives: ['/* @__PURE__ */'],
      totalLimit: 2,
      files: { 'tests/a.spec.ts': 2 },
    }

    const exact = evaluateRatchet(
      {
        files: ['src/app.ts', 'tests/a.spec.ts'],
        byFile: new Map([
          [
            'tests/a.spec.ts',
            [
              { file: 'tests/a.spec.ts', startLine: 1, raw: '// one' },
              { file: 'tests/a.spec.ts', startLine: 2, raw: '// two' },
            ],
          ],
        ]),
        total: 2,
      },
      baseline,
    )
    expect(exact.ok).toBe(true)

    const overrun = evaluateRatchet(
      {
        files: ['src/app.ts', 'tests/a.spec.ts'],
        byFile: new Map([
          ['src/app.ts', [{ file: 'src/app.ts', startLine: 4, raw: '// added' }]],
          [
            'tests/a.spec.ts',
            [
              { file: 'tests/a.spec.ts', startLine: 1, raw: '// one' },
              { file: 'tests/a.spec.ts', startLine: 2, raw: '// two' },
            ],
          ],
        ]),
        total: 3,
      },
      baseline,
    )
    expect(overrun.ok).toBe(false)
    expect(overrun.totalExceeded).toBe(true)
    expect(overrun.violations.map((v) => v.file)).toEqual(['src/app.ts'])

    const slack = evaluateRatchet(
      {
        files: ['src/app.ts', 'tests/a.spec.ts'],
        byFile: new Map([
          ['tests/a.spec.ts', [{ file: 'tests/a.spec.ts', startLine: 1, raw: '// one' }]],
        ]),
        total: 1,
      },
      baseline,
    )
    expect(slack.ok).toBe(false)
    expect(slack.totalCanTighten).toBe(true)
    expect(slack.loosenings).toEqual([{ file: 'tests/a.spec.ts', actual: 1, limit: 2 }])

    const rebuilt = formatRatchet({
      files: ['src/app.ts', 'tests/a.spec.ts'],
      byFile: new Map([
        ['tests/a.spec.ts', [{ file: 'tests/a.spec.ts', startLine: 1, raw: '// one' }]],
      ]),
      total: 1,
    })
    expect(rebuilt.totalLimit).toBe(1)
    expect(rebuilt.files).toEqual({ 'tests/a.spec.ts': 1 })
  })

  it('check-invariants catches AST source violations while allowing type-only imports and strings', () => {
    const effectTsx = checkSourceInvariants(
      `import { useEffect } from 'react'\nexport function Bad() { useEffect(() => {}, []); return null }`,
      'src/client/studio/BadEffect.tsx',
    )
    expect(effectTsx.some((v) => v.rule === 'no-use-effect-outside-dom-hooks')).toBe(true)

    const effectDomHooksOk = checkSourceInvariants(
      `import { useEffect } from 'react'\nexport function useDomBind() { useEffect(() => {}, []) }`,
      'src/client/dom-hooks.ts',
    )
    expect(effectDomHooksOk).toEqual([])

    const mountTaskV = checkSourceInvariants(
      `import { useMountTask } from './dom-hooks.ts'\nexport function X() { useMountTask(() => {}) }`,
      'src/client/studio/BadMount.tsx',
    )
    expect(mountTaskV.some((v) => v.rule === 'no-use-mount-task')).toBe(true)

    const uiKitViolations = checkSourceInvariants(
      `import css from './Studio.module.css'\nexport function Bad() { return <header className={css.topBar}><select /></header> }`,
      'src/client/studio/BadChrome.tsx',
    )
    expect(uiKitViolations.map((v) => v.rule).sort()).toEqual([
      'studio-ui-kit-select',
      'studio-ui-kit-topbar',
    ])

    const uiKitAllowed = checkSourceInvariants(
      `import css from './Studio.module.css'\nexport function Ok() { return <header className={css.topBar}><select /></header> }`,
      'src/client/studio/ui-kit.tsx',
    )
    expect(uiKitAllowed).toEqual([])

    const reactAriaV = checkSourceInvariants(
      `import { Button } from 'react-aria-components'\nexport const B = Button`,
      'src/client/studio/BadAria.tsx',
    )
    expect(reactAriaV.some((v) => v.rule === 'no-react-aria')).toBe(true)

    const tsSinks = checkSourceInvariants(
      [
        `export function bad(el: HTMLElement, s: string) {`,
        `  eval(s)`,
        `  window.eval(s)`,
        `  ;(0, eval)(s)`,
        `  Function(s)()`,
        `  ;(0, Function)(s)()`,
        `  new Function(s)()`,
        `  new (0, Function)(s)()`,
        `  el.innerHTML = s`,
        `  el.outerHTML = s`,
        `  el.insertAdjacentHTML('beforeend', s)`,
        `  document.write(s)`,
        `  window.document.write(s)`,
        `  globalThis.document.writeln(s)`,
        `  el.attachShadow({ mode: 'open' })`,
        `  return { dangerouslySetInnerHTML: { __html: s } }`,
        `}`,
      ].join('\n'),
      'src/client/studio/bad-sinks.ts',
    )
    expect(tsSinks.filter((v) => v.rule === 'light-dom-only')).toHaveLength(15)

    const tsxSinks = checkSourceInvariants(
      `export function BadJsx({ s }: { s: string }) { return <div dangerouslySetInnerHTML={{ __html: s }}><iframe src="about:blank" /></div> }`,
      'src/client/studio/BadSinks.tsx',
    )
    expect(tsxSinks.filter((v) => v.rule === 'light-dom-only')).toHaveLength(2)

    const safeStrings = checkSourceInvariants(
      `export const MSG = 'Do not call eval(), new Function(), innerHTML, or dangerouslySetInnerHTML'`,
      'src/client/studio/safe-strings.ts',
    )
    expect(safeStrings).toEqual([])

    const shellFiles = [
      'src/client/shell/LeakyShell.tsx',
      'src/client/index.ts',
      'src/client/chunk-loader.ts',
      'src/client/locale.ts',
      'src/client/theme.ts',
      'src/client/studio-bus.ts',
      'src/client/style-lifecycle.ts',
      'src/client/notify.ts',
      'src/client/i18n.ts',
    ]
    for (const shellRel of shellFiles) {
      const runtimeLeak = checkSourceInvariants(
        [
          `import { StudioApp } from './studio/StudioApp.tsx'`,
          `export { fetchCards } from './api-client.ts'`,
          `import { z } from 'zod'`,
          `export const leaked = [StudioApp, z]`,
        ].join('\n'),
        shellRel,
      )
      expect(runtimeLeak.map((v) => v.rule).sort(), shellRel).toEqual([
        'shell-api-client-boundary',
        'shell-studio-boundary',
        'shell-zod-boundary',
      ])

      const typeOnlyOk = checkSourceInvariants(
        [
          `import type { StudioAppProps } from './studio/StudioApp.tsx'`,
          `import type { ApiResult } from './api-client.ts'`,
          `import type { ZodType } from 'zod'`,
          `export type ShellTypes = StudioAppProps | ApiResult | ZodType`,
        ].join('\n'),
        shellRel,
      )
      expect(typeOnlyOk, `${shellRel} type-only`).toEqual([])
    }

    const sharedViolations = checkSourceInvariants(
      [
        `import { useState } from 'react'`,
        `export function leak() {`,
        `  const { window: winAlias, document: docAlias } = globalThis`,
        `  return [`,
        `    useState,`,
        `    winAlias,`,
        `    docAlias,`,
        `    window.innerWidth,`,
        `    document.title,`,
        `    sessionStorage.getItem('k'),`,
        `    globalThis['localStorage'],`,
        `  ]`,
        `}`,
      ].join('\n'),
      'src/shared/bad-shared.ts',
    )
    expect(sharedViolations.filter((v) => v.rule === 'pure-shared-boundary')).toHaveLength(7)

    const sharedShorthand = checkSourceInvariants(
      `export function leakShorthand() { const { window, document } = globalThis; return Boolean(window && document) }`,
      'src/shared/bad-shorthand.ts',
    )
    expect(sharedShorthand.filter((v) => v.message.includes('destructure'))).toHaveLength(2)

    const sharedStringsOk = checkSourceInvariants(
      `export const COPY = 'Click the window to inspect document or sessionStorage'\nexport const SHAPE = { window: 1, document: 2, localStorage: 3 }\nexport const { window: localWin } = SHAPE`,
      'src/shared/clean-shared.ts',
    )
    expect(sharedStringsOk).toEqual([])
  })

  it('check-invariants catches CSS media width, @container self/shadowed rules, light-dark color-scheme, missing CSS module keys, and locale drift', () => {
    const mediaV = checkCssInvariants(
      `@media (max-width: 720px) { .panel { display: block; } }`,
      'src/client/studio/BadMedia.module.css',
    )
    expect(mediaV.some((v) => v.rule === 'css-no-media-width-queries')).toBe(true)

    const reducedMotionOk = checkCssInvariants(
      `@media (prefers-reduced-motion: reduce) { .panel { transition: none; } }`,
      'src/client/studio/Motion.module.css',
    )
    expect(reducedMotionOk).toEqual([])

    const selfQueryV = checkCssInvariants(
      `.card { container-type: inline-size; }\n@container (max-width: 340px) { .card[data-mode="two col"] { padding: 4px; } }`,
      'src/client/studio/SelfQuery.module.css',
    )
    expect(selfQueryV.some((v) => v.rule === 'css-no-container-self-query')).toBe(true)

    const shadowedV = checkCssInvariants(
      `@container (max-width: 360px) { .bar { padding: 2px 4px; } }\n.bar { padding: 4px 10px; }`,
      'src/client/studio/Shadowed.module.css',
    )
    expect(shadowedV.some((v) => v.rule === 'css-no-shadowed-container-query')).toBe(true)

    const orderedOk = checkCssInvariants(
      `.bar { padding: 4px 10px; }\n@container (max-width: 360px) { .bar { padding: 2px 4px; } }`,
      'src/client/studio/Ordered.module.css',
    )
    expect(orderedOk).toEqual([])

    const lightDarkMissingDark = checkCssInvariants(
      `.box { color-scheme: light; color: light-dark(#111, #eee); }`,
      'src/client/shell/BadScheme.module.css',
    )
    expect(
      lightDarkMissingDark.some((v) => v.rule === 'css-light-dark-requires-color-scheme'),
    ).toBe(true)

    const lightDarkComplete = checkCssInvariants(
      `.box { color-scheme: light; color: light-dark(#111, #eee); }\n.box[data-dark="true"] { color-scheme: dark; }`,
      'src/client/shell/GoodScheme.module.css',
    )
    expect(lightDarkComplete).toEqual([])

    const cssKeyV = checkCssModuleKeys(
      `import css from './Studio.module.css'\nexport const X = (obj: { css: { ok: string } }) => <div className={css.missingKey} data-d={css.dark} data-x={obj.css.ignoredProp} />`,
      `:global(.dark) .realKey { color: red; }`,
      'src/client/studio/BadKey.tsx',
    )
    expect(cssKeyV).toHaveLength(2)
    expect(cssKeyV.every((v) => v.rule === 'css-module-key-exists')).toBe(true)

    expect(checkLocaleParity(ROOT)).toEqual([])

    const badLocaleDir = mkdtempSync(join(tmpdir(), 'dsh-card-locale-'))
    try {
      mkdirSync(join(badLocaleDir, 'locale'), { recursive: true })
      mkdirSync(join(badLocaleDir, 'docs'), { recursive: true })
      writeFileSync(join(badLocaleDir, 'docs', 'DETAIL.md'), '# detail\n', 'utf8')
      writeFileSync(
        join(badLocaleDir, 'locale', 'en.json'),
        JSON.stringify({
          meta: { title: 'Card Studio', description: 'desc', detail: 'docs/DETAIL.md' },
        }),
        'utf8',
      )
      writeFileSync(
        join(badLocaleDir, 'locale', 'zh-CN.json'),
        JSON.stringify({ meta: { title: '   ', detail: 'docs/MISSING.md' } }),
        'utf8',
      )
      writeFileSync(
        join(badLocaleDir, 'locale', 'zh-TW.json'),
        JSON.stringify({
          meta: { title: '方寸卡片', description: 'desc', detail: 'docs/DETAIL.md' },
        }),
        'utf8',
      )
      writeFileSync(
        join(badLocaleDir, 'locale', 'zh.json'),
        JSON.stringify({
          meta: { title: '方寸卡片', description: 'desc', detail: 'docs/DETAIL.md' },
        }),
        'utf8',
      )

      const localeViolations = checkLocaleParity(badLocaleDir)
      expect(
        localeViolations.some(
          (v) => v.rule === 'locale-key-parity' && v.message.includes('Empty locale string'),
        ),
      ).toBe(true)
      expect(
        localeViolations.some(
          (v) =>
            v.rule === 'locale-key-parity' && v.message.includes('Missing key "meta.description"'),
        ),
      ).toBe(true)
      expect(
        localeViolations.some(
          (v) => v.rule === 'locale-detail-exists' && v.message.includes('docs/MISSING.md'),
        ),
      ).toBe(true)
    } finally {
      rmSync(badLocaleDir, { recursive: true, force: true })
    }
  })

  it('check-bundle-budget catches raw/gzip overruns, enforces HARD_MAX_CLIENT_RAW_BYTES, and ratchets monotonically', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-card-budget-'))
    try {
      mkdirSync(join(dir, 'lib'), { recursive: true })
      const payload = 'a'.repeat(5000) + 'b'.repeat(2500)
      writeFileSync(join(dir, 'lib', 'chunk.js'), payload, 'utf8')
      const measured = measureBufferBytes(payload, 9)

      const overrun = evaluateBundleBudgets(dir, {
        version: 1,
        gzipLevel: 9,
        chunks: {
          'lib/chunk.js': {
            maxRawBytes: measured.rawBytes - 1,
            maxGzipBytes: measured.gzipBytes - 1,
          },
          'lib/missing.js': {
            maxRawBytes: 1024,
            maxGzipBytes: 512,
          },
        },
      })
      expect(overrun.ok).toBe(false)
      expect(overrun.violations.map((v) => v.kind).sort()).toEqual(['gzip', 'missing', 'raw'])

      writeFileSync(join(dir, 'lib', 'client.js'), 'x'.repeat(HARD_MAX_CLIENT_RAW_BYTES), 'utf8')
      const hardLimit = evaluateBundleBudgets(dir, {
        version: 1,
        gzipLevel: 9,
        chunks: {
          'lib/client.js': {
            maxRawBytes: HARD_MAX_CLIENT_RAW_BYTES * 2,
            maxGzipBytes: HARD_MAX_CLIENT_RAW_BYTES,
          },
        },
      })
      expect(hardLimit.ok).toBe(false)
      expect(hardLimit.violations.map((v) => v.kind)).toEqual(['hard-raw'])

      const generousBudget = {
        version: 1,
        gzipLevel: 9,
        chunks: {
          'lib/chunk.js': {
            maxRawBytes: 50_000,
            maxGzipBytes: 20_000,
          },
        },
      }
      const passing = evaluateBundleBudgets(dir, generousBudget)
      expect(passing.ok).toBe(true)

      const tightened = ratchetBundleBudgets(generousBudget, passing.results, 0.08)
      expect(tightened.chunks['lib/chunk.js']!.maxRawBytes).toBeLessThan(50_000)
      expect(tightened.chunks['lib/chunk.js']!.maxRawBytes).toBeGreaterThanOrEqual(
        measured.rawBytes,
      )
      expect(tightened.chunks['lib/chunk.js']!.maxGzipBytes).toBeLessThan(20_000)
      expect(tightened.chunks['lib/chunk.js']!.maxGzipBytes).toBeGreaterThanOrEqual(
        measured.gzipBytes,
      )

      const reRatcheted = ratchetBundleBudgets(tightened, passing.results, 0.25)
      expect(reRatcheted.chunks['lib/chunk.js']!.maxRawBytes).toBeLessThanOrEqual(
        tightened.chunks['lib/chunk.js']!.maxRawBytes,
      )
      expect(reRatcheted.chunks['lib/chunk.js']!.maxGzipBytes).toBeLessThanOrEqual(
        tightened.chunks['lib/chunk.js']!.maxGzipBytes,
      )
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('check-host-api parses ASAR package entries and enforces Host auth and sessions contracts', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-card-asar-'))
    const buildAsar = (files: Record<string, string>, fileName: string) => {
      const root: { files: Record<string, unknown> } = { files: {} }
      const chunks: Buffer[] = []
      let offset = 0
      for (const [rel, text] of Object.entries(files)) {
        const buf = Buffer.from(text, 'utf8')
        const parts = rel.split('/')
        let cur = root.files
        for (let i = 0; i < parts.length - 1; i += 1) {
          const seg = parts[i]!
          if (!cur[seg]) cur[seg] = { files: {} }
          cur = (cur[seg] as { files: Record<string, unknown> }).files
        }
        cur[parts[parts.length - 1]!] = { offset: String(offset), size: buf.length }
        chunks.push(buf)
        offset += buf.length
      }
      const jsonBuf = Buffer.from(JSON.stringify(root), 'utf8')
      const paddedJsonLen = jsonBuf.length + ((4 - (jsonBuf.length % 4)) % 4)
      const hdr = Buffer.alloc(16 + paddedJsonLen)
      hdr.writeUInt32LE(4, 0)
      hdr.writeUInt32LE(paddedJsonLen + 8, 4)
      hdr.writeUInt32LE(paddedJsonLen + 4, 8)
      hdr.writeUInt32LE(jsonBuf.length, 12)
      jsonBuf.copy(hdr, 16)
      const outPath = join(dir, fileName)
      writeFileSync(outPath, Buffer.concat([hdr, ...chunks]))
      return outPath
    }

    try {
      mkdirSync(join(dir, 'proj', 'src'), { recursive: true })
      writeFileSync(
        join(dir, 'proj', 'package.json'),
        JSON.stringify({ dsh: { client: { inject: ['@deepseek-ai/dsh-client-ui-slots'] } } }),
      )
      writeFileSync(join(dir, 'proj', 'src', 'a.css'), '.x { color: var(--dsw-alias-bg-base); }')

      const primExports = [
        'Button',
        'Input',
        'Switch',
        'SegmentedControl',
        'SegmentedTabs',
        'Tag',
        'Pill',
        'Modal',
        'IconBrowseOutlineRegular',
        'IconCheckOutlineRegular',
        'IconChecklistOutlineRegular',
        'IconChevronDownOutlineRegular',
        'IconChevronLeftOutlineRegular',
        'IconChevronRightOutlineRegular',
        'IconChevronUpOutlineRegular',
        'IconCloseOutlineRegular',
        'IconCopyOutlineRegular',
        'IconDownloadOutlineRegular',
        'IconDragHandleOutlineRegular',
        'IconEditOutlineRegular',
        'IconFlatListOutlineRegular',
        'IconLayersOutlineRegular',
        'IconPanelLeftOutlineRegular',
        'IconPlusOutlineRegular',
        'IconQuestionOutlineRegular',
        'IconRefreshOutlineRegular',
        'IconSaveOutlineRegular',
        'IconSearchOutlineRegular',
        'IconSettingsOutlineRegular',
        'IconTrashOutlineRegular',
        'IconUploadOutlineRegular',
      ]
        .map((sym) => `${sym}:1`)
        .join(',')

      const baseFiles: Record<string, string> = {
        'dsh/package.json': JSON.stringify({ version: '0.4.0-test' }),
        'dsh/node_modules/@deepseek-ai/dsh-client-ui-react/lib/client.js':
          '["react","react/jsx-runtime","react-dom","react-dom/client"]',
        'dsh/node_modules/@deepseek-ai/dsh-cordis-client-runner/lib/client.js':
          '["@deepseek-ai/cordis"]',
        'dsh/node_modules/@deepseek-ai/dsh-client-ui-slots/package.json': '{}',
        'dsh/node_modules/@deepseek-ai/dsh-client-ui-slots/lib/client.js':
          'sidebar.panellist main settings.section',
        'dsh/node_modules/@deepseek-ai/dsh-client-ui-primitives/lib/client.js': `{${primExports}}`,
        'dsh/node_modules/@deepseek-ai/dsh-client-ui-theme/lib/styles/base.css':
          ':root { --dsw-alias-bg-base: #fff; }',
        'dsh/node_modules/@deepseek-ai/dsh-host-webserver/lib/index.js':
          'class S { register(r) { const a = r.auth; return "webserver/authorize" } }',
        'dsh/node_modules/@deepseek-ai/dsh-client-connection/lib/index.js':
          'class C { admit(req) { return req } }',
        'dsh/node_modules/@deepseek-ai/dsh-api-session-controller/lib/client.js':
          'const x = { retainedBy: 1, workingDirectory: 1 }',
        'dsh/node_modules/@deepseek-ai/dsh-client-ui-session/lib/client.js':
          'const y = { mainView: 1 }',
      }

      const modernOk = checkHostApiArchive(buildAsar(baseFiles, 'modern.asar'), {
        projectRoot: join(dir, 'proj'),
      })
      expect(modernOk.ok).toBe(true)
      expect(modernOk.isAsar).toBe(true)
      expect(modernOk.version).toBe('0.4.0-test')

      const legacyOk = checkHostApiArchive(
        buildAsar(
          {
            ...baseFiles,
            'dsh/node_modules/@deepseek-ai/dsh-host-webserver/lib/index.js':
              'class S { register(r) { return r } }',
            'dsh/node_modules/@deepseek-ai/dsh-client-connection/lib/index.js':
              'class C { requestRejection(req) { return req } }',
          },
          'legacy.asar',
        ),
        { projectRoot: join(dir, 'proj') },
      )
      expect(legacyOk.ok).toBe(true)

      const missingAuth = checkHostApiArchive(
        buildAsar(
          {
            ...baseFiles,
            'dsh/node_modules/@deepseek-ai/dsh-host-webserver/lib/index.js':
              'class S { register(r) { return r } }',
            'dsh/node_modules/@deepseek-ai/dsh-client-connection/lib/index.js': 'class C {}',
          },
          'no-auth.asar',
        ),
        { projectRoot: join(dir, 'proj') },
      )
      expect(missingAuth.ok).toBe(false)
      expect(missingAuth.errors.some((e: string) => e.includes('Host auth contract'))).toBe(true)

      const missingSessions = checkHostApiArchive(
        buildAsar(
          {
            ...baseFiles,
            'dsh/node_modules/@deepseek-ai/dsh-api-session-controller/lib/client.js': '{}',
            'dsh/node_modules/@deepseek-ai/dsh-client-ui-session/lib/client.js': '{}',
          },
          'no-sessions.asar',
        ),
        { projectRoot: join(dir, 'proj') },
      )
      expect(missingSessions.ok).toBe(false)
      expect(missingSessions.errors.some((e: string) => e.includes('retainedBy'))).toBe(true)
      expect(missingSessions.errors.some((e: string) => e.includes('mainView'))).toBe(true)
      expect(missingSessions.errors.some((e: string) => e.includes('workingDirectory'))).toBe(true)

      const corruptAsar = join(dir, 'corrupt.asar')
      writeFileSync(corruptAsar, 'not-an-asar-header', 'utf8')
      const corruptRes = checkHostApiArchive(corruptAsar, {
        projectRoot: join(dir, 'proj'),
      })
      expect(corruptRes.ok).toBe(false)
      expect(corruptRes.isAsar).toBe(false)
      expect(corruptRes.errors.some((e: string) => e.includes('failed to parse ASAR'))).toBe(true)

      const plainFallback = join(dir, 'plain.txt')
      writeFileSync(
        plainFallback,
        [...Object.values(baseFiles), '"@deepseek-ai/dsh-client-ui-slots"'].join('\n'),
        'utf8',
      )
      const fallbackRes = checkHostApiArchive(plainFallback, {
        projectRoot: join(dir, 'proj'),
      })
      expect(fallbackRes.ok).toBe(true)
      expect(fallbackRes.isAsar).toBe(false)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
