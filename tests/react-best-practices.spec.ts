import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  type CardSize,
  computeGalleryFitScale,
  computeStageFitScale,
  resolveCardCanvas,
} from '../src/shared/constants.ts'
import { collectDeclarationsForSelector, parseCssRules } from './helpers/css-rules.ts'

const ROOT = resolve(import.meta.dirname, '..')

function walkFiles(dir: string): string[] {
  const results: string[] = []
  if (!existsSync(dir)) return results
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) results.push(...walkFiles(full))
    else results.push(full)
  }
  return results
}

describe('project-local agent skills, React best practices, CSS container queries, and stage geometry', () => {
  it('validates local .agents/skills structure when present while excluding .agents from npm package files', () => {
    const skillsDir = resolve(ROOT, '.agents/skills')
    if (existsSync(skillsDir)) {
      expect(existsSync(resolve(skillsDir, 'delete-comment/SKILL.md'))).toBe(true)
      expect(existsSync(resolve(skillsDir, 'dsh-card-visual-qa/SKILL.md'))).toBe(true)
    }

    const pkg = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8')) as {
      readonly files?: readonly string[]
    }
    const publishedFiles = pkg.files ?? []
    expect(
      publishedFiles.some((entry) => entry === '.agents' || entry.startsWith('.agents/')),
    ).toBe(false)
  })

  it('forbids useEffect and useLayoutEffect across all src files outside src/client/dom-hooks.ts and enforces Biome noRestrictedImports', () => {
    const srcFiles = walkFiles(resolve(ROOT, 'src')).filter(
      (f) => f.endsWith('.ts') || f.endsWith('.tsx'),
    )
    const offenders: string[] = []
    for (const file of srcFiles) {
      const rel = relative(ROOT, file).replace(/\\/g, '/')
      if (rel === 'src/client/dom-hooks.ts') continue
      const content = readFileSync(file, 'utf8')
      if (/\b(?:useEffect|useLayoutEffect)\b/.test(content)) {
        offenders.push(rel)
      }
    }
    expect(offenders).toEqual([])

    const biome = JSON.parse(readFileSync(resolve(ROOT, 'biome.json'), 'utf8')) as {
      readonly overrides?: ReadonlyArray<{
        readonly includes?: readonly string[]
        readonly linter?: {
          readonly rules?: {
            readonly style?: {
              readonly noRestrictedImports?: {
                readonly level?: string
                readonly options?: {
                  readonly paths?: {
                    readonly react?: {
                      readonly importNames?: readonly string[]
                    }
                  }
                }
              }
            }
          }
        }
      }>
    }
    const tsxOverride = (biome.overrides ?? []).find((item) =>
      (item.includes ?? []).includes('src/**/*.tsx'),
    )
    const restricted = tsxOverride?.linter?.rules?.style?.noRestrictedImports
    expect(restricted?.level).toBe('error')
    expect(restricted?.options?.paths?.react?.importNames).toEqual(
      expect.arrayContaining(['useEffect', 'useLayoutEffect']),
    )
  })

  it('uses CSS container queries instead of viewport @media width queries in src/client CSS', () => {
    const cssFiles = walkFiles(resolve(ROOT, 'src/client')).filter((f) => f.endsWith('.css'))
    expect(cssFiles.length).toBeGreaterThan(0)

    const mediaOffenders: string[] = []
    for (const file of cssFiles) {
      const rel = relative(ROOT, file).replace(/\\/g, '/')
      const rules = parseCssRules(file)
      const hasMediaWidth = rules.some((rule) =>
        rule.atRules.some(
          (at) => at.startsWith('@media') && /\b(?:max-width|min-width|width\s*[<>=])/i.test(at),
        ),
      )
      if (hasMediaWidth) {
        mediaOffenders.push(rel)
      }
    }
    expect(mediaOffenders).toEqual([])

    const studioRules = parseCssRules(resolve(ROOT, 'src/client/studio/Studio.module.css'))
    const rootDecls = collectDeclarationsForSelector(studioRules, (s) => s === '.root')
    const stageDecls = collectDeclarationsForSelector(studioRules, (s) => s === '.stagePane')
    const inspectorDecls = collectDeclarationsForSelector(
      studioRules,
      (s) => s === '.inspectorPane',
    )
    const darkRootDecls = collectDeclarationsForSelector(
      studioRules,
      (s) => s === '.root[data-fc-dark="true"]',
    )
    const darkModalDecls = collectDeclarationsForSelector(
      studioRules,
      (s) => s === '.modalBody[data-fc-dark="true"]',
    )

    expect(rootDecls.get('container-type')).toBe('inline-size')
    expect(stageDecls.get('container-type')).toBe('inline-size')
    expect(inspectorDecls.get('container-type')).toBe('inline-size')
    expect(studioRules.some((r) => r.atRules.some((at) => at.startsWith('@container')))).toBe(true)
    expect(rootDecls.get('color-scheme')).toBe('light')
    expect(darkRootDecls.get('color-scheme')).toBe('dark')
    expect(darkModalDecls.get('color-scheme')).toBe('dark')
  })

  it('enforces Light/Dark theme token parity, portal tokens, reduced-motion support, and accessible focus-visible rings', () => {
    const studioRules = parseCssRules(resolve(ROOT, 'src/client/studio/Studio.module.css'))
    const shellRules = parseCssRules(resolve(ROOT, 'src/client/shell/Shell.module.css'))
    const exportModalTsx = readFileSync(
      resolve(ROOT, 'src/client/studio/EditorExportModal.tsx'),
      'utf8',
    )
    const cardRendererTsx = readFileSync(
      resolve(ROOT, 'src/client/studio/CardRenderer.tsx'),
      'utf8',
    )

    const rootDecls = collectDeclarationsForSelector(studioRules, (s) => s === '.root')
    const modalDecls = collectDeclarationsForSelector(studioRules, (s) => s === '.modalBody')
    for (const token of [
      '--ch',
      '--bh',
      '--tr',
      '--rs',
      '--rm',
      '--rl',
      '--fc',
      '--hv',
      '--sb',
      '--sbd',
      '--bd',
      '--bd2',
      '--k1',
      '--k2',
      '--k3',
      '--fc-danger',
      '--fc-ok',
    ]) {
      expect(rootDecls.has(token), `missing ${token} on .root`).toBe(true)
      expect(modalDecls.has(token), `missing ${token} on .modalBody`).toBe(true)
    }

    const darkRootDecls = collectDeclarationsForSelector(
      studioRules,
      (s) => s === '.root[data-fc-dark="true"]',
    )
    expect(darkRootDecls.get('--fc-danger')).toContain('--dsw-alias-state-error-primary')
    expect(darkRootDecls.get('--fc-ok')).toContain('--dsw-alias-state-success-primary')
    expect(darkRootDecls.get('--b3')).toContain('--dsw-alias-bg-layer-3')
    expect(darkRootDecls.get('--b1')).not.toContain('--dsw-alias-bg-layer-2')
    expect(
      studioRules.some((r) =>
        [...r.declarations.values()].some((v) => v.includes('--dsw-alias-bg-elevated')),
      ),
    ).toBe(false)

    const hasReducedMotion = studioRules.some(
      (r) =>
        r.atRules.some((at) => at.includes('prefers-reduced-motion: reduce')) &&
        r.selectors.some((s) => s.includes('.root') && s.includes('.modalBody')),
    )
    expect(hasReducedMotion).toBe(true)

    expect(studioRules.some((r) => r.selectors.includes('.nativeSelect:focus'))).toBe(false)
    expect(studioRules.some((r) => r.selectors.includes('.nativeSelect:focus-visible'))).toBe(true)
    expect(studioRules.some((r) => r.selectors.includes('.upB:has(:focus-visible)'))).toBe(true)
    expect(studioRules.some((r) => r.selectors.includes('.colorWell:has(:focus-visible)'))).toBe(
      true,
    )
    expect(
      studioRules.some((r) => r.selectors.includes('.hlSwatchCustom:has(:focus-visible)')),
    ).toBe(true)
    expect(
      studioRules.some((r) =>
        r.selectors.some((s) => /(?:\.upB|\.colorWell|\.hlSwatchCustom):focus-within/.test(s)),
      ),
    ).toBe(false)

    const toggleActiveDecls = collectDeclarationsForSelector(studioRules, (s) =>
      s.includes('.toggleBtnActive'),
    )
    expect(toggleActiveDecls.has('font-weight')).toBe(false)
    expect(toggleActiveDecls.get('--dsh-button-outline-color')).toBe('transparent')

    const formatPressedDecls = collectDeclarationsForSelector(studioRules, (s) =>
      s.includes('.formatBarBtn[aria-pressed="true"]'),
    )
    expect(formatPressedDecls.has('font-weight')).toBe(false)

    const globalActiveRules = studioRules.filter((r) =>
      r.selectors.some((s) => s.includes('.root button') && s.includes(':active:not(:disabled)')),
    )
    expect(globalActiveRules.length).toBeGreaterThan(0)
    for (const rule of globalActiveRules) {
      const usesIndependentScale =
        rule.declarations.has('scale') && !rule.declarations.has('transform')
      const excludesAddPageTitle = rule.selector.includes(':not([data-fc-add-page-title])')
      expect(usesIndependentScale || excludesAddPageTitle).toBe(true)
    }

    const richBodyDecls = collectDeclarationsForSelector(studioRules, (s) => s === '.richBody')
    expect(richBodyDecls.get('inline-size')).toBe('100%')
    expect(richBodyDecls.get('min-block-size')).toBe('24px')

    const richMarkDecls = collectDeclarationsForSelector(studioRules, (s) => s === '.richBody mark')
    expect(richMarkDecls.get('-webkit-box-decoration-break')).toBe('clone')
    expect(richMarkDecls.get('padding-inline')).toBe('3px')

    const verticalClampDecls = collectDeclarationsForSelector(
      studioRules,
      (s) => s === '.richBody[data-fc-dir="vertical"]:not([data-fc-scroll-x="true"])',
    )
    expect(verticalClampDecls.get('max-width')).toBe('100%')

    const verticalListBadgeRules = studioRules.filter((r) =>
      r.selectors.some((s) => s.includes('[data-fc-dir="vertical"]') && s.endsWith(':before')),
    )
    expect(
      verticalListBadgeRules.some((r) =>
        (r.declarations.get('inset') ?? '').includes('var(--fc-rich-list-top'),
      ),
    ).toBe(true)

    const qaQDecls = collectDeclarationsForSelector(
      studioRules,
      (s) => s.includes('[data-qa-role="q"]') && s.endsWith(':before'),
    )
    const qaADecls = collectDeclarationsForSelector(
      studioRules,
      (s) => s.includes('[data-qa-role="a"]') && s.endsWith(':before'),
    )
    expect(qaQDecls.get('content') ?? '').toContain('var(--qa-q,')
    expect(qaADecls.get('content') ?? '').toContain('var(--qa-a,')

    const verticalOverflowHintDecls = collectDeclarationsForSelector(
      studioRules,
      (s) => s === '[data-fc-overflow-hint][data-vertical="true"]',
    )
    expect(verticalOverflowHintDecls.get('left')).toBe('4px')
    expect(verticalOverflowHintDecls.get('transform')).toBe('none')

    const pageDockDecls = collectDeclarationsForSelector(
      studioRules,
      (s) => s === '[data-fc-page-dock]',
    )
    expect(pageDockDecls.get('overflow-x')).toBe('auto')

    const imgDelDecls = collectDeclarationsForSelector(
      studioRules,
      (s) => s.endsWith('[data-fc-img-del]') && !s.includes(':'),
    )
    expect(imgDelDecls.get('background') ?? '').not.toContain('#c8452d')
    expect(imgDelDecls.get('border')).not.toBe('0')

    const overflowSplitDecls = collectDeclarationsForSelector(
      studioRules,
      (s) => s === '[data-fc-overflow-split]',
    )
    expect((overflowSplitDecls.get('background') ?? '').toLowerCase()).not.toContain('#c8452d')

    const addPageTitleDecls = collectDeclarationsForSelector(
      studioRules,
      (s) => s === '[data-fc-add-page-title]',
    )
    expect(addPageTitleDecls.get('left')).toBe('50%')
    expect(addPageTitleDecls.get('transform')).toBe('translateX(-50%)')

    const hrBlockDecls = collectDeclarationsForSelector(
      studioRules,
      (s) => s === '.richBody [data-fc-block="hr"]',
    )
    expect(hrBlockDecls.get('flex-shrink')).toBe('0')
    expect(hrBlockDecls.get('inline-size')).toBe('100%')

    expect(cardRendererTsx).not.toContain('#C8452D')
    expect(exportModalTsx).toContain('data-fc-dark={dark')

    expect(
      shellRules.some((r) => [...r.declarations.values()].some((v) => v.includes('light-dark('))),
    ).toBe(true)
  })

  it('fits 9:16, 3:4, 16:9, 2.35:1, 5:4, and tall custom 1242x2690 inside desktop, laptop, and narrow stages on both axes', () => {
    const fixedSizes: readonly CardSize[] = [
      { preset: '9:16' },
      { preset: '3:4' },
      { preset: '16:9' },
      { preset: '2.35:1' },
      { preset: '5:4' },
      { preset: 'custom', customWidth: 1242, customHeight: 2690 },
    ]
    const stages = [
      { name: 'desktop', width: 760, height: 720, isNarrow: false },
      { name: 'laptop', width: 620, height: 560, isNarrow: false },
      { name: 'narrow', width: 640, height: 380, isNarrow: true },
    ] as const

    for (const stage of stages) {
      for (const size of fixedSizes) {
        const canvas = resolveCardCanvas(size)
        const scale = computeStageFitScale(canvas, stage.width, stage.height, stage.isNarrow)
        const scaledW = canvas.logicalWidth * scale
        const scaledH = (canvas.logicalHeight ?? 0) * scale

        expect(scale, `${stage.name} ${canvas.shortLabel} min scale`).toBeGreaterThanOrEqual(0.25)
        expect(scale, `${stage.name} ${canvas.shortLabel} max scale`).toBeLessThanOrEqual(
          stage.isNarrow ? 0.9 : 1.08,
        )
        expect(scaledW, `${stage.name} ${canvas.shortLabel} width fit`).toBeLessThanOrEqual(
          stage.width - 56 + 1,
        )
        expect(scaledH, `${stage.name} ${canvas.shortLabel} height fit`).toBeLessThanOrEqual(
          stage.height - 48 + 1,
        )
      }

      const autoCanvas = resolveCardCanvas({ preset: 'auto' })
      const autoScale = computeStageFitScale(autoCanvas, stage.width, stage.height, stage.isNarrow)
      expect(autoCanvas.logicalWidth * autoScale).toBeLessThanOrEqual(stage.width - 56 + 1)
      expect(autoScale).toBe(computeStageFitScale(autoCanvas, stage.width, 320, stage.isNarrow))
    }

    const galleryGap = 18
    for (const stage of stages) {
      const availW = Math.max(120, stage.width - 56)
      const availH = Math.max(180, stage.height - 84)
      for (const size of fixedSizes) {
        const canvas = resolveCardCanvas(size)
        const minCardW = canvas.logicalWidth > 420 ? 350 : 260
        const maxColsByWidth = Math.max(
          1,
          Math.floor((availW + galleryGap) / (minCardW + galleryGap)),
        )
        for (const pageCount of [2, 3, 4]) {
          const scale = computeGalleryFitScale(canvas, stage.width, stage.height, pageCount)
          const cols = Math.min(3, Math.max(1, pageCount), maxColsByWidth)
          const totalWidth = canvas.logicalWidth * scale * cols + (cols - 1) * galleryGap
          const scaledH = (canvas.logicalHeight ?? 0) * scale

          expect(scale).toBeGreaterThanOrEqual(0.32)
          expect(scale).toBeLessThanOrEqual(0.86)
          expect(totalWidth).toBeLessThanOrEqual(availW + 1)
          expect(scaledH).toBeLessThanOrEqual(availH + 1)
        }
      }
    }

    const portraitCanvas = resolveCardCanvas({ preset: '3:4' })
    expect(
      portraitCanvas.logicalWidth * computeGalleryFitScale(portraitCanvas, 784, 752, 4),
    ).toBeGreaterThanOrEqual(260)
    expect(
      portraitCanvas.logicalWidth * computeGalleryFitScale(portraitCanvas, 1080, 752, 4),
    ).toBeGreaterThanOrEqual(260)
    expect(computeGalleryFitScale(portraitCanvas, 200, 500, 2)).toBe(0.4)
    expect(
      portraitCanvas.logicalWidth * computeGalleryFitScale(portraitCanvas, 200, 500, 2),
    ).toBeLessThanOrEqual(200 - 56)
  })
})
