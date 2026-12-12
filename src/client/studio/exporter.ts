import {
  API_ROUTES,
  appendWorkspaceQuery,
  CARD_LOGICAL_WIDTH,
  type ExportFormat,
  type ExportScale,
  memoSet,
  pad2,
  sanitizeFileNameBase,
} from '../../shared/constants.ts'
import { FONT_PAIRINGS, sanitizeFontFamily } from '../../shared/fonts.ts'
import { type CustomFontEntry, SAFE_ASSET_IMAGE_RE } from '../../shared/schema.ts'
import { createZipArchive, type ZipEntryInput } from '../../shared/zip.ts'
import { waitForPendingFontSheets } from './font-loader.ts'
import css from './Studio.module.css'
import { arrayBufferToBase64, isAbortError, linkAbortSignal } from './studio-utils.ts'

export interface ExportContext {
  readonly fontCss: string
  readonly cardCss?: string
}

export function extractClassCssRules(rawCss: string, className: string): string {
  const needle = `.${className}`
  let pos = 0
  while ((pos = rawCss.indexOf(needle, pos)) !== -1) {
    let i = pos + needle.length
    while (i < rawCss.length && rawCss.charCodeAt(i) <= 32) i += 1
    if (rawCss[i] !== '{') {
      pos = i
      continue
    }
    let depth = 0
    let q = ''
    for (; i < rawCss.length; i += 1) {
      const ch = rawCss[i]!
      if (q) {
        if (ch === '\\') i += 1
        else if (ch === q) q = ''
      } else if (ch === "'" || ch === '"') q = ch
      else if (ch === '{') depth += 1
      else if (ch === '}' && --depth === 0) return rawCss.slice(pos, i + 1)
    }
    break
  }
  return ''
}

let cardCssCache: readonly [string, string] | null = null

export function collectCardExportCss(): string {
  const cls = css.richBody
  if (!cls || typeof document === 'undefined') return ''
  for (const s of document.querySelectorAll('style')) {
    const t = s.textContent ?? ''
    if (!t.includes(`.${cls}`)) continue
    if (cardCssCache?.[0] === t) return cardCssCache[1]
    const res = extractClassCssRules(t, cls)
    if (res) {
      cardCssCache = [t, res]
      return res
    }
  }
  return ''
}

export interface RasterizeOptions {
  readonly format: ExportFormat
  readonly scale: ExportScale
  readonly logicalWidth?: number
  readonly outputWidth?: number
  readonly outputHeight?: number
  readonly customFonts?: readonly CustomFontEntry[]
  readonly exportContext?: ExportContext
  readonly workspaceDir?: string
  readonly signal?: AbortSignal
}

export type ExportOptions = RasterizeOptions

export interface RasterizedPage {
  readonly pageNumber: number
  readonly width: number
  readonly height: number
  readonly blob: Blob
  readonly mime: string
  readonly ext: ExportFormat
}

async function raceTimeout(task: Promise<unknown>, ms: number): Promise<void> {
  try {
    await Promise.race([task, new Promise<void>((r) => setTimeout(r, ms))])
  } catch {}
}

function renderCanvasToBlob(
  width: number,
  height: number,
  draw: (ctx: CanvasRenderingContext2D) => void,
  mime: string,
  quality?: number,
): Promise<Blob> {
  return withCanvas2D(width, height, (ctx, canvas) => {
    draw(ctx)
    return new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('CANVAS_ENCODE_FAILED'))),
        mime,
        quality,
      )
    })
  })
}

export async function withCanvas2D<T>(
  width: number,
  height: number,
  run: (ctx: CanvasRenderingContext2D, canvas: HTMLCanvasElement) => Promise<T> | T,
): Promise<T> {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  try {
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('CANVAS_ENCODE_FAILED')
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    return await run(ctx, canvas)
  } finally {
    canvas.width = 0
    canvas.height = 0
  }
}

export function loadHtmlImage(src: string, timeoutMs?: number): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image()
    img.decoding = 'sync'
    const timer = timeoutMs ? setTimeout(() => resolve(null), timeoutMs) : undefined
    const done = (res: HTMLImageElement | null) => {
      if (timer !== undefined) clearTimeout(timer)
      resolve(res)
    }
    img.onload = () => done(img)
    img.onerror = () => done(null)
    img.src = src
  })
}

async function waitForDocumentFonts(): Promise<void> {
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    await raceTimeout(document.fonts.ready, 1500)
  }
}

async function waitForNodeImages(node: HTMLElement): Promise<void> {
  await Promise.all(
    [...node.querySelectorAll('img')].map((img) =>
      img.complete && img.naturalWidth > 0 ? 0 : raceTimeout(img.decode(), 2000),
    ),
  )
}

const customFontCssCache = new Map<string, string>()
const webFontDataUrlCache = new Map<string, string>()
type ParsedWebFont = readonly [
  family: string,
  weight: string,
  style: string,
  unicodeRange: string,
  url: string,
]
const sheetFontRulesCache = new WeakMap<
  CSSStyleSheet,
  readonly [number, readonly string[], readonly ParsedWebFont[]]
>()
const assetDataUrlCache = new Map<string, string>()
const MAX_CUSTOM_FONT_CACHE = 8
const MAX_WEBFONT_CACHE = 256
const MAX_ASSET_CACHE = 64

const nativeToWellFormed: unknown = Reflect.get(String.prototype, 'toWellFormed')

export function scrubInvalidSurrogates(value: string): string {
  if (typeof nativeToWellFormed === 'function') {
    return String(nativeToWellFormed.call(value))
  }
  return value.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]|[\uD800-\uDFFF]/g, (m) =>
    m.length === 2 ? m : '\uFFFD',
  )
}
const ALLOWED_WEBFONT_PREFIXES = [
  'https://fonts.gstatic.com/',
  ...FONT_PAIRINGS.flatMap((p) => p.stylesheetUrls ?? []).map((u) =>
    u.replace(/[^/]+$/, u.includes('wenkai') ? 'files/' : ''),
  ),
]

const isAllowedWebFontUrl = (url: string): boolean =>
  /^https:\/\/[^\s'")?#]+$/.test(url) &&
  ALLOWED_WEBFONT_PREFIXES.some((p, i) => {
    if (!url.startsWith(p) || url.length <= p.length) return false
    return i === 0 || /^[\w.-]+\.woff2$/.test(url.slice(p.length))
  })

export async function mapPool<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
  signal?: AbortSignal,
): Promise<R[]> {
  const out = new Array<R>(items.length)
  let next = 0
  const runWorker = async () => {
    while (next < items.length) {
      throwIfAborted(signal)
      const i = next++
      out[i] = await fn(items[i]!, i)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, runWorker))
  return out
}

function collectUsedFontFamilies(nodes: readonly HTMLElement[]): Set<string> {
  const families = new Set<string>()
  const addStack = (stack: string) => {
    if (!stack) return
    for (const part of stack.match(/(?:'(?:\\.|[^'])*'|"(?:\\.|[^"])*"|[^,])+/g) ?? []) {
      const clean = sanitizeFontFamily(part).toLowerCase()
      if (clean) families.add(clean)
    }
  }
  for (const node of nodes) {
    addStack(node.style.fontFamily)
    if (typeof getComputedStyle === 'function') {
      try {
        addStack(getComputedStyle(node).fontFamily)
      } catch {}
    }
    for (const el of node.querySelectorAll<HTMLElement>('[style]')) {
      addStack(el.style.fontFamily)
      addStack(el.style.getPropertyValue('--tf'))
    }
  }
  return families
}

function collectUsedCodePoints(nodes: readonly HTMLElement[]): Set<number> {
  const cps = new Set<number>()
  for (const node of nodes) {
    const text = node.textContent ?? ''
    for (const ch of text) {
      const cp = ch.codePointAt(0)
      if (cp !== undefined) cps.add(cp)
    }
  }
  return cps
}

function unicodeRangeIntersects(rangeStr: string, codePoints: ReadonlySet<number>): boolean {
  const trimmed = rangeStr.trim()
  if (!trimmed || codePoints.size === 0) return true
  for (const token of trimmed.split(',')) {
    const m = /^U\+([0-9A-Fa-f?]+)(?:-([0-9A-Fa-f]+))?$/i.exec(token.trim())
    if (!m) continue
    let start: number
    let end: number
    const raw = m[1]!
    const parseHex = (s: string) => Number.parseInt(s, 16)
    start = parseHex(raw.replace(/\?/g, '0'))
    end = m[2] ? parseHex(m[2]) : raw.includes('?') ? parseHex(raw.replace(/\?/g, 'F')) : start
    for (const cp of codePoints) {
      if (cp >= start && cp <= end) return true
    }
  }
  return false
}

async function fetchBufferDataUrl(
  url: string,
  mime: string,
  init: RequestInit,
): Promise<string | null> {
  const res = await fetch(url, init)
  if (!res.ok) return null
  const buf = await res.arrayBuffer()
  if (buf.byteLength === 0) return null
  return `data:${mime};base64,${arrayBufferToBase64(buf)}`
}

function formatFontFaceRule(family: string, decls: string): string {
  return `@font-face { font-family: '${family.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'; ${decls} }`
}

export function throwIfAborted(signal?: AbortSignal): void {
  if (!signal?.aborted) return
  const err = new Error('EXPORT_ABORTED')
  err.name = 'AbortError'
  throw err
}

export async function collectCustomFontCss(
  customFonts: readonly CustomFontEntry[] | undefined,
  usedFamilies: ReadonlySet<string>,
  signal?: AbortSignal,
): Promise<string[]> {
  if (!customFonts || customFonts.length === 0) return []
  const rules: string[] = []
  for (const font of customFonts) {
    throwIfAborted(signal)
    const clean = sanitizeFontFamily(font.family).toLowerCase()
    if (!clean || !usedFamilies.has(clean)) {
      continue
    }
    const cacheKey = `${font.id}:${font.fileName}:${font.family}`
    const cached = customFontCssCache.get(cacheKey)
    if (cached) {
      memoSet(customFontCssCache, cacheKey, cached, MAX_CUSTOM_FONT_CACHE)
      rules.push(cached)
      continue
    }
    try {
      const mime =
        font.format === 'woff2'
          ? 'font/woff2'
          : font.format === 'opentype'
            ? 'font/otf'
            : 'font/ttf'
      const dataUrl = await fetchBufferDataUrl(
        `${API_ROUTES.fonts}/${encodeURIComponent(font.fileName)}`,
        mime,
        { credentials: 'same-origin', signal },
      )
      throwIfAborted(signal)
      if (!dataUrl) continue
      const rule = formatFontFaceRule(
        font.family,
        `src: url('${dataUrl}') format('${font.format}'); font-display: swap;`,
      )
      memoSet(customFontCssCache, cacheKey, rule, MAX_CUSTOM_FONT_CACHE)
      rules.push(rule)
    } catch (err) {
      if (isAbortError(err, signal)) throw err
    }
  }
  return rules
}

function getParsedSheetFonts(sheet: CSSStyleSheet) {
  const cssRules = sheet.cssRules
  if (!cssRules) return null
  const cached = sheetFontRulesCache.get(sheet)
  if (cached && cached[0] === cssRules.length) return cached
  const inline: string[] = []
  const web: ParsedWebFont[] = []
  for (const rule of [...cssRules]) {
    if (rule.type !== CSSRule.FONT_FACE_RULE) continue
    const text = rule.cssText
    if (text.includes('data:')) {
      inline.push(text)
      continue
    }
    const st = (rule as CSSFontFaceRule).style
    const prop = (k: string) => st.getPropertyValue(k).trim()
    const family = prop('font-family')
      .replace(/^['"]|['"]$/g, '')
      .trim()
    const rawUrl = /url\(\s*['"]?([^'")\s]+)['"]?\s*\)/.exec(prop('src'))?.[1] ?? ''
    let url = ''
    if (rawUrl) {
      try {
        url = new URL(rawUrl, sheet.href || undefined).href
      } catch {}
    }
    if (family && isAllowedWebFontUrl(url)) {
      web.push([
        family,
        prop('font-weight') || '400',
        prop('font-style') || 'normal',
        prop('unicode-range'),
        url,
      ])
    }
  }
  const entry = [cssRules.length, inline, web] as const
  sheetFontRulesCache.set(sheet, entry)
  return entry
}

async function collectEmbeddedFontCss(
  nodes: readonly HTMLElement[],
  customFonts?: readonly CustomFontEntry[],
  signal?: AbortSignal,
): Promise<string> {
  const usedFamilies = collectUsedFontFamilies(nodes)
  const codePoints = collectUsedCodePoints(nodes)
  const rules: string[] = []
  const pendingWebFonts: ParsedWebFont[] = []
  const seenKeys = new Set<string>()

  if (typeof document !== 'undefined') {
    for (const sheet of [...document.styleSheets]) {
      try {
        const parsed = getParsedSheetFonts(sheet)
        if (!parsed) continue
        rules.push(...parsed[1])
        for (const item of parsed[2]) {
          if (
            !usedFamilies.has(sanitizeFontFamily(item[0]).toLowerCase()) ||
            !unicodeRangeIntersects(item[3], codePoints)
          ) {
            continue
          }
          const dedupKey = `${item[0]}|${item[1]}|${item[2]}|${item[4]}`
          if (seenKeys.has(dedupKey)) continue
          seenKeys.add(dedupKey)
          pendingWebFonts.push(item)
        }
      } catch {}
    }
  }

  if (pendingWebFonts.length > 0) {
    const resolved = await mapPool(
      pendingWebFonts,
      8,
      async ([family, weight, style, unicodeRange, url]) => {
        const isWoff2 = url.endsWith('.woff2')
        let dataUrl = webFontDataUrlCache.get(url)
        if (!dataUrl) {
          const { controller: ctrl, cleanup } = linkAbortSignal(signal)
          let timedOut = false
          const timer = setTimeout(() => {
            timedOut = true
            ctrl.abort()
          }, 4000)
          try {
            const fetched = await fetchBufferDataUrl(url, isWoff2 ? 'font/woff2' : 'font/ttf', {
              mode: 'cors',
              credentials: 'omit',
              signal: ctrl.signal,
            })
            if (!fetched) return ''
            dataUrl = fetched
            memoSet(webFontDataUrlCache, url, dataUrl, MAX_WEBFONT_CACHE)
          } catch (err) {
            if (signal?.aborted || (!timedOut && isAbortError(err, signal))) throw err
            return ''
          } finally {
            clearTimeout(timer)
            cleanup()
          }
        }
        const format = isWoff2 ? 'woff2' : 'truetype'
        const rangeDecl = unicodeRange ? ` unicode-range: ${unicodeRange};` : ''
        return formatFontFaceRule(
          family,
          `font-style: ${style}; font-weight: ${weight}; src: url('${dataUrl}') format('${format}');${rangeDecl}`,
        )
      },
      signal,
    )
    for (const r of resolved) {
      if (r) rules.push(r)
    }
  }

  rules.push(...(await collectCustomFontCss(customFonts, usedFamilies, signal)))
  return rules.join('\n')
}

export async function prepareExportContext(
  nodes: readonly HTMLElement[],
  customFonts?: readonly CustomFontEntry[],
  signal?: AbortSignal,
): Promise<ExportContext> {
  throwIfAborted(signal)
  await waitForPendingFontSheets(2500, signal)
  throwIfAborted(signal)
  await waitForDocumentFonts()
  throwIfAborted(signal)
  const fontCss = await collectEmbeddedFontCss(nodes, customFonts, signal)
  return { fontCss, cardCss: collectCardExportCss() }
}

async function inlineImgSources(
  clone: HTMLElement,
  signal?: AbortSignal,
  workspaceDir?: string,
): Promise<void> {
  const imgs = [...clone.querySelectorAll('img')]
  for (const img of imgs) {
    throwIfAborted(signal)
    const src = (img.getAttribute('src') ?? '').trim()
    if (!src || src.startsWith('data:') || src.includes('#')) continue
    const qIdx = src.indexOf('?')
    const assetPath = qIdx === -1 ? src : src.slice(0, qIdx)
    if (!SAFE_ASSET_IMAGE_RE.test(assetPath)) continue
    if (qIdx !== -1) {
      const params = new URLSearchParams(src.slice(qIdx + 1))
      if ([...params.keys()].some((k) => k !== 'workspace')) continue
    }
    const fetchSrc = appendWorkspaceQuery(src, workspaceDir)
    const cached = assetDataUrlCache.get(fetchSrc)
    if (cached) {
      memoSet(assetDataUrlCache, fetchSrc, cached, MAX_ASSET_CACHE)
      img.setAttribute('src', cached)
      continue
    }
    try {
      const res = await fetch(fetchSrc, { credentials: 'same-origin', signal })
      if (!res.ok) continue
      const blob = await res.blob()
      throwIfAborted(signal)
      const mime = blob.type.split(';', 1)[0]!.trim().toLowerCase()
      if (!mime.startsWith('image/')) continue
      const b64 = await blobToBase64(blob)
      throwIfAborted(signal)
      if (!b64) continue
      const dataUrl = `data:${mime};base64,${b64}`
      memoSet(assetDataUrlCache, fetchSrc, dataUrl, MAX_ASSET_CACHE)
      img.setAttribute('src', dataUrl)
    } catch (err) {
      if (isAbortError(err, signal)) throw err
    }
  }
}

export async function rasterizeCardElement(
  sourceEl: HTMLElement,
  pageNumber: number,
  options: RasterizeOptions,
): Promise<RasterizedPage> {
  throwIfAborted(options.signal)
  if (!options.exportContext) {
    await waitForPendingFontSheets(2500, options.signal)
    throwIfAborted(options.signal)
    await waitForDocumentFonts()
    throwIfAborted(options.signal)
  }
  await waitForNodeImages(sourceEl)
  throwIfAborted(options.signal)

  const logicalWidth =
    options.logicalWidth ?? (Math.round(sourceEl.offsetWidth) || CARD_LOGICAL_WIDTH)
  const logicalHeight = Math.max(
    120,
    Math.round(sourceEl.offsetHeight || sourceEl.scrollHeight || 480),
  )

  const clone = sourceEl.cloneNode(true) as HTMLElement
  clone.style.transform = 'none'
  clone.style.margin = '0'
  clone.style.width = `${logicalWidth}px`
  clone.style.height = `${logicalHeight}px`
  await inlineImgSources(clone, options.signal, options.workspaceDir)
  throwIfAborted(options.signal)

  const rawFontCss =
    options.exportContext?.fontCss ??
    (await collectEmbeddedFontCss([sourceEl], options.customFonts, options.signal))
  throwIfAborted(options.signal)
  const rawCardCss = options.exportContext?.cardCss ?? collectCardExportCss()
  const safeCss = `${rawFontCss}${rawCardCss ? `\n${rawCardCss}` : ''}`.replace(
    /]]>/g,
    ']]]]><![CDATA[>',
  )
  const serializedHtml = scrubInvalidSurrogates(
    new XMLSerializer()
      .serializeToString(clone)
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, ''),
  )
  const svgMarkup = scrubInvalidSurrogates(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${logicalWidth}" height="${logicalHeight}" viewBox="0 0 ${logicalWidth} ${logicalHeight}">` +
      `<defs><style type="text/css"><![CDATA[${safeCss} *, *::before, *::after { box-sizing: border-box; }]]></style></defs>` +
      `<foreignObject x="0" y="0" width="${logicalWidth}" height="${logicalHeight}">` +
      `<div xmlns="http://www.w3.org/1999/xhtml" style="width:${logicalWidth}px;height:${logicalHeight}px;margin:0;padding:0;overflow:hidden;">` +
      `${serializedHtml}</div></foreignObject></svg>`,
  )

  throwIfAborted(options.signal)

  const svgUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgMarkup)}`
  const img = await loadHtmlImage(svgUrl)
  if (!img) throw new Error('SVG_RASTER_FAILED')

  const rawW = options.outputWidth ?? Math.round(logicalWidth * options.scale)
  const rawH = options.outputHeight ?? Math.round(logicalHeight * (rawW / logicalWidth))
  const fit = Math.min(
    1,
    16384 / Math.max(1, rawW, rawH),
    Math.sqrt(48_000_000 / Math.max(1, rawW * rawH)),
  )
  const outW = Math.max(1, Math.floor(rawW * fit))
  const outH = Math.max(1, Math.floor(rawH * fit))
  const mime = `image/${options.format === 'jpg' ? 'jpeg' : options.format}`
  const blob = await renderCanvasToBlob(
    outW,
    outH,
    (ctx) => {
      if (options.format === 'jpg') {
        ctx.fillStyle = '#FFFFFF'
        ctx.fillRect(0, 0, outW, outH)
      }
      ctx.scale(outW / logicalWidth, outH / logicalHeight)
      ctx.drawImage(img, 0, 0, logicalWidth, logicalHeight)
    },
    mime,
    options.format === 'jpg' ? 0.94 : options.format === 'webp' ? 0.92 : undefined,
  )

  return {
    pageNumber,
    width: outW,
    height: outH,
    blob,
    mime,
    ext: options.format,
  }
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer()
  return arrayBufferToBase64(buf)
}

export function buildExportFileName(
  title: string,
  pageNumber: number,
  ext: string,
  fallbackPrefix = '方寸卡片',
): string {
  const stamp = new Date().toISOString().slice(0, 10)
  const stem = sanitizeFileNameBase(title, `${fallbackPrefix}-${stamp}`, 48)
  return ext === 'zip' ? `${stem}.zip` : `${stem}-${pad2(pageNumber)}.${ext}`
}

export function triggerBrowserDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  a.style.display = 'none'
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
}

export async function packPagesToZipBlob(
  title: string,
  pages: readonly RasterizedPage[],
  prefix = '',
  fallbackPrefix = '方寸卡片',
): Promise<Blob> {
  const entries: ZipEntryInput[] = await Promise.all(
    pages.map(async (pg) => ({
      name: `${prefix}${buildExportFileName(title, pg.pageNumber, pg.ext, fallbackPrefix)}`,
      data: new Uint8Array(await pg.blob.arrayBuffer()),
    })),
  )
  const zipBytes = createZipArchive(entries)
  return new Blob([zipBytes as unknown as BlobPart], { type: 'application/zip' })
}

export async function copyBlobToClipboard(blob: Blob): Promise<void> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.clipboard?.write ||
    typeof ClipboardItem === 'undefined'
  ) {
    throw new Error('CLIPBOARD_UNSUPPORTED')
  }
  let pngBlob = blob
  if (blob.type !== 'image/png') {
    const bmp = await createImageBitmap(blob)
    try {
      pngBlob = await renderCanvasToBlob(
        bmp.width,
        bmp.height,
        (ctx) => ctx.drawImage(bmp, 0, 0),
        'image/png',
      )
    } finally {
      bmp.close()
    }
  }
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })])
}

export async function copyTextToClipboard(text: string): Promise<void> {
  if (typeof navigator !== 'undefined' && typeof navigator.clipboard?.writeText === 'function') {
    await navigator.clipboard.writeText(text)
    return
  }
  if (
    typeof document === 'undefined' ||
    typeof document.execCommand !== 'function' ||
    !document.body
  ) {
    throw new Error('CLIPBOARD_UNSUPPORTED')
  }
  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.setAttribute('readonly', '')
  textarea.style.position = 'fixed'
  textarea.style.left = '-9999px'
  textarea.style.top = '0'
  textarea.style.opacity = '0'
  document.body.appendChild(textarea)
  try {
    textarea.focus({ preventScroll: true })
    textarea.select()
    textarea.setSelectionRange?.(0, text.length)
    if (!document.execCommand('copy')) {
      throw new Error('CLIPBOARD_UNSUPPORTED')
    }
  } finally {
    textarea.remove()
  }
}
