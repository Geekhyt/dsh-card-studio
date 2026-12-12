import { toTraditional } from './i18n.ts'

export { PANEL_ID, PLUGIN_ID } from './shell-meta.ts'

export const API_PREFIX = '/api/card-studio'

export const API_ROUTES = {
  health: `${API_PREFIX}/health`,
  cards: `${API_PREFIX}/cards`,
  assets: `${API_PREFIX}/assets`,
  exportSave: `${API_PREFIX}/export`,
  settings: `${API_PREFIX}/settings`,
  themes: `${API_PREFIX}/themes`,
  fonts: `${API_PREFIX}/fonts`,
} as const

export const CARD_LOGICAL_WIDTH = 360
export const CARD_WIDE_LOGICAL_WIDTH = 600
export const CUSTOM_SIZE_MIN_PX = 240
export const CUSTOM_SIZE_MAX_PX = 4096
export const DEFAULT_CUSTOM_WIDTH = 1080
export const DEFAULT_CUSTOM_HEIGHT = 1440
export const MAX_SAVED_CUSTOM_SIZES = 6

export type BuiltinSizePresetId =
  | '3:4'
  | '1:1'
  | '9:16'
  | '16:9'
  | 'auto'
  | '2.35:1'
  | '4:5'
  | '5:4'
export type SizePresetId = BuiltinSizePresetId | 'custom'
type SizePresetTier = 'core' | 'social'

export interface CardSize {
  readonly preset: SizePresetId
  readonly customWidth?: number
  readonly customHeight?: number
}

export interface SavedCustomSize {
  readonly id: string
  readonly label: string
  readonly width: number
  readonly height: number
}

export interface ResolvedCardCanvas {
  readonly preset: SizePresetId
  readonly logicalWidth: number
  readonly logicalHeight: number | null
  readonly targetWidth: number
  readonly targetHeight: number | null
  readonly isWide: boolean
  readonly isAuto: boolean
  readonly shortLabel: string
}

interface SizePresetSpec {
  readonly id: BuiltinSizePresetId
  readonly tier: SizePresetTier
  readonly width: number
  readonly height: number | null
  readonly targetWidth: number
  readonly targetHeight: number | null
  readonly labelZh: string
  readonly labelTw: string
  readonly labelEn: string
  readonly shortLabel: string
  readonly shortLabelTw?: string
  readonly shortLabelEn?: string
  readonly platformHintZh: string
  readonly platformHintTw: string
  readonly platformHintEn: string
}

interface CustomSizeSuggestion {
  readonly id: string
  readonly labelZh: string
  readonly labelTw: string
  readonly labelEn: string
  readonly width: number
  readonly height: number
}

export const SIZE_PRESETS: readonly SizePresetSpec[] =
  '3:4|core|360|480|1080|1440|小红书 3:4|Portrait 3:4|小红书 / 图文首推|Xiaohongshu / RedNote;1:1|core|360|360|1080|1080|方形 1:1|Square 1:1|朋友圈 / 社交方图~朋友圈 / 社群方圖|Moments / Square;9:16|core|360|640|1080|1920|竖屏 9:16~直式 9:16|Story 9:16|快拍 / 手机壁纸~快拍 / 手機桌布|Stories / Mobile;16:9|core|600|338|1920|1080|横版 16:9|Wide 16:9|演示 / 视频封面~簡報 / 影片封面|Slides / Video Cover;auto|core|360||1080||自适应长图|Auto Long|高度随内容延伸|Fits full height|长图|Long;2.35:1|social|600|255|1800|766|公众号 2.35:1|WeChat 2.35:1|微信公众号封面|WeChat Article Cover;4:5|social|360|450|1080|1350|微博 4:5|Weibo 4:5|微博 / 信息流~微博 / 資訊流|Weibo / Feed;5:4|social|360|288|1040|832|小程序 5:4~小程式 5:4|Mini App 5:4|微信小程序转发封面~微信小程式轉發封面|WeChat Mini Program Cover'
    .split(';')
    .map((row) => {
      const [id, tier, w, h, tw, th, lRaw, lEn, pRaw, pEn, sl, slEn] = row.split('|')
      const [labelZh, labelTw] = lRaw!.split('~')
      const [platformHintZh, platformHintTw] = pRaw!.split('~')
      const shortLabel = sl || id!
      const stw = toTraditional(shortLabel)
      return {
        id: id as BuiltinSizePresetId,
        tier: tier as SizePresetTier,
        width: Number(w),
        height: h ? Number(h) : null,
        targetWidth: Number(tw),
        targetHeight: th ? Number(th) : null,
        labelZh: labelZh!,
        labelTw: labelTw || toTraditional(labelZh!),
        labelEn: lEn!,
        shortLabel,
        ...(stw !== shortLabel ? { shortLabelTw: stw } : {}),
        ...(slEn ? { shortLabelEn: slEn } : {}),
        platformHintZh: platformHintZh!,
        platformHintTw: platformHintTw || toTraditional(platformHintZh!),
        platformHintEn: pEn!,
      }
    })

const SIZE_PRESET_MAP: Readonly<Record<BuiltinSizePresetId, SizePresetSpec>> = Object.fromEntries(
  SIZE_PRESETS.map((s) => [s.id, s]),
) as Record<BuiltinSizePresetId, SizePresetSpec>

export const CUSTOM_SIZE_SUGGESTIONS: readonly CustomSizeSuggestion[] =
  'ppt-4-3|PPT 4:3|PPT 4:3|1440|1080;a4|电子 A4|Digital A4|1240|1754;live-bg|直播背景|Stream BG|1242|2690;wide-poster|横版海报|Wide Poster|1800|1000'
    .split(';')
    .map((row) => {
      const [id, labelZh, labelEn, w, h] = row.split('|')
      return {
        id: id!,
        labelZh: labelZh!,
        labelTw: toTraditional(labelZh!),
        labelEn: labelEn!,
        width: Number(w),
        height: Number(h),
      }
    })

export function isBuiltinSizePreset(value: string): value is BuiltinSizePresetId {
  return Object.hasOwn(SIZE_PRESET_MAP, value)
}

export const pad2 = (n: number): string => String(n).padStart(2, '0')

export function memoSet<K, V>(map: Map<K, V>, key: K, val: V, max: number): V {
  if (map.has(key)) map.delete(key)
  else if (map.size >= max) {
    const oldest = map.keys().next().value
    if (oldest !== undefined) map.delete(oldest)
  }
  map.set(key, val)
  return val
}

export function clampCustomPx(value: unknown, fallback: number): number {
  const n =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim() !== ''
        ? Number(value)
        : Number.NaN
  const target = Number.isFinite(n) ? n : fallback
  return Math.max(CUSTOM_SIZE_MIN_PX, Math.min(CUSTOM_SIZE_MAX_PX, Math.round(target)))
}

export function resolveCardCanvas(size: CardSize): ResolvedCardCanvas {
  if (size.preset === 'custom') {
    const targetWidth = clampCustomPx(size.customWidth, DEFAULT_CUSTOM_WIDTH)
    const targetHeight = clampCustomPx(size.customHeight, DEFAULT_CUSTOM_HEIGHT)
    const ratio = targetWidth / targetHeight
    const isWide = ratio >= 1.35
    let logicalWidth = isWide ? CARD_WIDE_LOGICAL_WIDTH : CARD_LOGICAL_WIDTH
    let logicalHeight = Math.round(logicalWidth / ratio)
    if (logicalHeight < 180) {
      logicalHeight = 180
      logicalWidth = Math.round(logicalHeight * ratio)
    }
    return {
      preset: 'custom',
      logicalWidth,
      logicalHeight,
      targetWidth,
      targetHeight,
      isWide,
      isAuto: false,
      shortLabel: `${targetWidth}×${targetHeight}`,
    }
  }
  const spec = isBuiltinSizePreset(size.preset)
    ? SIZE_PRESET_MAP[size.preset]
    : SIZE_PRESET_MAP['3:4']
  return {
    preset: spec.id,
    logicalWidth: spec.width,
    logicalHeight: spec.height,
    targetWidth: spec.targetWidth,
    targetHeight: spec.targetHeight,
    isWide: spec.width >= CARD_WIDE_LOGICAL_WIDTH,
    isAuto: spec.height === null,
    shortLabel: spec.shortLabel,
  }
}

export function localizeCanvasShortLabel(
  canvas: Pick<ResolvedCardCanvas, 'preset' | 'shortLabel'>,
  locale: 'zh-CN' | 'zh-TW' | 'en',
): string {
  if (canvas.preset !== 'custom' && isBuiltinSizePreset(canvas.preset)) {
    const spec = SIZE_PRESET_MAP[canvas.preset]
    if (locale === 'en') return spec.shortLabelEn ?? spec.shortLabel
    if (locale === 'zh-TW') return spec.shortLabelTw ?? spec.shortLabel
  }
  return canvas.shortLabel
}

export function resolveExportDimensions(
  canvas: ResolvedCardCanvas,
  scale: ExportScale,
): { readonly width: number; readonly height: number | null } {
  if (canvas.preset === 'custom') {
    return {
      width: canvas.targetWidth,
      height: canvas.targetHeight,
    }
  }
  return {
    width: Math.round((canvas.targetWidth * scale) / 3),
    height: canvas.targetHeight === null ? null : Math.round((canvas.targetHeight * scale) / 3),
  }
}

export function computeStageFitScale(
  canvas: ResolvedCardCanvas,
  stageWidth: number,
  stageHeight: number,
  isNarrow: boolean,
  hasSideArrows = false,
): number {
  const padX = hasSideArrows ? 112 : 56
  const availW = Math.max(180, stageWidth - padX)
  const availH = Math.max(180, stageHeight - 48)
  const fitW = availW / canvas.logicalWidth
  const fitH =
    canvas.logicalHeight !== null ? availH / canvas.logicalHeight : Number.POSITIVE_INFINITY
  const maxScale = isNarrow ? 0.9 : 1.08
  return Number(Math.max(0.1, Math.min(maxScale, fitW, fitH)).toFixed(3))
}

export function computeGalleryFitScale(
  canvas: ResolvedCardCanvas,
  stageWidth: number,
  stageHeight: number,
  pageCount: number,
): number {
  const gap = 18
  const availW = Math.max(120, stageWidth - 56)
  const availH = Math.max(180, stageHeight - 84)
  const minCardW = canvas.logicalWidth > 420 ? 350 : 260
  const maxColsByWidth = Math.max(1, Math.floor((availW + gap) / (minCardW + gap)))
  const cols = Math.min(3, Math.max(1, pageCount), maxColsByWidth)
  const fitW = (availW - (cols - 1) * gap) / (canvas.logicalWidth * cols)
  const fitH =
    canvas.logicalHeight !== null ? availH / canvas.logicalHeight : Number.POSITIVE_INFINITY
  return Number(Math.max(0.32, Math.min(0.86, fitW, fitH)).toFixed(3))
}

export type SurfaceMode = 'frosted' | 'solid' | 'none'
export type DensityLevel = 'compact' | 'medium' | 'spacious'
export type TextAlignMode = 'left' | 'center' | 'right' | 'justify'
export type TextDirectionMode = 'horizontal' | 'vertical' | 'rtl'
export type TimestampFormat = 'off' | 'time-date' | 'date' | 'locale-date' | 'lunar'
export type PageNumberStyle = 'off' | 'fraction' | 'dots'
export type CornerPosition = 'top-right' | 'top-left' | 'bottom-right' | 'bottom-left'
export type ExportFormat = 'png' | 'jpg' | 'webp'
export type ExportScale = 1 | 2 | 3
export type CardKind = 'custom'

export const PADDING_PX: Readonly<Record<DensityLevel, { outer: number; inner: number }>> = {
  compact: { outer: 14, inner: 18 },
  medium: { outer: 20, inner: 24 },
  spacious: { outer: 26, inner: 30 },
}

export const BORDERLESS_PADDING_PX: Readonly<
  Record<DensityLevel, { outer: number; inner: number }>
> = {
  compact: { outer: 0, inner: 20 },
  medium: { outer: 0, inner: 28 },
  spacious: { outer: 0, inner: 36 },
}

export const RADIUS_PX: Readonly<Record<DensityLevel, number>> = {
  compact: 12,
  medium: 20,
  spacious: 28,
}

export const MAX_UNDO_STEPS = 80

export function sliceCodePoints(value: string, maxChars: number): string {
  return maxChars <= 0 ? '' : Array.from(value).slice(0, maxChars).join('')
}

export function appendWorkspaceQuery(url: string, workspaceDir?: string): string {
  const ws = workspaceDir?.trim()
  if (!ws) return url
  const assetPrefix = `${API_ROUTES.assets}/`
  if (!url.startsWith(assetPrefix)) return url
  const qIdx = url.indexOf('?')
  if (qIdx !== -1 && /(?:^|&)workspace=/.test(url.slice(qIdx + 1))) {
    return url
  }
  const sep = qIdx === -1 ? '?' : '&'
  return `${url}${sep}workspace=${encodeURIComponent(ws)}`
}

export const WINDOWS_RESERVED_STEM_RE = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i

export function sanitizeFileNameBase(raw: string, fallback: string, maxLen = 80): string {
  const cleaned = sliceCodePoints(
    raw
      .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '')
      .replace(/^[.\s]+|[.\s]+$/g, '')
      .replace(/\s+/g, '-'),
    maxLen,
  ).replace(/\.+$/g, '')
  const base = cleaned || fallback
  return WINDOWS_RESERVED_STEM_RE.test(base) ? `_${base}` : base
}
