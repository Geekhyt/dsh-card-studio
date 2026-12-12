import {
  type BuiltinSizePresetId,
  type CardKind,
  type CardSize,
  type CornerPosition,
  clampCustomPx,
  DEFAULT_CUSTOM_HEIGHT,
  DEFAULT_CUSTOM_WIDTH,
  type DensityLevel,
  type ExportFormat,
  type ExportScale,
  isBuiltinSizePreset,
  MAX_SAVED_CUSTOM_SIZES,
  type PageNumberStyle,
  pad2,
  resolveCardCanvas,
  type SavedCustomSize,
  type SurfaceMode,
  sliceCodePoints,
  type TextAlignMode,
  type TextDirectionMode,
  type TimestampFormat,
  WINDOWS_RESERVED_STEM_RE,
} from './constants.ts'
import { reorderItems } from './image-layout.ts'
import { splitSinglePageIntoPages } from './paginator.ts'

export type TemplateId = 'note' | 'quote' | 'article' | 'qa' | 'list' | 'cover' | 'post'

export type FontPairId =
  | 'wenkai'
  | 'songya'
  | 'heijian'
  | 'deyi'
  | 'fangsong'
  | 'xinzhisong'
  | 'xiaowei'
  | 'kaishu'

export type ThemeSeries = 'tianguang' | 'nihong' | 'mose' | 'guose' | 'zhigan' | 'mesh' | 'custom'

export type ThemeBackground =
  | { readonly type: 'solid'; readonly color: string }
  | { readonly type: 'linear'; readonly angle: number; readonly stops: readonly string[] }
  | { readonly type: 'mesh'; readonly colors: readonly string[]; readonly seed: number }
  | {
      readonly type: 'paper'
      readonly color: string
      readonly pattern: 'grain' | 'kraft' | 'grid' | 'ruled' | 'cyanotype' | 'blackcard'
    }
  | {
      readonly type: 'image'
      readonly dataUrl: string
      readonly blur: number
      readonly dim: number
    }

export interface ThemeDefinition {
  readonly schema: 1
  readonly id: string
  readonly name: {
    readonly 'zh-CN': string
    readonly 'zh-TW'?: string
    readonly en: string
  }
  readonly series: ThemeSeries
  readonly background: ThemeBackground
  readonly tone: 'light' | 'dark'
  readonly ink: string
  readonly inkMuted: string
  readonly accent: string
  readonly surface: {
    readonly fill: string
    readonly opacity: number
  }
}

export type ImageFitMode = 'cover' | 'contain'
export type ImageAspectMode = 'auto' | '16:9' | '4:3' | '1:1' | '3:4'
export type ImageColsMode = 'auto' | 1 | 2 | 3

export interface CardImageItem {
  readonly id: string
  readonly src: string
  readonly alt?: string
  readonly hash?: string
  readonly posX?: number
  readonly posY?: number
}

export interface CardPageContent {
  readonly id: string
  readonly title: string
  readonly markdown: string
  readonly images: readonly CardImageItem[]
}

export const MAX_CARD_PAGES = 20

export interface CardTypography {
  readonly fontPair: FontPairId | string
  readonly titleFontOverride?: string | null
  readonly bodyFontOverride?: string | null
  readonly fontSize: number
  readonly letterSpacing: number
  readonly lineHeight: number
  readonly paragraphSpacing: number
  readonly align: TextAlignMode
  readonly direction: TextDirectionMode
}

export type AvatarMode = 'image' | 'text' | 'emoji' | 'none'
export type AvatarShape = 'circle' | 'rounded' | 'square'

export interface CardFootnoteOverride {
  readonly author?: string
  readonly handle?: string
  readonly avatarMode?: AvatarMode
  readonly avatarShape?: AvatarShape
  readonly avatarText?: string
  readonly avatarEmoji?: string
  readonly avatarImage?: string | null
  readonly footnoteText?: string
  readonly qrLabel?: string
}

export interface ResolvedCardFootnote {
  readonly author: string
  readonly handle: string
  readonly avatarMode: AvatarMode
  readonly avatarShape: AvatarShape
  readonly avatarText: string
  readonly avatarEmoji: string
  readonly avatarImage: string | null
  readonly footnoteText: string
  readonly qrLabel: string
  readonly accentColor: string
}

export interface CardElements {
  readonly signature: boolean
  readonly timestamp: TimestampFormat
  readonly timestampText?: string
  readonly pageNumber: PageNumberStyle
  readonly qrcode: string | null
  readonly cornerMark: { readonly text: string; readonly position: CornerPosition } | null
  readonly showTitle: boolean
  readonly showFooter: boolean
  readonly imagePosition: 'top' | 'bottom'
  readonly imageGap: DensityLevel
  readonly imageRadius: DensityLevel
  readonly imageFit?: ImageFitMode
  readonly imageAspect?: ImageAspectMode
  readonly imageCols?: ImageColsMode
  readonly imageScale?: number
  readonly imageHeight?: number | null
  readonly footnote?: CardFootnoteOverride
}

export type CardSource = { readonly type: 'manual' }

export interface CardOverrides {
  readonly background?: ThemeBackground | null
  readonly padding?: DensityLevel
  readonly radius?: DensityLevel
  readonly highlightColor?: string
}

export interface CardDocument {
  readonly schema: 1
  readonly id: string
  readonly kind: CardKind
  readonly title: string
  readonly template: TemplateId
  readonly size: CardSize
  readonly paginate: boolean
  readonly theme: string
  readonly surface: SurfaceMode
  readonly typography: CardTypography
  readonly content: {
    readonly markdown: string
    readonly images: readonly CardImageItem[]
    readonly pages: readonly CardPageContent[]
  }
  readonly elements: CardElements
  readonly brand: string
  readonly source: CardSource
  readonly overrides?: CardOverrides
  readonly createdAt: string
  readonly updatedAt: string
}

export interface BrandProfile {
  readonly id: string
  readonly name: string
  readonly author: string
  readonly handle: string
  readonly avatarMode?: AvatarMode
  readonly avatarShape?: AvatarShape
  readonly avatarText: string
  readonly avatarEmoji?: string
  readonly avatarImage: string | null
  readonly footnoteText?: string
  readonly qrLabel?: string
  readonly accentColor: string
  readonly defaultTheme: string
  readonly defaultFontPair: FontPairId | string
}

export interface CustomFontEntry {
  readonly id: string
  readonly family: string
  readonly fileName: string
  readonly format: 'truetype' | 'opentype' | 'woff2'
  readonly sizeBytes: number
  readonly addedAt: string
}

export interface UserSettings {
  readonly schema: 1
  readonly language: 'auto' | 'zh-CN' | 'zh-TW' | 'en'
  readonly defaultSize: BuiltinSizePresetId
  readonly defaultTemplate: TemplateId
  readonly defaultTheme: string
  readonly defaultTimestamp?: TimestampFormat
  readonly defaultExportFormat: ExportFormat
  readonly defaultExportScale: ExportScale
  readonly storageMode: 'workspace' | 'global'
  readonly activeBrandId: string
  readonly brands: readonly BrandProfile[]
  readonly recentColors: readonly string[]
  readonly pasteHintSeen: boolean
  readonly savedCustomSizes?: readonly SavedCustomSize[]
}

export const DEFAULT_BRAND: BrandProfile = {
  id: 'default',
  name: '默认名片',
  author: '你的署名',
  handle: '@你的账号',
  avatarMode: 'text',
  avatarShape: 'circle',
  avatarText: '方',
  avatarEmoji: '✦',
  avatarImage: null,
  footnoteText: '',
  qrLabel: '',
  accentColor: '#17191E',
  defaultTheme: 'tianguang/chenwu',
  defaultFontPair: 'wenkai',
}

export interface BrandDefaultLabels {
  readonly name: string
  readonly author: string
  readonly handle: string
  readonly avatarText: string
}

export function localizeBrandDefaults(
  brand: BrandProfile,
  defaults: BrandDefaultLabels,
): BrandProfile {
  const name = brand.name === DEFAULT_BRAND.name ? defaults.name : brand.name
  const author = brand.author === DEFAULT_BRAND.author ? defaults.author : brand.author
  const handle = brand.handle === DEFAULT_BRAND.handle ? defaults.handle : brand.handle
  const avatarText =
    brand.avatarText === DEFAULT_BRAND.avatarText ? defaults.avatarText : brand.avatarText
  if (
    name === brand.name &&
    author === brand.author &&
    handle === brand.handle &&
    avatarText === brand.avatarText
  ) {
    return brand
  }
  return { ...brand, name, author, handle, avatarText }
}

export function pickBrand(
  brands: readonly BrandProfile[],
  primaryId?: string,
  secondaryId?: string,
): BrandProfile {
  return (
    (primaryId ? brands.find((b) => b.id === primaryId) : undefined) ??
    (secondaryId ? brands.find((b) => b.id === secondaryId) : undefined) ??
    brands[0] ??
    DEFAULT_BRAND
  )
}

export function resolveCardFootnote(
  card: CardDocument,
  brand: BrandProfile,
  defaultQrLabel: string,
  defaultAvatarText = DEFAULT_BRAND.avatarText,
): ResolvedCardFootnote {
  const ov = card.elements.footnote
  const avatarImage = ov?.avatarImage !== undefined ? ov.avatarImage : brand.avatarImage
  const explicitMode = ov?.avatarMode ?? brand.avatarMode
  const avatarMode: AvatarMode = explicitMode ?? (avatarImage ? 'image' : 'text')
  const avatarShape: AvatarShape = ov?.avatarShape ?? brand.avatarShape ?? 'circle'
  return {
    author: ov?.author ?? brand.author,
    handle: ov?.handle ?? brand.handle,
    avatarMode,
    avatarShape,
    avatarText: ov?.avatarText ?? (brand.avatarText || defaultAvatarText),
    avatarEmoji: ov?.avatarEmoji ?? brand.avatarEmoji ?? '✦',
    avatarImage: avatarImage ?? null,
    footnoteText: ov?.footnoteText ?? brand.footnoteText ?? '',
    qrLabel: ov?.qrLabel ?? (brand.qrLabel || defaultQrLabel),
    accentColor: brand.accentColor || '#17191E',
  }
}

export const DEFAULT_SETTINGS: UserSettings = {
  schema: 1,
  language: 'auto',
  defaultSize: '3:4',
  defaultTemplate: 'article',
  defaultTheme: 'tianguang/chenwu',
  defaultExportFormat: 'png',
  defaultExportScale: 3,
  storageMode: 'workspace',
  activeBrandId: 'default',
  brands: [DEFAULT_BRAND],
  recentColors: ['#C8452D', '#2F4B6E', '#3D7A5A', '#F2B134', '#D9C7DD', '#1C1B19'],
  pasteHintSeen: false,
  savedCustomSizes: [],
}

const HEX_COLOR_3_RE = /^#[0-9a-fA-F]{3}$/
const HEX_COLOR_6_RE = /^#[0-9a-fA-F]{6}$/

export function normalizeHexColor(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (HEX_COLOR_6_RE.test(trimmed)) return trimmed.toUpperCase()
  if (HEX_COLOR_3_RE.test(trimmed)) {
    const u = trimmed.toUpperCase()
    return `#${u[1]}${u[1]}${u[2]}${u[2]}${u[3]}${u[3]}`
  }
  return null
}

export function sanitizeRecentColors(
  raw: unknown,
  fallback: readonly string[] = DEFAULT_SETTINGS.recentColors,
): readonly string[] {
  if (!Array.isArray(raw)) return fallback
  const out: string[] = []
  for (const item of raw) {
    const hex = normalizeHexColor(item)
    if (hex && !out.includes(hex)) {
      out.push(hex)
      if (out.length >= 6) break
    }
  }
  return out.length > 0 ? out : fallback
}

export function pushRecentColor(existing: readonly string[], hex: string): readonly string[] {
  const normalized = normalizeHexColor(hex)
  if (!normalized) return sanitizeRecentColors(existing)
  const rest = sanitizeRecentColors(existing, []).filter((c) => c !== normalized)
  return [normalized, ...rest].slice(0, 6)
}

export const DEFAULT_TYPOGRAPHY: CardTypography = {
  fontPair: 'wenkai',
  titleFontOverride: null,
  bodyFontOverride: null,
  fontSize: 16,
  letterSpacing: 0.02,
  lineHeight: 1.75,
  paragraphSpacing: 0.8,
  align: 'left',
  direction: 'horizontal',
}

export const DEFAULT_ELEMENTS: CardElements = {
  signature: true,
  timestamp: 'time-date',
  pageNumber: 'fraction',
  qrcode: null,
  cornerMark: null,
  showTitle: true,
  showFooter: true,
  imagePosition: 'bottom',
  imageGap: 'medium',
  imageRadius: 'medium',
}

const rand4 = (): string => Math.random().toString(36).slice(2, 6).padEnd(4, '0')

export function generateCardId(now = new Date()): string {
  const stamp = [
    now.getFullYear(),
    pad2(now.getMonth() + 1),
    pad2(now.getDate()),
    '_',
    pad2(now.getHours()),
    pad2(now.getMinutes()),
    pad2(now.getSeconds()),
  ].join('')
  return `c_${stamp}_${rand4()}`
}

export type CardCreateOverrides = Omit<
  Partial<CardDocument>,
  'content' | 'elements' | 'typography'
> & {
  readonly markdown?: string
  readonly timestamp?: TimestampFormat
  readonly typography?: Partial<CardTypography>
  readonly content?: Partial<CardDocument['content']>
  readonly elements?: Partial<CardElements>
}

const EXPLICIT_PAGE_BREAK_RE = /^[ \t]*(?:---page---|<!--\s*pagebreak\s*-->)[ \t]*$/im

export function generatePageId(seed?: number): string {
  const suffix = seed !== undefined ? `${seed}_${rand4()}` : `${Date.now().toString(36)}_${rand4()}`
  return `p_${suffix}`
}

export function splitMarkdownByExplicitBreaks(markdown: string): readonly string[] {
  const normalized = markdown.replace(/\r\n?/g, '\n')
  if (!EXPLICIT_PAGE_BREAK_RE.test(normalized)) {
    return [normalized]
  }
  const lines = normalized.split('\n')
  const chunks: string[] = []
  let current: string[] = []
  for (const ln of lines) {
    if (EXPLICIT_PAGE_BREAK_RE.test(ln)) {
      chunks.push(current.join('\n').trim())
      current = []
    } else {
      current.push(ln)
    }
  }
  if (chunks.length === 0) {
    return [normalized]
  }
  chunks.push(current.join('\n').trim())
  return chunks
}

export function joinPagesMarkdown(pages: readonly CardPageContent[]): string {
  if (pages.length === 0) return ''
  if (pages.length === 1) return pages[0]!.markdown
  return pages.map((p) => p.markdown).join('\n\n---page---\n\n')
}

const MAX_PAGE_IMAGES = 9

function capPagesToLimit(
  pages: readonly CardPageContent[],
  limit: number,
): readonly CardPageContent[] {
  if (limit <= 0 || pages.length <= limit) return pages
  const head = pages.slice(0, limit - 1)
  const tail = pages.slice(limit - 1)
  const anchor = tail[0]!
  const mergedTitle = anchor.title || (tail.find((p) => p.title.trim())?.title ?? '')
  const mergedMarkdown = tail
    .map((p) => p.markdown)
    .filter((m) => m.trim().length > 0)
    .join('\n\n')
  const mergedImages = tail.flatMap((p) => p.images).slice(0, MAX_PAGE_IMAGES)
  return [
    ...head,
    {
      ...anchor,
      title: mergedTitle,
      markdown: mergedMarkdown,
      images: mergedImages,
    },
  ]
}

function dedupePageId(rawId: string, idx: number, seen: Set<string>): string {
  let candidate = rawId
  let suffix = idx + 1
  while (seen.has(candidate)) {
    candidate = `${rawId}_${suffix}`
    suffix += 1
  }
  seen.add(candidate)
  return candidate
}

function normalizePageList(
  pages: readonly CardPageContent[],
  fallbackTitle: string,
  fallbackImages: readonly CardImageItem[],
): readonly CardPageContent[] {
  if (pages.length === 0) {
    return [
      {
        id: 'p_1',
        title: fallbackTitle,
        markdown: '',
        images: fallbackImages.slice(0, MAX_PAGE_IMAGES),
      },
    ]
  }
  const seen = new Set<string>()
  return capPagesToLimit(pages, MAX_CARD_PAGES).map((pg, idx) => {
    const rawId = typeof pg.id === 'string' && pg.id.trim() ? pg.id.trim() : `p_${idx + 1}`
    const id = dedupePageId(rawId, idx, seen)
    if (
      id === pg.id &&
      typeof pg.title === 'string' &&
      typeof pg.markdown === 'string' &&
      Array.isArray(pg.images) &&
      pg.images.length <= MAX_PAGE_IMAGES
    ) {
      return pg
    }
    return {
      id,
      title: typeof pg.title === 'string' ? pg.title : idx === 0 ? fallbackTitle : '',
      markdown: typeof pg.markdown === 'string' ? pg.markdown : '',
      images: Array.isArray(pg.images) ? pg.images.slice(0, MAX_PAGE_IMAGES) : [],
    }
  })
}

function pagesFromMarkdownBreaks(
  markdown: string,
  title: string,
  images: readonly CardImageItem[],
): readonly CardPageContent[] {
  return normalizePageList(
    splitMarkdownByExplicitBreaks(markdown).map((chunk, idx) => ({
      id: `p_${idx + 1}`,
      title: idx === 0 ? title : '',
      markdown: chunk,
      images: idx === 0 ? images.slice(0, MAX_PAGE_IMAGES) : [],
    })),
    title,
    images,
  )
}

export function syncCardWithPages(
  card: CardDocument,
  nextPages: readonly CardPageContent[],
): CardDocument {
  const pages = normalizePageList(nextPages, card.title, card.content.images)
  const first = pages[0]!
  return {
    ...card,
    title: first.title,
    content: {
      ...card.content,
      markdown: joinPagesMarkdown(pages),
      images: first.images,
      pages,
    },
  }
}

export const clampPageIdx = (idx: number, len: number): number =>
  Math.max(0, Math.min(idx, len - 1))

export function updateCardPage(
  card: CardDocument,
  pageIndex: number,
  updater: (page: CardPageContent) => CardPageContent,
): CardDocument {
  const pages = card.content.pages
  const safeIdx = clampPageIdx(pageIndex, pages.length)
  const current = pages[safeIdx]
  if (!current) return card
  const updated = updater(current)
  if (updated === current) return card
  const nextPages = pages.map((p, idx) => (idx === safeIdx ? updated : p))
  return syncCardWithPages(card, nextPages)
}

export function insertCardPage(
  card: CardDocument,
  atIndex: number,
  page: Partial<CardPageContent> = {},
): { readonly card: CardDocument; readonly insertedIndex: number } {
  if (card.content.pages.length >= MAX_CARD_PAGES) {
    return { card, insertedIndex: card.content.pages.length - 1 }
  }
  const clamped = Math.max(0, Math.min(atIndex, card.content.pages.length))
  const created: CardPageContent = {
    id: page.id?.trim() ? page.id.trim() : generatePageId(),
    title: page.title ?? '',
    markdown: page.markdown ?? '',
    images: page.images ? page.images.slice(0, 9) : [],
  }
  const nextPages = [
    ...card.content.pages.slice(0, clamped),
    created,
    ...card.content.pages.slice(clamped),
  ]
  return {
    card: syncCardWithPages(card, nextPages),
    insertedIndex: clamped,
  }
}

export function duplicateCardPage(
  card: CardDocument,
  pageIndex: number,
): { readonly card: CardDocument; readonly duplicatedIndex: number } {
  const pages = card.content.pages
  if (pages.length >= MAX_CARD_PAGES) {
    return { card, duplicatedIndex: Math.min(pageIndex, pages.length - 1) }
  }
  const safeIdx = clampPageIdx(pageIndex, pages.length)
  const source = pages[safeIdx]
  if (!source) return { card, duplicatedIndex: 0 }
  const clone: CardPageContent = {
    id: generatePageId(),
    title: source.title,
    markdown: source.markdown,
    images: source.images.map((img, i) => ({
      ...img,
      id: `img_${Date.now().toString(36)}_${i}`,
    })),
  }
  const inserted = insertCardPage(card, safeIdx + 1, clone)
  return { card: inserted.card, duplicatedIndex: inserted.insertedIndex }
}

export function deleteCardPage(
  card: CardDocument,
  pageIndex: number,
): { readonly card: CardDocument; readonly nextIndex: number } {
  const pages = card.content.pages
  if (pages.length <= 1) {
    return { card, nextIndex: 0 }
  }
  const safeIdx = clampPageIdx(pageIndex, pages.length)
  const nextPages = pages.filter((_, idx) => idx !== safeIdx)
  const nextIndex = Math.min(safeIdx, nextPages.length - 1)
  return {
    card: syncCardWithPages(card, nextPages),
    nextIndex,
  }
}

export function reorderCardPages(
  card: CardDocument,
  fromIndex: number,
  toIndex: number,
): CardDocument {
  const pages = card.content.pages
  const next = reorderItems(pages, fromIndex, toIndex)
  if (next.every((p, i) => p === pages[i])) return card
  return syncCardWithPages(card, next)
}

export function splitCardPageOnOverflow(
  card: CardDocument,
  pageIndex: number,
): { readonly card: CardDocument; readonly addedCount: number } {
  const pages = card.content.pages
  const safeIdx = clampPageIdx(pageIndex, pages.length)
  const target = pages[safeIdx]
  if (!target) return { card, addedCount: 0 }
  const remainingSlots = Math.max(0, MAX_CARD_PAGES - (pages.length - 1))
  if (remainingSlots <= 1) return { card, addedCount: 0 }
  const split = splitSinglePageIntoPages(card, target, () => generatePageId())
  if (split.length <= 1) return { card, addedCount: 0 }
  const boundedSplit = capPagesToLimit(split, remainingSlots)
  const nextPages = [...pages.slice(0, safeIdx), ...boundedSplit, ...pages.slice(safeIdx + 1)]
  return {
    card: syncCardWithPages(card, nextPages),
    addedCount: boundedSplit.length - 1,
  }
}

const SEARCH_TEXT_CACHE = new WeakMap<CardDocument, string>()

export function getCardSearchableText(card: CardDocument): string {
  const cached = SEARCH_TEXT_CACHE.get(card)
  if (cached !== undefined) return cached
  const parts: string[] = [card.title]
  const pages = card.content.pages
  for (let i = 0; i < pages.length; i += 1) {
    const pg = pages[i]!
    if (pg.title && !(i === 0 && pg.title === card.title)) parts.push(pg.title)
    if (pg.markdown) parts.push(pg.markdown)
  }
  const text = parts.join('\n').toLowerCase()
  SEARCH_TEXT_CACHE.set(card, text)
  return text
}

export function createDefaultCard(overrides: CardCreateOverrides = {}): CardDocument {
  const now = new Date().toISOString()
  const rawTitle = overrides.title ?? ''
  const rawMarkdown = overrides.markdown ?? overrides.content?.markdown ?? ''
  const rawImages = overrides.content?.images ?? []
  const size: CardSize =
    overrides.size?.preset === 'custom'
      ? {
          preset: 'custom',
          customWidth: clampCustomPx(overrides.size.customWidth, DEFAULT_CUSTOM_WIDTH),
          customHeight: clampCustomPx(overrides.size.customHeight, DEFAULT_CUSTOM_HEIGHT),
        }
      : overrides.size && isBuiltinSizePreset(overrides.size.preset)
        ? { preset: overrides.size.preset }
        : { preset: '3:4' }

  const initialPages: readonly CardPageContent[] =
    overrides.content?.pages && overrides.content.pages.length > 0
      ? normalizePageList(overrides.content.pages, rawTitle, rawImages)
      : pagesFromMarkdownBreaks(rawMarkdown, rawTitle, rawImages)

  const firstPage = initialPages[0]!
  const mergedElements: CardElements = {
    ...DEFAULT_ELEMENTS,
    ...(overrides.timestamp !== undefined
      ? { timestamp: normalizeTimestampFormat(overrides.timestamp) }
      : {}),
    ...overrides.elements,
  }
  const { timestampText: rawTsText, ...restElements } = mergedElements
  const elements: CardElements =
    typeof rawTsText === 'string'
      ? { ...restElements, timestampText: sliceCodePoints(rawTsText, 64) }
      : restElements
  const template = overrides.template ?? 'article'
  const doc: CardDocument = {
    schema: 1,
    id: overrides.id ?? generateCardId(),
    kind: overrides.kind ?? 'custom',
    title: firstPage.title,
    template,
    size,
    paginate: overrides.paginate ?? true,
    theme: overrides.theme ?? 'tianguang/chenwu',
    surface: overrides.surface ?? 'frosted',
    typography: {
      ...DEFAULT_TYPOGRAPHY,
      ...(template === 'cover' ? { align: 'center' as const } : {}),
      ...overrides.typography,
    },
    content: {
      markdown: joinPagesMarkdown(initialPages),
      images: firstPage.images,
      pages: initialPages,
    },
    elements,
    brand: overrides.brand ?? 'default',
    source: overrides.source ?? { type: 'manual' },
    ...(overrides.overrides !== undefined ? { overrides: overrides.overrides } : {}),
    createdAt: overrides.createdAt ?? now,
    updatedAt: overrides.updatedAt ?? now,
  }
  return doc
}

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

const VALID_TEMPLATES = new Set<unknown>([
  'note',
  'quote',
  'article',
  'qa',
  'list',
  'cover',
  'post',
])

export function isTemplateId(value: unknown): value is TemplateId {
  return VALID_TEMPLATES.has(value)
}

export const VALID_AVATAR_SHAPES = new Set<unknown>(['circle', 'rounded', 'square'])

export function isAvatarShape(value: unknown): value is AvatarShape {
  return VALID_AVATAR_SHAPES.has(value)
}

const VALID_SURFACES = new Set<unknown>(['frosted', 'solid', 'none'])
const VALID_ALIGNS = new Set<unknown>(['left', 'center', 'right', 'justify'])
const VALID_DIRS = new Set<unknown>(['horizontal', 'vertical', 'rtl'])
const VALID_TS = new Set<unknown>(['off', 'time-date', 'date', 'locale-date', 'lunar'])
const VALID_PN = new Set<unknown>(['off', 'fraction', 'dots'])
const VALID_AVATAR_MODES = new Set<unknown>(['image', 'text', 'emoji', 'none'])

export function normalizeTimestampFormat(
  raw: unknown,
  fallback: TimestampFormat = DEFAULT_ELEMENTS.timestamp,
): TimestampFormat {
  if (raw === false) return 'off'
  if (raw === 'iso') return 'date'
  if (VALID_TS.has(raw)) return raw as TimestampFormat
  return fallback
}
const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/
const CSS_COLOR_FUNC_RE = /^(?:rgb|hsl)a?\(\s*[0-9.%\s,/deg+-]+\s*\)$/i
const SAFE_DATA_IMAGE_RE = /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i
const EMPTY_IMAGES: readonly CardImageItem[] = []
const VALID_DENSITIES: readonly DensityLevel[] = ['compact', 'medium', 'spacious']
const CORNER_POSITIONS: readonly CornerPosition[] = [
  'top-right',
  'top-left',
  'bottom-right',
  'bottom-left',
]
const IMAGE_FITS: readonly ImageFitMode[] = ['cover', 'contain']
const IMAGE_ASPECTS: readonly ImageAspectMode[] = ['auto', '16:9', '4:3', '1:1', '3:4']
const IMAGE_COLS: readonly ImageColsMode[] = ['auto', 1, 2, 3]

export const SAFE_ASSET_IMAGE_RE =
  /^\/api\/card-studio\/assets\/[a-zA-Z0-9_-]+\.(?:png|jpe?g|webp|gif)$/i

export function isValidHexColor(value: unknown): value is string {
  return typeof value === 'string' && HEX_COLOR_RE.test(value.trim())
}

function isValidCssColor(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const trimmed = value.trim()
  return HEX_COLOR_RE.test(trimmed) || CSS_COLOR_FUNC_RE.test(trimmed)
}

export function isSafeImageSrc(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const trimmed = value.trim()
  return SAFE_ASSET_IMAGE_RE.test(trimmed) || SAFE_DATA_IMAGE_RE.test(trimmed)
}

function optClamp(v: unknown, min: number, max: number, round = false): number | undefined {
  if (typeof v !== 'number' || !Number.isFinite(v)) return undefined
  const n = round ? Math.round(v) : v
  return Math.max(min, Math.min(max, n))
}

const pickOne = <T>(v: unknown, vals: readonly T[]): T | undefined =>
  vals.includes(v as T) ? (v as T) : undefined

function sanitizeThemeBackground(raw: unknown): ThemeBackground | undefined {
  if (!isRecord(raw) || typeof raw.type !== 'string') return undefined
  if (raw.type === 'solid') {
    return isValidHexColor(raw.color) ? { type: 'solid', color: raw.color.trim() } : undefined
  }
  if (raw.type === 'linear') {
    if (!Array.isArray(raw.stops) || raw.stops.length < 2 || !raw.stops.every(isValidHexColor)) {
      return undefined
    }
    return {
      type: 'linear',
      angle: typeof raw.angle === 'number' && Number.isFinite(raw.angle) ? raw.angle : 135,
      stops: (raw.stops as string[]).map((c) => c.trim()),
    }
  }
  if (raw.type === 'mesh') {
    if (
      !Array.isArray(raw.colors) ||
      raw.colors.length < 2 ||
      raw.colors.length > 4 ||
      !raw.colors.every(isValidHexColor)
    ) {
      return undefined
    }
    return {
      type: 'mesh',
      colors: (raw.colors as string[]).map((c) => c.trim()),
      seed: typeof raw.seed === 'number' && Number.isFinite(raw.seed) ? raw.seed : 1,
    }
  }
  if (raw.type === 'paper') {
    if (!isValidHexColor(raw.color)) return undefined
    const pat =
      pickOne(raw.pattern, [
        'grain',
        'kraft',
        'grid',
        'ruled',
        'cyanotype',
        'blackcard',
      ] as const) ?? 'grain'
    return { type: 'paper', color: raw.color.trim(), pattern: pat }
  }
  if (raw.type === 'image') {
    if (!isSafeImageSrc(raw.dataUrl)) return undefined
    return {
      type: 'image',
      dataUrl: raw.dataUrl.trim(),
      blur: optClamp(raw.blur, 0, 30) ?? 8,
      dim: optClamp(raw.dim, 0, 0.85) ?? 0.35,
    }
  }
  return undefined
}

export interface ValidationResult<T> {
  readonly ok: boolean
  readonly value?: T
  readonly errors: readonly string[]
}

export function validateThemeJson(raw: unknown): ValidationResult<ThemeDefinition> {
  const errors: string[] = []
  if (!isRecord(raw)) {
    return { ok: false, errors: ['root: must be a JSON object'] }
  }
  if (raw.schema !== undefined && raw.schema !== 1) {
    errors.push('schema: must be 1')
  }
  if (typeof raw.id !== 'string' || !/^[a-z0-9_-]+(?:\/[a-z0-9_-]+)?$/i.test(raw.id.trim())) {
    errors.push('id: must be a non-empty identifier like "custom/sunset"')
  }
  if (!isRecord(raw.name) || typeof raw.name['zh-CN'] !== 'string' || !raw.name['zh-CN'].trim()) {
    errors.push('name.zh-CN: must be a non-empty string')
  }
  const nameEn =
    isRecord(raw.name) && typeof raw.name.en === 'string' && raw.name.en.trim()
      ? raw.name.en.trim()
      : isRecord(raw.name) && typeof raw.name['zh-CN'] === 'string'
        ? raw.name['zh-CN'].trim()
        : ''
  if (!nameEn) {
    errors.push('name.en: must be a non-empty string')
  }
  if (raw.tone !== 'light' && raw.tone !== 'dark') {
    errors.push('tone: must be "light" or "dark"')
  }
  if (!isValidHexColor(raw.ink)) {
    errors.push('ink: must be a valid hex color (e.g. #26241F)')
  }
  if (!isValidCssColor(raw.inkMuted)) {
    errors.push('inkMuted: must be a valid color string')
  }
  if (!isValidHexColor(raw.accent)) {
    errors.push('accent: must be a valid hex color (e.g. #C8452D)')
  }
  if (!isRecord(raw.surface) || !isValidHexColor(raw.surface.fill)) {
    errors.push('surface.fill: must be a valid hex color')
  }
  if (
    !isRecord(raw.surface) ||
    typeof raw.surface.opacity !== 'number' ||
    !Number.isFinite(raw.surface.opacity) ||
    raw.surface.opacity < 0 ||
    raw.surface.opacity > 1
  ) {
    errors.push('surface.opacity: must be a number between 0 and 1')
  }
  if (!isRecord(raw.background) || typeof raw.background.type !== 'string') {
    errors.push('background.type: must be one of solid, linear, mesh, paper, image')
  } else {
    const bg = raw.background
    if (bg.type === 'solid') {
      if (!isValidHexColor(bg.color)) errors.push('background.color: must be a valid hex color')
    } else if (bg.type === 'linear') {
      if (!Array.isArray(bg.stops) || bg.stops.length < 2 || !bg.stops.every(isValidHexColor)) {
        errors.push('background.stops: must contain at least 2 valid hex colors')
      }
      if (bg.angle !== undefined && (typeof bg.angle !== 'number' || !Number.isFinite(bg.angle))) {
        errors.push('background.angle: must be a finite number')
      }
    } else if (bg.type === 'mesh') {
      if (
        !Array.isArray(bg.colors) ||
        bg.colors.length < 2 ||
        bg.colors.length > 4 ||
        !bg.colors.every(isValidHexColor)
      ) {
        errors.push('background.colors: must contain 2 to 4 valid hex colors')
      }
    } else if (bg.type === 'paper') {
      if (!isValidHexColor(bg.color)) errors.push('background.color: must be a valid hex color')
    } else if (bg.type === 'image') {
      if (!isSafeImageSrc(bg.dataUrl)) {
        errors.push('background.dataUrl: must be a safe raster image data URI or studio asset path')
      }
      if (bg.blur !== undefined && (typeof bg.blur !== 'number' || !Number.isFinite(bg.blur))) {
        errors.push('background.blur: must be a finite number')
      }
      if (bg.dim !== undefined && (typeof bg.dim !== 'number' || !Number.isFinite(bg.dim))) {
        errors.push('background.dim: must be a finite number')
      }
    } else {
      errors.push('background.type: unsupported type')
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors }
  }

  const nameRec = raw.name as Record<string, string>
  const surfaceRec = raw.surface as { fill: string; opacity: number }
  const series: ThemeSeries =
    pickOne(raw.series, [
      'tianguang',
      'nihong',
      'mose',
      'guose',
      'zhigan',
      'mesh',
      'custom',
    ] as const) ?? 'custom'

  const background = sanitizeThemeBackground(raw.background)!

  return {
    ok: true,
    errors: [],
    value: {
      schema: 1,
      id: String(raw.id).trim(),
      name: {
        'zh-CN': nameRec['zh-CN'].trim(),
        'zh-TW':
          typeof nameRec['zh-TW'] === 'string' && nameRec['zh-TW'].trim()
            ? nameRec['zh-TW'].trim()
            : nameRec['zh-CN'].trim(),
        en: nameEn,
      },
      series,
      background,
      tone: raw.tone as 'light' | 'dark',
      ink: String(raw.ink).trim(),
      inkMuted: String(raw.inkMuted).trim(),
      accent: String(raw.accent).trim(),
      surface: {
        fill: surfaceRec.fill.trim(),
        opacity: surfaceRec.opacity,
      },
    },
  }
}

export function migrateCardDocument(raw: unknown): CardDocument | null {
  if (!isRecord(raw)) return null
  let fallbackNow: string | undefined
  const nowIso = () => (fallbackNow ??= new Date().toISOString())
  const id = typeof raw.id === 'string' && raw.id.trim() ? sanitizeCardId(raw.id) : generateCardId()
  const kind: CardKind = 'custom'
  const title = typeof raw.title === 'string' ? raw.title : ''
  const template = VALID_TEMPLATES.has(raw.template) ? (raw.template as TemplateId) : 'article'

  const rawSize = isRecord(raw.size) ? String(raw.size.preset) : String(raw.size ?? '3:4')
  const size: CardSize =
    rawSize === 'custom'
      ? {
          preset: 'custom',
          customWidth: clampCustomPx(
            isRecord(raw.size) ? raw.size.customWidth : undefined,
            DEFAULT_CUSTOM_WIDTH,
          ),
          customHeight: clampCustomPx(
            isRecord(raw.size) ? raw.size.customHeight : undefined,
            DEFAULT_CUSTOM_HEIGHT,
          ),
        }
      : isBuiltinSizePreset(rawSize)
        ? { preset: rawSize }
        : { preset: '3:4' }
  const surface = VALID_SURFACES.has(raw.surface) ? (raw.surface as SurfaceMode) : 'frosted'
  const theme =
    typeof raw.theme === 'string' && raw.theme.trim() ? raw.theme.trim() : 'tianguang/chenwu'

  const rawTypo = isRecord(raw.typography) ? raw.typography : {}
  const typography: CardTypography = {
    fontPair:
      typeof rawTypo.fontPair === 'string' && rawTypo.fontPair.trim()
        ? rawTypo.fontPair.trim()
        : DEFAULT_TYPOGRAPHY.fontPair,
    titleFontOverride:
      typeof rawTypo.titleFontOverride === 'string' ? rawTypo.titleFontOverride : null,
    bodyFontOverride:
      typeof rawTypo.bodyFontOverride === 'string' ? rawTypo.bodyFontOverride : null,
    fontSize: optClamp(rawTypo.fontSize, 12, 40, true) ?? DEFAULT_TYPOGRAPHY.fontSize,
    letterSpacing: optClamp(rawTypo.letterSpacing, -0.05, 0.3) ?? DEFAULT_TYPOGRAPHY.letterSpacing,
    lineHeight: optClamp(rawTypo.lineHeight, 1.2, 2.4) ?? DEFAULT_TYPOGRAPHY.lineHeight,
    paragraphSpacing:
      optClamp(rawTypo.paragraphSpacing, 0, 2.0) ?? DEFAULT_TYPOGRAPHY.paragraphSpacing,
    align: VALID_ALIGNS.has(rawTypo.align) ? (rawTypo.align as TextAlignMode) : 'left',
    direction: VALID_DIRS.has(rawTypo.direction)
      ? (rawTypo.direction as TextDirectionMode)
      : 'horizontal',
  }

  const sanitizeImages = (list: unknown): readonly CardImageItem[] => {
    if (!Array.isArray(list) || list.length === 0) return EMPTY_IMAGES
    const out: CardImageItem[] = []
    for (let i = 0; i < list.length && out.length < 9; i += 1) {
      const it = list[i]
      if (!isRecord(it) || !isSafeImageSrc(it.src)) continue
      const posX = optClamp(it.posX, 0, 100, true)
      const posY = optClamp(it.posY, 0, 100, true)
      out.push({
        id: typeof it.id === 'string' && it.id ? it.id : `img_${out.length}`,
        src: String(it.src).trim(),
        ...(typeof it.alt === 'string' ? { alt: it.alt } : {}),
        ...(typeof it.hash === 'string' ? { hash: it.hash } : {}),
        ...(posX !== undefined ? { posX } : {}),
        ...(posY !== undefined ? { posY } : {}),
      })
    }
    return out.length > 0 ? out : EMPTY_IMAGES
  }

  const rawContent = isRecord(raw.content) ? raw.content : {}
  const markdown =
    typeof rawContent.markdown === 'string'
      ? rawContent.markdown
      : typeof raw.markdown === 'string'
        ? raw.markdown
        : ''
  const rawPages = Array.isArray(rawContent.pages) ? (rawContent.pages as unknown[]) : null
  const hasExplicitPages = rawPages !== null && rawPages.length > 0
  let explicitPages: CardPageContent[] = []
  if (hasExplicitPages) {
    const seenIds = rawPages.length > 1 ? new Set<string>() : null
    for (let i = 0; i < rawPages.length; i += 1) {
      const pg = rawPages[i]
      if (!isRecord(pg)) continue
      const idx = explicitPages.length
      const rawId = typeof pg.id === 'string' && pg.id.trim() ? pg.id.trim() : `p_${idx + 1}`
      const id = seenIds ? dedupePageId(rawId, idx, seenIds) : rawId
      explicitPages.push({
        id,
        title: typeof pg.title === 'string' ? pg.title : idx === 0 ? title : '',
        markdown: typeof pg.markdown === 'string' ? pg.markdown : '',
        images: sanitizeImages(pg.images),
      })
    }
    if (explicitPages.length > MAX_CARD_PAGES) {
      explicitPages = capPagesToLimit(explicitPages, MAX_CARD_PAGES) as CardPageContent[]
    }
  }
  const images = explicitPages.length > 0 ? EMPTY_IMAGES : sanitizeImages(rawContent.images)

  const rawEl = isRecord(raw.elements) ? raw.elements : {}
  const rawCorner = isRecord(rawEl.cornerMark)
    ? {
        text: typeof rawEl.cornerMark.text === 'string' ? rawEl.cornerMark.text : '',
        position: pickOne(rawEl.cornerMark.position, CORNER_POSITIONS) ?? 'top-right',
      }
    : typeof rawEl.cornerMark === 'string' && rawEl.cornerMark.trim()
      ? { text: rawEl.cornerMark.trim(), position: 'top-right' as const }
      : null

  let footnote: CardFootnoteOverride | undefined
  if (isRecord(rawEl.footnote)) {
    const f = rawEl.footnote
    const cleaned: Record<string, unknown> = {}
    if (typeof f.author === 'string') cleaned.author = f.author
    if (typeof f.handle === 'string') cleaned.handle = f.handle
    if (VALID_AVATAR_MODES.has(f.avatarMode)) cleaned.avatarMode = f.avatarMode
    if (isAvatarShape(f.avatarShape)) cleaned.avatarShape = f.avatarShape
    if (typeof f.avatarText === 'string') cleaned.avatarText = f.avatarText
    if (typeof f.avatarEmoji === 'string') cleaned.avatarEmoji = f.avatarEmoji
    if (f.avatarImage === null || isSafeImageSrc(f.avatarImage)) {
      cleaned.avatarImage = f.avatarImage === null ? null : f.avatarImage.trim()
    }
    if (typeof f.footnoteText === 'string') cleaned.footnoteText = f.footnoteText
    if (typeof f.qrLabel === 'string') cleaned.qrLabel = f.qrLabel
    if (Object.keys(cleaned).length > 0) {
      footnote = cleaned as CardFootnoteOverride
    }
  }

  const imageFit = pickOne<ImageFitMode>(rawEl.imageFit, IMAGE_FITS)
  const imageAspect = pickOne<ImageAspectMode>(rawEl.imageAspect, IMAGE_ASPECTS)
  const imageCols = pickOne<ImageColsMode>(rawEl.imageCols, IMAGE_COLS)
  const imageScale = optClamp(rawEl.imageScale, 40, 100, true)
  const imageHeight = rawEl.imageHeight === null ? null : optClamp(rawEl.imageHeight, 60, 360, true)

  const timestampText =
    typeof rawEl.timestampText === 'string' ? sliceCodePoints(rawEl.timestampText, 64) : undefined

  const elements: CardElements = {
    signature: typeof rawEl.signature === 'boolean' ? rawEl.signature : DEFAULT_ELEMENTS.signature,
    timestamp: normalizeTimestampFormat(rawEl.timestamp, DEFAULT_ELEMENTS.timestamp),
    ...(timestampText !== undefined ? { timestampText } : {}),
    pageNumber: VALID_PN.has(rawEl.pageNumber)
      ? (rawEl.pageNumber as PageNumberStyle)
      : rawEl.pageNumber === false
        ? 'off'
        : DEFAULT_ELEMENTS.pageNumber,
    qrcode: typeof rawEl.qrcode === 'string' && rawEl.qrcode.trim() ? rawEl.qrcode.trim() : null,
    cornerMark: rawCorner?.text ? rawCorner : null,
    showTitle: typeof rawEl.showTitle === 'boolean' ? rawEl.showTitle : true,
    showFooter: typeof rawEl.showFooter === 'boolean' ? rawEl.showFooter : true,
    imagePosition: rawEl.imagePosition === 'top' ? 'top' : 'bottom',
    imageGap: pickOne<DensityLevel>(rawEl.imageGap, VALID_DENSITIES) ?? 'medium',
    imageRadius: pickOne<DensityLevel>(rawEl.imageRadius, VALID_DENSITIES) ?? 'medium',
    ...(imageFit !== undefined ? { imageFit } : {}),
    ...(imageAspect !== undefined ? { imageAspect } : {}),
    ...(imageCols !== undefined ? { imageCols } : {}),
    ...(imageScale !== undefined ? { imageScale } : {}),
    ...(imageHeight !== undefined ? { imageHeight } : {}),
    ...(footnote !== undefined ? { footnote } : {}),
  }

  const source: CardSource = { type: 'manual' }

  let overrides: CardOverrides | undefined
  if (isRecord(raw.overrides)) {
    const bg =
      raw.overrides.background === null ? null : sanitizeThemeBackground(raw.overrides.background)
    const padding = pickOne<DensityLevel>(raw.overrides.padding, VALID_DENSITIES)
    const radius = pickOne<DensityLevel>(raw.overrides.radius, VALID_DENSITIES)
    const rawHighlight = raw.overrides.highlightColor
    const highlightColor =
      rawHighlight === 'accent' ? 'accent' : (normalizeHexColor(rawHighlight) ?? undefined)
    if (
      bg !== undefined ||
      padding !== undefined ||
      radius !== undefined ||
      highlightColor !== undefined
    ) {
      overrides = {
        ...(bg !== undefined ? { background: bg } : {}),
        ...(padding !== undefined ? { padding } : {}),
        ...(radius !== undefined ? { radius } : {}),
        ...(highlightColor !== undefined ? { highlightColor } : {}),
      }
    }
  }

  const paginate = typeof raw.paginate === 'boolean' ? raw.paginate : size.preset !== 'auto'
  const legacyPages: readonly CardPageContent[] =
    explicitPages.length > 0 ? explicitPages : pagesFromMarkdownBreaks(markdown, title, images)

  const baseDoc: CardDocument = {
    schema: 1,
    id,
    kind,
    title: legacyPages[0]!.title,
    template,
    size,
    paginate,
    theme,
    surface,
    typography,
    content: {
      markdown: joinPagesMarkdown(legacyPages),
      images: legacyPages[0]!.images,
      pages: legacyPages,
    },
    elements,
    brand: typeof raw.brand === 'string' && raw.brand.trim() ? raw.brand.trim() : 'default',
    source,
    ...(overrides !== undefined ? { overrides } : {}),
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : nowIso(),
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : nowIso(),
  }

  if (
    explicitPages.length === 0 &&
    paginate &&
    resolveCardCanvas(size).logicalHeight !== null &&
    typography.direction !== 'vertical'
  ) {
    let seq = 1
    const expandedPages: CardPageContent[] = []
    for (const pg of legacyPages) {
      const split = splitSinglePageIntoPages(baseDoc, pg, () => {
        seq += 1
        return `p_${seq}`
      })
      for (const sp of split) {
        expandedPages.push({ ...sp, id: `p_${expandedPages.length + 1}` })
      }
    }
    if (expandedPages.length > legacyPages.length) {
      const bounded = capPagesToLimit(expandedPages, MAX_CARD_PAGES).map((pg, idx) => ({
        ...pg,
        id: `p_${idx + 1}`,
      }))
      return syncCardWithPages(baseDoc, bounded)
    }
  }

  return baseDoc
}

export function normalizeCardId(id: string): string | null {
  const cleaned = id.trim().replace(/[^a-zA-Z0-9_-]/g, '')
  if (cleaned.length === 0) return null
  const bounded = cleaned.slice(0, 64)
  return WINDOWS_RESERVED_STEM_RE.test(bounded) ? `card_${bounded}` : bounded
}

export function sanitizeCardId(id: string): string {
  return normalizeCardId(id) ?? generateCardId()
}

export const MAX_BRANDS = 24

const LANGUAGES = [
  'auto',
  'zh-CN',
  'zh-TW',
  'en',
] as const satisfies readonly UserSettings['language'][]
const STORAGE_MODES = [
  'workspace',
  'global',
] as const satisfies readonly UserSettings['storageMode'][]
const EXPORT_FORMATS = [
  'png',
  'jpg',
  'webp',
] as const satisfies readonly UserSettings['defaultExportFormat'][]
const EXPORT_SCALES = [1, 2, 3] as const satisfies readonly UserSettings['defaultExportScale'][]
const AVATAR_MODES = ['image', 'text', 'emoji', 'none'] as const satisfies readonly NonNullable<
  BrandProfile['avatarMode']
>[]

export function pickLiteral<const T extends readonly (string | number)[]>(
  value: unknown,
  allowed: T,
): T[number] | undefined {
  for (const item of allowed) {
    if (value === item) return item
  }
  return undefined
}

function boundedStr(v: unknown, fallback: string, maxLen: number): string {
  return typeof v === 'string' ? sliceCodePoints(v, maxLen) : fallback
}

export function sanitizeSavedCustomSizes(raw: unknown): readonly SavedCustomSize[] {
  if (!Array.isArray(raw)) return []
  const out: SavedCustomSize[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (!isRecord(item)) continue
    const width = clampCustomPx(item.width, DEFAULT_CUSTOM_WIDTH)
    const height = clampCustomPx(item.height, DEFAULT_CUSTOM_HEIGHT)
    const key = `${width}x${height}`
    if (seen.has(key)) continue
    seen.add(key)
    const id =
      typeof item.id === 'string' && item.id.trim()
        ? sliceCodePoints(item.id.trim(), 40)
        : `cs_${key}`
    const label =
      typeof item.label === 'string' && item.label.trim()
        ? sliceCodePoints(item.label.trim(), 32)
        : `${width}×${height}`
    out.push({ id, label, width, height })
    if (out.length >= MAX_SAVED_CUSTOM_SIZES) break
  }
  return out
}

export function sanitizeBrand(
  raw: unknown,
  idx: number,
  seenIds?: Set<string>,
): BrandProfile | null {
  if (!isRecord(raw)) return null
  const rawId =
    typeof raw.id === 'string' && raw.id.trim() ? sliceCodePoints(raw.id.trim(), 64) : ''
  let id = rawId || (idx === 0 ? DEFAULT_BRAND.id : `brand_${idx + 1}`)
  if (seenIds) {
    let suffix = 2
    const base = id
    while (seenIds.has(id)) {
      id = `${sliceCodePoints(base, 56)}_${suffix}`
      suffix += 1
    }
    seenIds.add(id)
  }
  const rawName = typeof raw.name === 'string' ? sliceCodePoints(raw.name.trim(), 64) : ''
  return {
    id,
    name: rawName || DEFAULT_BRAND.name,
    author: boundedStr(raw.author, DEFAULT_BRAND.author, 80),
    handle: boundedStr(raw.handle, DEFAULT_BRAND.handle, 80),
    avatarMode: pickLiteral(raw.avatarMode, AVATAR_MODES) ?? DEFAULT_BRAND.avatarMode,
    avatarShape: isAvatarShape(raw.avatarShape) ? raw.avatarShape : DEFAULT_BRAND.avatarShape,
    avatarText: boundedStr(raw.avatarText, DEFAULT_BRAND.avatarText, 16),
    avatarEmoji: boundedStr(raw.avatarEmoji, DEFAULT_BRAND.avatarEmoji ?? '✦', 16),
    avatarImage: isSafeImageSrc(raw.avatarImage) ? raw.avatarImage.trim() : null,
    footnoteText: boundedStr(raw.footnoteText, DEFAULT_BRAND.footnoteText ?? '', 160),
    qrLabel: boundedStr(raw.qrLabel, DEFAULT_BRAND.qrLabel ?? '', 80),
    accentColor: normalizeHexColor(raw.accentColor) ?? DEFAULT_BRAND.accentColor,
    defaultTheme:
      typeof raw.defaultTheme === 'string' && raw.defaultTheme.trim()
        ? sliceCodePoints(raw.defaultTheme.trim(), 80)
        : DEFAULT_BRAND.defaultTheme,
    defaultFontPair:
      typeof raw.defaultFontPair === 'string' && raw.defaultFontPair.trim()
        ? sliceCodePoints(raw.defaultFontPair.trim(), 80)
        : DEFAULT_BRAND.defaultFontPair,
  }
}

export function sanitizeBrands(
  raw: unknown,
  fallback: readonly BrandProfile[] = [DEFAULT_BRAND],
): readonly BrandProfile[] {
  if (!Array.isArray(raw)) return fallback.slice(0, MAX_BRANDS)
  const seenIds = new Set<string>()
  const out: BrandProfile[] = []
  for (let i = 0; i < raw.length && out.length < MAX_BRANDS; i += 1) {
    const brand = sanitizeBrand(raw[i], i, seenIds)
    if (brand) out.push(brand)
  }
  return out.length > 0 ? out : fallback.slice(0, MAX_BRANDS)
}

export function sanitizeSettings(raw: unknown, fallback: UserSettings): UserSettings {
  const rec = isRecord(raw) ? raw : {}
  const brands = sanitizeBrands(rec.brands, fallback.brands)
  const rawActiveId = typeof rec.activeBrandId === 'string' ? rec.activeBrandId.trim() : ''
  const activeBrandId = brands.some((b) => b.id === rawActiveId)
    ? rawActiveId
    : brands.some((b) => b.id === fallback.activeBrandId)
      ? fallback.activeBrandId
      : brands[0]!.id
  const defaultTimestamp =
    rec.defaultTimestamp !== undefined
      ? normalizeTimestampFormat(
          rec.defaultTimestamp,
          fallback.defaultTimestamp ?? DEFAULT_ELEMENTS.timestamp,
        )
      : fallback.defaultTimestamp !== undefined
        ? normalizeTimestampFormat(fallback.defaultTimestamp, DEFAULT_ELEMENTS.timestamp)
        : undefined
  return {
    schema: 1,
    language: pickLiteral(rec.language, LANGUAGES) ?? fallback.language,
    defaultSize:
      typeof rec.defaultSize === 'string' && isBuiltinSizePreset(rec.defaultSize)
        ? rec.defaultSize
        : isBuiltinSizePreset(fallback.defaultSize)
          ? fallback.defaultSize
          : DEFAULT_SETTINGS.defaultSize,
    defaultTemplate: isTemplateId(rec.defaultTemplate)
      ? rec.defaultTemplate
      : fallback.defaultTemplate,
    defaultTheme:
      typeof rec.defaultTheme === 'string' && rec.defaultTheme.trim()
        ? sliceCodePoints(rec.defaultTheme.trim(), 80)
        : fallback.defaultTheme,
    ...(defaultTimestamp !== undefined ? { defaultTimestamp } : {}),
    defaultExportFormat:
      pickLiteral(rec.defaultExportFormat, EXPORT_FORMATS) ?? fallback.defaultExportFormat,
    defaultExportScale:
      pickLiteral(rec.defaultExportScale, EXPORT_SCALES) ?? fallback.defaultExportScale,
    storageMode: pickLiteral(rec.storageMode, STORAGE_MODES) ?? fallback.storageMode,
    activeBrandId,
    brands,
    recentColors: Array.isArray(rec.recentColors)
      ? sanitizeRecentColors(rec.recentColors, fallback.recentColors)
      : sanitizeRecentColors(fallback.recentColors, DEFAULT_SETTINGS.recentColors),
    pasteHintSeen:
      typeof rec.pasteHintSeen === 'boolean' ? rec.pasteHintSeen : fallback.pasteHintSeen,
    savedCustomSizes: Array.isArray(rec.savedCustomSizes)
      ? sanitizeSavedCustomSizes(rec.savedCustomSizes)
      : sanitizeSavedCustomSizes(fallback.savedCustomSizes),
  }
}
