import { API_ROUTES } from '../../shared/constants.ts'
import { FONT_PAIR_MAP, type FontPairingSpec, formatCustomFontFamily } from '../../shared/fonts.ts'
import type { CustomFontEntry } from '../../shared/schema.ts'

const SHEET_LOAD_TIMEOUT_MS = 4000

const fontSheets = new Map<string, Promise<boolean>>()
const warmFontPairs = new Set<string>()
const loadedCustomFonts = new Map<string, { readonly key: string; readonly face: FontFace }>()
let didPreconnect = false

export type FontSheetSpec = {
  readonly googleFontQuery?: string
  readonly stylesheetUrls?: readonly string[]
}

function makeLink(rel: string, href: string, cors: boolean): HTMLLinkElement {
  const link = document.createElement('link')
  link.rel = rel
  link.href = href
  if (cors) link.crossOrigin = 'anonymous'
  return link
}

export function ensurePreconnect(): void {
  if (didPreconnect || typeof document === 'undefined') return
  didPreconnect = true
  for (const h of ['fonts.googleapis.com', 'fonts.gstatic.com', 'cdn.jsdelivr.net']) {
    document.head.appendChild(makeLink('preconnect', `https://${h}`, h !== 'fonts.googleapis.com'))
  }
}

export function ensureSheet(
  key: string,
  href: string,
  timeoutMs = SHEET_LOAD_TIMEOUT_MS,
): Promise<boolean> {
  const existing = fontSheets.get(key)
  if (existing) return existing
  if (document.querySelector(`link[data-fc-font=${JSON.stringify(key)}]`)) {
    return Promise.resolve(true)
  }
  let failed = false
  let settled = false
  const p = new Promise<boolean>((resolve) => {
    const link = makeLink('stylesheet', href, true)
    link.referrerPolicy = 'no-referrer'
    link.dataset.fcFont = key
    let timer: ReturnType<typeof setTimeout> | undefined
    const cleanup = () => {
      if (timer !== undefined) {
        clearTimeout(timer)
        timer = undefined
      }
      link.onload = link.onerror = null
    }
    const fail = () => {
      if (settled) return
      settled = true
      failed = true
      cleanup()
      fontSheets.delete(key)
      link.remove()
      resolve(false)
    }
    link.onload = () => {
      if (settled) return
      settled = true
      cleanup()
      resolve(true)
    }
    link.onerror = fail
    timer = setTimeout(fail, timeoutMs)
    try {
      document.head.appendChild(link)
    } catch {
      fail()
    }
  })
  if (!failed) fontSheets.set(key, p)
  return p
}

export async function waitForPendingFontSheets(
  timeoutMs = 2500,
  signal?: AbortSignal,
): Promise<void> {
  if (fontSheets.size === 0 || signal?.aborted) return
  let timer: ReturnType<typeof setTimeout> | undefined
  let onAbort: (() => void) | undefined
  try {
    await Promise.race([
      Promise.allSettled([...fontSheets.values()]),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs)
        if (signal) {
          onAbort = () => resolve()
          signal.addEventListener('abort', onAbort, { once: true })
        }
      }),
    ])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
    if (signal && onAbort) signal.removeEventListener('abort', onAbort)
  }
}

export function loadSpecSheets(spec: FontSheetSpec | undefined): Promise<boolean>[] {
  if (!spec) return []
  const ps = spec.stylesheetUrls?.map((href) => ensureSheet(href, href)) ?? []
  if (spec.googleFontQuery) {
    for (const part of spec.googleFontQuery.split('&family=')) {
      ps.push(
        ensureSheet(`gf:${part}`, `https://fonts.googleapis.com/css2?family=${part}&display=swap`),
      )
    }
  }
  return ps
}

export const pairFontSpecs = (pair: FontPairingSpec): readonly [string, string] => [
  `700 24px ${pair.titleFamily}`,
  `400 16px ${pair.bodyFamily}`,
]

export const uniqueFontSample = (sampleText?: string): string =>
  sampleText ? [...new Set(sampleText)].slice(0, 120).join('') : ''

export function isFontPairWarm(id: string): boolean {
  return warmFontPairs.has(id)
}

export function warmPairSheets(id: string, pair: FontPairingSpec): Promise<boolean> {
  const all = loadSpecSheets(pair)
  const n = pair.stylesheetUrls?.length
  return Promise.all(n ? all.slice(0, n) : all).then((ok) => {
    const allOk = ok.every(Boolean)
    if (allOk) warmFontPairs.add(id)
    return allOk
  })
}

export async function preloadFontPair(fontPairId: string, sampleText?: string): Promise<void> {
  const pair = FONT_PAIR_MAP.get(fontPairId)
  if (!pair || typeof document === 'undefined') return
  ensurePreconnect()
  await warmPairSheets(fontPairId, pair)
  const sample = uniqueFontSample(sampleText)
  if (sample && typeof document.fonts?.load === 'function') {
    await Promise.allSettled(pairFontSpecs(pair).map((font) => document.fonts.load(font, sample)))
  }
}

export function ensureCustomFontFaces(customFonts: readonly CustomFontEntry[]): void {
  if (typeof document === 'undefined' || typeof FontFace === 'undefined') return
  const active = new Map<
    string,
    { readonly font: CustomFontEntry; readonly fam: string; readonly key: string }
  >()
  for (const font of customFonts) {
    const fam = formatCustomFontFamily(font.family)
    if (!fam) continue
    active.set(font.id, { font, fam, key: `${font.id}:${fam}` })
  }
  for (const [id, loaded] of loadedCustomFonts.entries()) {
    const next = active.get(id)
    if (!next || next.key !== loaded.key) {
      document.fonts?.delete?.(loaded.face)
      loadedCustomFonts.delete(id)
    }
  }
  for (const [id, { font, fam, key }] of active.entries()) {
    if (loadedCustomFonts.has(id)) continue
    const url = `${API_ROUTES.fonts}/${encodeURIComponent(font.fileName)}`
    const ff = new FontFace(fam, `url(${url})`)
    loadedCustomFonts.set(id, { key, face: ff })
    void ff
      .load()
      .then((loaded) => {
        const cur = loadedCustomFonts.get(id)
        if (!cur || cur.key !== key || cur.face !== ff) return
        if (loaded !== ff) loadedCustomFonts.set(id, { key, face: loaded })
        document.fonts?.add?.(loaded)
      })
      .catch(() => {
        const cur = loadedCustomFonts.get(id)
        if (cur && cur.key === key && cur.face === ff) {
          loadedCustomFonts.delete(id)
        }
      })
  }
}
