import type { SurfaceMode } from './constants.ts'
import { toTraditional } from './i18n.ts'
import type { CardDocument, ThemeBackground, ThemeDefinition, ThemeSeries } from './schema.ts'

type BuiltinSeries = 'tianguang' | 'nihong' | 'mose' | 'guose' | 'zhigan'
type PaperPattern = 'grain' | 'kraft' | 'grid' | 'ruled' | 'cyanotype' | 'blackcard'

function makeTheme(
  series: ThemeSeries,
  slug: string,
  zh: string,
  tw: string,
  en: string,
  background: ThemeBackground,
  tone: 'light' | 'dark',
  accentHex: string,
): ThemeDefinition {
  const isDark = tone === 'dark'
  return {
    schema: 1,
    id: `${series}/${slug}`,
    name: { 'zh-CN': zh, 'zh-TW': tw || toTraditional(zh), en },
    series,
    background,
    tone,
    ink: isDark ? '#F4F1EA' : '#26241F',
    inkMuted: isDark ? 'rgba(244,241,234,0.72)' : 'rgba(38,36,31,0.64)',
    accent: `#${accentHex}`,
    surface: isDark ? { fill: '#1F1E1B', opacity: 0.22 } : { fill: '#FFFFFF', opacity: 0.66 },
  }
}

function decodeRows(
  series: BuiltinSeries,
  raw: string,
  parseCols: (cols: readonly string[]) => readonly [ThemeBackground, 'light' | 'dark', string],
): readonly ThemeDefinition[] {
  return raw.split(';').map((row) => {
    const [slug, zhRaw, en, ...rest] = row.split('|')
    const [zh, tw] = zhRaw!.split('/')
    const [bg, tone, accent] = parseCols(rest)
    return makeTheme(series, slug!, zh!, tw ?? '', en!, bg, tone, accent)
  })
}

function decodeGradSeries(
  series: 'tianguang' | 'nihong' | 'mose',
  raw: string,
  fixedTone?: 'light' | 'dark',
): readonly ThemeDefinition[] {
  return decodeRows(series, raw, (cols) => [
    { type: 'linear', angle: 135, stops: cols[0]!.split(',').map((s) => `#${s}`) },
    fixedTone ?? (cols[1] === 'd' ? 'dark' : 'light'),
    fixedTone ? cols[1]! : cols[2]!,
  ])
}

export const TIANGUANG_THEMES: readonly ThemeDefinition[] = decodeGradSeries(
  'tianguang',
  'chenwu|晨雾|Morning Mist|DDD4F6,FDDCE0,F9F1CF|6B5CA8;zhaoxia|朝霞|Dawn Glow|FCD5BD,F2C2E4,C7DCF9|B33D27;mitao|蜜桃|Peach|FFE0CE,FFC9BC,FFB4A6|B33D27;bohe|薄荷|Mint|C7F2DA,BBECE6,B1E3F0|1F725B;haiyan|海盐|Sea Salt|D2E9FA,BDD8F7,AEC8F5|2E529E;wanying|晚樱|Sakura|FAD3E2,F0CBEB,DFC8F4|9E345E;maitian|麦田|Wheatfield|FBECC0,F8DB9F,F2C383|9B4F30;qingci|青瓷|Celadon|D5EAD9,DEEDD4,EAEFD0|356E4F;yuebai|月白|Moonlight|EDF2F7,E1E9F1,CFDCE8|2B4669;ouhe|藕荷|Lotus Pale|DEC2E4,E8C2D2,EDD4CE|7B3D70;songyan|松烟/松煙|Pine Smoke|DFE2DC,D1D6CE,C0C7BD|3F4E45;xueqing|雪青|Periwinkle|DBD6F8,CFCBF7,C8D7F8|4A4AB0',
  'light',
)

export const NIHONG_THEMES: readonly ThemeDefinition[] = decodeGradSeries(
  'nihong',
  'luori|落日|Sunset|B8442E,9A2E34,6E1E36|FFD8B8;jiguang|极光|Aurora|146B5C,0C6082,2E4699|BDFCE8;meiguo|莓果|Berry|962C74,6F2B8C,422985|FFD0F0;shenhai|深海|Deep Sea|1E4E8C,153B6E,0D2342|9ED4FF;hupo|琥珀|Amber|945616,7C3812,5A210D|FFE0A8;qingning|青柠|Lime|266A34,1A5B47,124748|CCF7A0;wuye|午夜|Midnight|33285C,211A42,100D24|C4BEFF;huolieniao|火烈鸟|Flamingo|A42B4F,8E224A,69183E|FFCCD9;dianguang|电光|Electric|3A38B0,5C33B2,78289E|E2C4FF;senlin|森林|Forest|255A42,1A4432,0F2B20|B2ECCD',
  'dark',
)

export const MOSE_THEMES: readonly ThemeDefinition[] = decodeGradSeries(
  'mose',
  'yantai|砚台|Inkstone|322F2B,211F1C,12110F|d|F08D77;shimo|石墨|Graphite|3E434A,2B2F35,17191D|d|EFA08D;tiehui|铁灰|Iron Gray|58606A,40464E,292D33|d|F2B09E;yehang|夜航|Night Sail|1E2D4A,131F36,09101E|d|9CC6FF;molv|墨绿|Dark Pine|1C3B35,132B26,0A1916|d|9CE2C3;jiuhong|酒红|Bordeaux|4F202E,37151F,1F0B11|d|F7AEBF;nuanhui|暖灰|Warm Gray|DAD4C9,CCC5B8,B8B0A2|l|A83823;subai|素白|Pure White|FAF9F6,F1EEE8,E6E2DA|l|B83E27',
)

export const GUOSE_THEMES: readonly ThemeDefinition[] = decodeRows(
  'guose',
  'zhusha|朱砂/硃砂|Cinnabar|C8452D|d|FFE2D8;yanzhi|胭脂|Carmine|B5364B|d|FFD9E0;tenghuang|藤黄|Gamboge|F2B134|l|7A3E0A;zheshi|赭石|Ochre|A5583A|d|FFE4D6;songlv|松绿/松綠|Pine Green|3D7A5A|d|D6F5E3;zhuqing|竹青|Bamboo|7FA88A|l|1E4A30;shiqing|石青|Azurite|1F6F8B|d|CCEFFF;dailan|黛蓝|Indigo|2F4B6E|d|CCE0FF;ouhe|藕荷|Lotus|D9C7DD|l|6E3675;yuebai|月白|Moon White|EAF2F4|l|2F4B6E;mibai|米白|Rice White|F5EFE4|l|B33D27;mo|墨|Ink Black|1C1B19|d|E2634A',
  ([color, toneCode, accent]) => [
    { type: 'solid', color: `#${color!}` },
    toneCode === 'd' ? 'dark' : 'light',
    accent!,
  ],
)

export const ZHIGAN_THEMES: readonly ThemeDefinition[] = decodeRows(
  'zhigan',
  'xuanzhi|宣纸|Xuan Paper|F4EFE3|grain|l|B33D27;niupizhi|牛皮纸|Kraft Paper|D8BC95|kraft|l|7A361A;fanggeben|方格本|Grid Pad|FBFAF6|grid|l|2F4B6E;hengxianben|横线本|Ruled Pad|FBFAF6|ruled|l|B33D27;lanshai|蓝晒|Cyanotype|1F4E8C|cyanotype|d|D4E9FF;heika|黑卡|Black Card|1A1A1A|blackcard|d|E2634A',
  ([color, pattern, toneCode, accent]) => [
    { type: 'paper', color: `#${color!}`, pattern: pattern as PaperPattern },
    toneCode === 'd' ? 'dark' : 'light',
    accent!,
  ],
)

export const BUILTIN_THEMES: readonly ThemeDefinition[] = [
  ...TIANGUANG_THEMES,
  ...NIHONG_THEMES,
  ...MOSE_THEMES,
  ...GUOSE_THEMES,
  ...ZHIGAN_THEMES,
]

export const BUILTIN_THEME_MAP: ReadonlyMap<string, ThemeDefinition> = new Map(
  BUILTIN_THEMES.map((t) => [t.id, t]),
)

export function parseHexRgb(hex: string): readonly [number, number, number] | null {
  const clean = hex.trim().replace(/^#/, '')
  const full =
    clean.length === 3
      ? `${clean[0]!}${clean[0]!}${clean[1]!}${clean[1]!}${clean[2]!}${clean[2]!}`
      : clean.length === 6 || clean.length === 8
        ? clean
        : ''
  if (!full || !/^[0-9a-fA-F]+$/.test(full)) return null
  return [
    Number.parseInt(full.slice(0, 2), 16),
    Number.parseInt(full.slice(2, 4), 16),
    Number.parseInt(full.slice(4, 6), 16),
  ]
}

export function relativeLuminance(rgb: readonly [number, number, number]): number {
  const channel = (v: number) => {
    const s = Math.max(0, Math.min(1, v / 255))
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2])
}

const lumRatio = (la: number, lb: number): number =>
  (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)

export function contrastRatio(hexA: string, hexB: string): number {
  const a = parseHexRgb(hexA)
  const b = parseHexRgb(hexB)
  return a && b ? lumRatio(relativeLuminance(a), relativeLuminance(b)) : 1
}

const TONE_LUM_THRESHOLD = 0.21

const rgbToHex = (rgb: readonly number[]): string =>
  `#${rgb
    .map((c) =>
      Math.max(0, Math.min(255, Math.round(c)))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`

const mixRgb = (
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  t: number,
): readonly [number, number, number] =>
  a.map((v, i) => Math.round(v + (b[i]! - v) * t)) as unknown as readonly [number, number, number]

export function inferToneFromColor(hex: string): 'light' | 'dark' {
  const rgb = parseHexRgb(hex)
  if (!rgb) return 'light'
  return relativeLuminance(rgb) < TONE_LUM_THRESHOLD ? 'dark' : 'light'
}

const DARK_SOLID_RGB: readonly [number, number, number] = [31, 30, 27]
const DARK_FROST_RGB: readonly [number, number, number] = [18, 17, 16]
const DARK_LIFT_RGB: readonly [number, number, number] = [255, 252, 248]
const LIGHT_SOLID_RGB: readonly [number, number, number] = [255, 255, 255]
const LIGHT_DARKEN_RGB: readonly [number, number, number] = [28, 27, 25]

function bgSampleRgbs(bg: ThemeBackground): readonly (readonly [number, number, number])[] {
  if (bg.type === 'image') return [[22, 21, 19]]
  const raw =
    bg.type === 'solid' || bg.type === 'paper'
      ? [bg.color]
      : bg.type === 'linear'
        ? bg.stops
        : bg.colors
  return raw
    .map(parseHexRgb)
    .filter((rgb): rgb is readonly [number, number, number] => rgb !== null)
}

export function inferToneFromBackground(bg: ThemeBackground): 'light' | 'dark' {
  if (bg.type === 'paper' && (bg.pattern === 'cyanotype' || bg.pattern === 'blackcard')) {
    return 'dark'
  }
  const rgbs = bgSampleRgbs(bg)
  if (rgbs.length === 0) return 'light'
  const lums = rgbs.map(relativeLuminance)
  if (lums.reduce((a, b) => a + b, 0) / lums.length < TONE_LUM_THRESHOLD) return 'dark'
  if (lums.length > 1) {
    const darkInkLum = relativeLuminance(LIGHT_DARKEN_RGB)
    const lightInkLum = relativeLuminance([244, 241, 234])
    const minDark = Math.min(...lums.map((l) => lumRatio(darkInkLum, l)))
    const minLight = Math.min(...lums.map((l) => lumRatio(lightInkLum, l)))
    if (minDark < 2 && (minLight >= minDark || lums[0]! < TONE_LUM_THRESHOLD)) return 'dark'
  }
  return 'light'
}

export function representativeBgHex(bg: ThemeBackground): string {
  if (bg.type === 'solid' || bg.type === 'paper') return bg.color
  if (bg.type === 'image') return '#161513'
  const rgbs = bgSampleRgbs(bg)
  const n = rgbs.length
  if (n === 0) return '#FFFFFF'
  return rgbToHex(
    rgbs.reduce(([r, g, b], [cr, cg, cb]) => [r + cr, g + cg, b + cb], [0, 0, 0]).map((v) => v / n),
  )
}

function seededPrng(seed: number): () => number {
  let state = (Math.floor(seed) ^ 0x6d2b79f5) >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function buildMeshGradientCss(colors: readonly string[], seed: number): string {
  const palette = colors.length >= 2 ? colors : ['#FAD9C4', '#F3C6E8', '#CFE0FB']
  const rand = seededPrng(seed)
  const layers: string[] = []
  const count = Math.min(4, palette.length)
  for (let i = 0; i < count; i += 1) {
    const x = Math.round(12 + rand() * 76)
    const y = Math.round(12 + rand() * 76)
    const rx = Math.round(52 + rand() * 36)
    const ry = Math.round(52 + rand() * 36)
    const c = palette[i % palette.length]!
    layers.push(`radial-gradient(${rx}% ${ry}% at ${x}% ${y}%, ${c} 0%, transparent 72%)`)
  }
  const base = palette[0]!
  return `${layers.join(', ')}, linear-gradient(135deg, ${base}, ${palette[palette.length - 1]!})`
}

export interface BackgroundStyleResult {
  readonly backgroundImage?: string
  readonly backgroundColor?: string
  readonly backgroundSize?: string
  readonly cssBackground: string
  readonly isPaperGrain: boolean
  readonly paperPattern?: 'grain' | 'kraft' | 'grid' | 'ruled' | 'cyanotype' | 'blackcard'
  readonly imageUrl?: string
  readonly imageBlur?: number
  readonly imageDim?: number
}

export function resolveBackgroundStyle(bg: ThemeBackground): BackgroundStyleResult {
  if (bg.type === 'solid') {
    return { backgroundColor: bg.color, cssBackground: bg.color, isPaperGrain: false }
  }
  if (bg.type === 'linear' || bg.type === 'mesh') {
    const img =
      bg.type === 'linear'
        ? `linear-gradient(${bg.angle}deg, ${bg.stops.join(', ')})`
        : buildMeshGradientCss(bg.colors, bg.seed)
    return {
      backgroundImage: img,
      ...(bg.type === 'mesh' ? { backgroundColor: bg.colors[0] ?? '#F7F4EE' } : undefined),
      cssBackground: img,
      isPaperGrain: false,
    }
  }
  if (bg.type === 'paper') {
    const line = 'rgba(31,78,140,0.18)'
    const img =
      bg.pattern === 'grid'
        ? `linear-gradient(${line} 1px, transparent 1px), linear-gradient(90deg, ${line} 1px, ${bg.color} 1px)`
        : bg.pattern === 'ruled'
          ? `linear-gradient(${line} 1px, ${bg.color} 1px)`
          : undefined
    return {
      ...(img
        ? {
            backgroundImage: img,
            backgroundSize: bg.pattern === 'grid' ? '14px 14px' : '100% 18px',
          }
        : {}),
      backgroundColor: bg.color,
      cssBackground: img ?? bg.color,
      isPaperGrain: true,
      paperPattern: bg.pattern,
    }
  }
  return {
    backgroundColor: '#161513',
    cssBackground: '#161513',
    isPaperGrain: false,
    imageUrl: bg.dataUrl,
    imageBlur: bg.blur,
    imageDim: bg.dim,
  }
}

export function resolveThemeById(
  id: string,
  customThemes: readonly ThemeDefinition[] = [],
): ThemeDefinition {
  return BUILTIN_THEME_MAP.get(id) ?? customThemes.find((t) => t.id === id) ?? TIANGUANG_THEMES[0]!
}

export interface ResolvedCardPalette {
  readonly tone: 'light' | 'dark'
  readonly ink: string
  readonly inkMuted: string
  readonly accent: string
  readonly paperBg: string
  readonly paperBorder: string
  readonly badgeBg: string
}

type PaletteTuple = readonly [
  ink: string,
  inkMuted: string,
  paperBg: string,
  paperBorder: string,
  badgeBg: string,
]

const PALETTE_TABLE: Readonly<Record<SurfaceMode, readonly [PaletteTuple, PaletteTuple]>> = {
  solid: [
    ['#1C1B19', '#6B6760', '#FFFFFF', 'rgba(28,27,25,0.08)', '#F4F1EA'],
    ['#F4F1EA', 'rgba(244,241,234,0.68)', '#1F1E1B', 'rgba(255,255,255,0.08)', '#141311'],
  ],
  none: [
    ['#1C1B19', 'rgba(28,27,25,0.68)', 'transparent', 'transparent', 'rgba(255,255,255,0.66)'],
    ['#F4F1EA', 'rgba(244,241,234,0.74)', 'transparent', 'transparent', 'rgba(18,17,16,0.58)'],
  ],
  frosted: [
    [
      '#26241F',
      'rgba(38,36,31,0.64)',
      'rgba(255,255,255,0.68)',
      'rgba(255,255,255,0.72)',
      'rgba(38,36,31,0.06)',
    ],
    [
      '#F4F1EA',
      'rgba(244,241,234,0.72)',
      'rgba(18,17,16,0.44)',
      'rgba(255,255,255,0.14)',
      'rgba(15,15,17,0.72)',
    ],
  ],
}

function ensureSurfaceAccent(
  accent: string,
  surface: SurfaceMode,
  effectiveBg: ThemeBackground,
  ink: string,
  isDark: boolean,
): string {
  const rgb = parseHexRgb(accent)
  if (!rgb) return ink
  const solidRgb = isDark ? DARK_SOLID_RGB : LIGHT_SOLID_RGB
  const frostRgb = isDark ? DARK_FROST_RGB : LIGHT_SOLID_RGB
  const frostAlpha = isDark ? 0.44 : 0.68
  const targetRgb = isDark ? DARK_LIFT_RGB : LIGHT_DARKEN_RGB
  const minTarget = isDark ? 4.5 : 3
  const base = surface === 'solid' ? [] : bgSampleRgbs(effectiveBg)
  const refs =
    base.length === 0
      ? [solidRgb]
      : surface === 'frosted'
        ? base.map((c) => mixRgb(c, frostRgb, frostAlpha))
        : base
  const refLums = refs.map(relativeLuminance)
  const passes = (c: readonly [number, number, number]) => {
    const lum = relativeLuminance(c)
    return refLums.every((b) => lumRatio(lum, b) >= minTarget)
  }
  if (passes(rgb)) return accent
  for (let i = 1; i <= 12; i += 1) {
    const shifted = mixRgb(rgb, targetRgb, i / 12)
    if (passes(shifted)) return rgbToHex(shifted).toUpperCase()
  }
  return ink
}

export function resolveCardPalette(
  theme: ThemeDefinition,
  surface: SurfaceMode,
  backgroundOverride?: ThemeBackground | null,
): ResolvedCardPalette {
  const effectiveBg = backgroundOverride ?? theme.background
  const tone = backgroundOverride ? inferToneFromBackground(effectiveBg) : theme.tone
  const isDark = tone === 'dark'
  const pair = PALETTE_TABLE[surface] ?? PALETTE_TABLE.frosted
  const [ink, inkMuted, paperBg, paperBorder, badgeBg] = pair[isDark ? 1 : 0]
  return {
    tone,
    ink,
    inkMuted,
    accent: ensureSurfaceAccent(theme.accent, surface, effectiveBg, ink, isDark),
    paperBg,
    paperBorder,
    badgeBg,
  }
}

export const normalizeAngle = (angle: number): number =>
  ((Math.round(Number.isFinite(angle) ? angle : 135) % 360) + 360) % 360

export function midpointHex(hexA: string, hexB: string): string {
  const a = parseHexRgb(hexA)
  const b = parseHexRgb(hexB)
  return a && b
    ? rgbToHex(mixRgb(a, b, 0.5)).toUpperCase()
    : (b ? hexB : a ? hexA : '#E8DEC8').toUpperCase()
}

export function buildCustomGradientTheme(
  angle: number,
  stops: readonly string[],
  existing: readonly ThemeDefinition[] = [],
): ThemeDefinition {
  const clean = stops
    .map((s) => {
      const rgb = parseHexRgb(s)
      return rgb ? ([rgbToHex(rgb).toUpperCase(), rgb] as const) : null
    })
    .filter((p): p is readonly [string, readonly [number, number, number]] => p !== null)
    .slice(0, 3)
  const valid =
    clean.length >= 2
      ? clean
      : (['#DDD4F6', '#F9F1CF'] as const).map((h) => [h, parseHexRgb(h)!] as const)
  const bg: ThemeBackground = {
    type: 'linear',
    angle: normalizeAngle(angle),
    stops: valid.map((p) => p[0]),
  }
  const tone = inferToneFromBackground(bg)
  const pick = valid.reduce((a, b) =>
    Math.max(...b[1]) - Math.min(...b[1]) > Math.max(...a[1]) - Math.min(...a[1]) ? b : a,
  )[0]
  const accent = ensureSurfaceAccent(
    pick,
    'frosted',
    bg,
    tone === 'dark' ? '#F4F1EA' : '#26241F',
    tone === 'dark',
  ).toUpperCase()
  const idx =
    existing.reduce(
      (m, t) => Math.max(m, Number(/(\d+)$/.exec(t.name['zh-CN'] || t.name.en)?.[1] ?? 0)),
      0,
    ) + 1
  return makeTheme(
    'custom',
    `grad-${Date.now().toString(36)}-${idx}`,
    `自定义渐变 ${idx}`,
    '',
    `Custom Gradient ${idx}`,
    bg,
    tone,
    accent.slice(1),
  )
}

export function hexToRgba(hex: string, alpha: number): string {
  const rgb = parseHexRgb(hex)
  if (!rgb) return `rgba(255,255,255,${alpha})`
  return `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${alpha})`
}

export interface HighlightPresetSpec {
  readonly id: string
  readonly value: string | null
  readonly previewHex: string | null
  readonly labelZh: string
  readonly labelTw: string
  readonly labelEn: string
}

export const HIGHLIGHT_PRESETS: readonly HighlightPresetSpec[] =
  'yellow||#FEF08A|暖黄|Yellow;pink|#F472B6|#FBCFE8|樱粉|Rose;coral|#FB923C|#FED7AA|珊瑚橘|Coral;mint|#34D399|#A7F3D0|薄荷绿|Mint;sky|#60A5FA|#BFDBFE|冰蓝|Sky;accent|accent||随主题|Theme'
    .split(';')
    .map((row) => {
      const [id, value, previewHex, labelZh, labelEn] = row.split('|')
      return {
        id: id!,
        value: value || null,
        previewHex: previewHex || null,
        labelZh: labelZh!,
        labelTw: toTraditional(labelZh!),
        labelEn: labelEn!,
      }
    })

export interface ResolvedHighlightStyle {
  readonly bg: string
  readonly selectionBg: string
  readonly resolvedHex: string
}

export function resolveHighlightStyle(
  highlightColor: string | null | undefined,
  paletteAccent: string,
  isDarkTone: boolean,
): ResolvedHighlightStyle {
  if (!highlightColor || highlightColor.toUpperCase() === '#FACC15') {
    return {
      bg: isDarkTone ? 'rgba(250, 204, 21, 0.24)' : 'rgba(254, 240, 138, 0.72)',
      selectionBg: isDarkTone ? 'rgba(250, 204, 21, 0.42)' : 'rgba(250, 204, 21, 0.56)',
      resolvedHex: '#FACC15',
    }
  }
  const targetHex = highlightColor === 'accent' ? paletteAccent : highlightColor
  const rawRgb = parseHexRgb(targetHex)
  if (!rawRgb) {
    return resolveHighlightStyle(undefined, paletteAccent, isDarkTone)
  }
  const lum = relativeLuminance(rawRgb)
  const lightAlpha = lum > 0.65 ? 0.72 : lum > 0.42 ? 0.38 : 0.26
  const darkAlpha = lum > 0.5 ? 0.28 : 0.36
  const alpha = isDarkTone ? darkAlpha : lightAlpha
  const baseRgb: readonly [number, number, number] = isDarkTone ? DARK_SOLID_RGB : [255, 255, 255]
  const rgb =
    lumRatio(relativeLuminance(mixRgb(baseRgb, rawRgb, alpha)), relativeLuminance(baseRgb)) < 1.15
      ? mixRgb(rawRgb, isDarkTone ? [244, 241, 234] : [28, 27, 25], isDarkTone ? 0.34 : 0.16)
      : rawRgb
  const selAlpha = isDarkTone ? Math.min(0.56, darkAlpha + 0.16) : Math.min(0.78, lightAlpha + 0.18)
  return {
    bg: `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`,
    selectionBg: `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${selAlpha})`,
    resolvedHex: targetHex.toUpperCase(),
  }
}

export function preserveDeletedThemeOnCard(
  card: CardDocument,
  deleted: ThemeDefinition,
): CardDocument {
  if (card.theme !== deleted.id) return card
  const fallbackId = deleted.tone === 'dark' ? MOSE_THEMES[0]!.id : TIANGUANG_THEMES[0]!.id
  return {
    ...card,
    theme: fallbackId,
    overrides: {
      ...card.overrides,
      background: card.overrides?.background ?? deleted.background,
    },
  }
}
