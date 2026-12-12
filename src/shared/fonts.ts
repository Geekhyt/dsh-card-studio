import { toTraditional } from './i18n.ts'
import type { CustomFontEntry, FontPairId } from './schema.ts'

export interface FontPairingSpec {
  readonly id: FontPairId
  readonly nameZh: string
  readonly nameTw: string
  readonly nameEn: string
  readonly moodZh: string
  readonly moodTw: string
  readonly moodEn: string
  readonly titleFamily: string
  readonly bodyFamily: string
  readonly license: string
  readonly googleFontQuery: string
  readonly stylesheetUrls?: readonly string[]
}

const OFL_LICENSE = 'SIL OFL 1.1'
const CSS_SERIF = "'Noto Serif SC', serif"
const CSS_SANS = "'Noto Sans SC', sans-serif"
const CSS_WENKAI = `'LXGW WenKai', ${CSS_SERIF}`
const CSS_INTER = "'Inter', sans-serif"
const CSS_INTER_SANS = `'Inter', ${CSS_SANS}`
const CSS_NEWS = "'Newsreader', serif"
const CSS_DEYI = `'Smiley Sans Oblique', ${CSS_SANS}`
const CSS_FANGSONG = `'Zhuque Fangsong (technical preview)', ${CSS_SERIF}`
const CSS_CHILL = `'寒蝉全圆体', ${CSS_SANS}`
const CSS_MARKER = `'LXGW Marker Gothic', ${CSS_SANS}`
const CSS_YOZAI = `'Yozai', ${CSS_SERIF}`

const CDN = 'https://cdn.jsdelivr.net/npm/'
const WENKAI_CSS_BASE = `${CDN}lxgw-wenkai-webfont@1.7.0/`
const WENKAI_CSS_URLS: readonly string[] = [
  `${WENKAI_CSS_BASE}lxgwwenkai-regular.css`,
  `${WENKAI_CSS_BASE}lxgwwenkai-bold.css`,
]
const cf = (path: string): string => `${CDN}@chinese-fonts/${path}/result.css`
const DEYI_CSS_URLS: readonly string[] = [cf('dyh@3.0.0/dist/SmileySans-Oblique')]
const FANGSONG_CSS_URLS: readonly string[] = [cf('zqfs@3.0.0/dist/ZhuqueFangsong-Regular')]
const CHILL_CSS_URLS: readonly string[] = [
  cf('hcqyt@2.0.0/dist/ChillRoundFRegular'),
  cf('hcqyt@2.0.0/dist/ChillRoundFBold'),
]
const YOZAI_CSS_URLS: readonly string[] = [
  cf('yozai@3.0.0/dist/Yozai-Regular'),
  cf('yozai@3.0.0/dist/Yozai-Bold'),
]
const Q_SERIF = 'Noto+Serif+SC:wght@400;700'
const Q_SANS = 'Noto+Sans+SC:wght@400;500;700'
const Q_INTER = 'Inter:wght@400;600;700'
const Q_NEWS = 'Newsreader:wght@400;600'
const Q_MARKER = 'LXGW+Marker+Gothic'

const gf = (...parts: string[]): string => parts.join('&family=')

function fp(
  id: FontPairId,
  nameZh: string,
  nameEn: string,
  moodRaw: string,
  moodEn: string,
  titleFamily: string,
  body: string,
  googleFontQuery: string,
  stylesheetUrls?: readonly string[],
): FontPairingSpec {
  const [moodZh, mTw] = moodRaw.split('/')
  return {
    id,
    nameZh,
    nameTw: toTraditional(nameZh),
    nameEn,
    moodZh: moodZh!,
    moodTw: mTw || toTraditional(moodZh!),
    moodEn,
    titleFamily,
    bodyFamily: body || titleFamily,
    license: OFL_LICENSE,
    googleFontQuery,
    ...(stylesheetUrls ? { stylesheetUrls } : {}),
  }
}

function rf(
  id: string,
  label: string,
  css: string,
  googleFontQuery: string,
  labelEn = '',
  stylesheetUrls?: readonly string[],
): RoleFontChoice {
  const tw = toTraditional(label)
  return {
    id,
    label,
    ...(tw !== label ? { labelTw: tw } : {}),
    ...(labelEn ? { labelEn } : {}),
    css,
    license: OFL_LICENSE,
    googleFontQuery,
    ...(stylesheetUrls ? { stylesheetUrls } : {}),
  }
}

export const FONT_PAIRINGS: readonly FontPairingSpec[] = [
  fp(
    'wenkai',
    '文楷',
    'WenKai',
    '亲切 · 手写感',
    'Warm & Handcrafted',
    CSS_WENKAI,
    '',
    Q_SERIF,
    WENKAI_CSS_URLS,
  ),
  fp(
    'songya',
    '宋雅',
    'Song Serif',
    '文学 · 郑重',
    'Editorial & Literary',
    CSS_SERIF,
    `'Newsreader', ${CSS_SERIF}`,
    gf(Q_SERIF, Q_NEWS),
  ),
  fp(
    'heijian',
    '黑简',
    'Clean Sans',
    '清晰 · 科技',
    'Crisp & Technical',
    CSS_INTER_SANS,
    '',
    gf(Q_SANS, Q_INTER),
  ),
  fp(
    'deyi',
    '得意黑',
    'Smiley Sans',
    '醒目 · 封面',
    'Bold Cover Display',
    CSS_DEYI,
    CSS_INTER_SANS,
    gf(Q_SANS, Q_INTER),
    DEYI_CSS_URLS,
  ),
  fp(
    'fangsong',
    '仿宋',
    'Zhuque Fangsong',
    '书卷 · 古韵',
    'Classic Book',
    CSS_FANGSONG,
    `'Newsreader', ${CSS_FANGSONG}`,
    gf(Q_SERIF, Q_NEWS),
    FANGSONG_CSS_URLS,
  ),
  fp(
    'xinzhisong',
    '全圆',
    'Chill Round',
    '温润 · 亲和',
    'Warm Rounded',
    `'寒蝉全圆体 Bold', ${CSS_CHILL}`,
    CSS_CHILL,
    gf(Q_SANS, Q_INTER),
    CHILL_CSS_URLS,
  ),
  fp(
    'xiaowei',
    '漫黑',
    'Marker Gothic',
    '轻盈 · 灵动',
    'Playful Marker',
    CSS_MARKER,
    CSS_INTER_SANS,
    gf(Q_MARKER, Q_SANS, Q_INTER),
  ),
  fp(
    'kaishu',
    '悠哉',
    'Yozai Hand',
    '手札 · 雅致/手札 · 雅緻',
    'Handwritten Note',
    CSS_YOZAI,
    '',
    Q_SERIF,
    YOZAI_CSS_URLS,
  ),
]

export const FONT_PAIR_MAP: ReadonlyMap<string, FontPairingSpec> = new Map(
  FONT_PAIRINGS.map((f) => [f.id, f]),
)

export interface RoleFontChoice {
  readonly id: string
  readonly label: string
  readonly labelTw?: string
  readonly labelEn?: string
  readonly css: string
  readonly license: string
  readonly googleFontQuery?: string
  readonly stylesheetUrls?: readonly string[]
}

export const ROLE_FONT_CHOICES: readonly RoleFontChoice[] = [
  rf('wenkai', '霞鹜文楷', CSS_WENKAI, Q_SERIF, 'LXGW WenKai', WENKAI_CSS_URLS),
  rf('noto-serif', '思源宋体', CSS_SERIF, Q_SERIF, 'Noto Serif SC'),
  rf('noto-sans', '思源黑体', CSS_SANS, Q_SANS, 'Noto Sans SC'),
  rf('smiley-sans', '得意黑', CSS_DEYI, Q_SANS, 'Smiley Sans', DEYI_CSS_URLS),
  rf('zhuque-fangsong', '朱雀仿宋', CSS_FANGSONG, Q_SERIF, 'Zhuque Fangsong', FANGSONG_CSS_URLS),
  rf('chill-round', '寒蝉全圆体', CSS_CHILL, Q_SANS, 'Chill Round', [CHILL_CSS_URLS[0]!]),
  rf('marker-gothic', '霞鹜漫黑', CSS_MARKER, gf(Q_MARKER, Q_SANS), 'LXGW Marker Gothic'),
  rf('yozai', '悠哉字体', CSS_YOZAI, Q_SERIF, 'Yozai', YOZAI_CSS_URLS),
  rf('inter', 'Inter', CSS_INTER, Q_INTER),
  rf('newsreader', 'Newsreader', CSS_NEWS, Q_NEWS),
]

export const ROLE_FONT_MAP: ReadonlyMap<string, RoleFontChoice> = new Map(
  ROLE_FONT_CHOICES.map((c) => [c.id, c]),
)

export const LEGACY_ROLE_FONT_ALIAS: Readonly<Record<string, string>> = {
  'system-serif': 'noto-serif',
  'system-sans': 'noto-sans',
  'system-kai': 'wenkai',
  qingke: 'smiley-sans',
  'cactus-serif': 'zhuque-fangsong',
  'chiron-sung': 'noto-serif',
  xiaowei: 'marker-gothic',
  mashanzheng: 'yozai',
}

export interface ResolvedFontStacks {
  readonly title: string
  readonly body: string
}

export function sanitizeFontFamily(family: string): string {
  return family.replace(/['"\\;{}<>()\r\n]/g, '').trim()
}

export function formatCustomFontFamily(family: string, fallback = ''): string {
  const safe = sanitizeFontFamily(family)
  if (!safe) return fallback
  return fallback ? `'${safe}', ${fallback}` : `'${safe}'`
}

export function resolveFontStacks(
  fontPairId: string,
  overrides?: {
    readonly title?: string | null
    readonly body?: string | null
  },
  customFonts: readonly CustomFontEntry[] = [],
): ResolvedFontStacks {
  const pair = FONT_PAIR_MAP.get(fontPairId) ?? FONT_PAIRINGS[0]!
  const resolveSingle = (override: string | null | undefined, fallback: string): string => {
    if (!override) return fallback
    const custom = customFonts.find((f) => f.id === override || f.family === override)
    if (custom) return formatCustomFontFamily(custom.family, fallback)
    const normalized = LEGACY_ROLE_FONT_ALIAS[override] ?? override
    const choice = ROLE_FONT_MAP.get(normalized)
    if (choice) return choice.css
    const legacyPair = FONT_PAIR_MAP.get(normalized)
    if (legacyPair) return legacyPair.bodyFamily
    const legacyStack = FONT_PAIRINGS.find(
      (p) => p.bodyFamily === override || p.titleFamily === override,
    )
    if (legacyStack) return override
    return fallback
  }
  return {
    title: resolveSingle(overrides?.title, pair.titleFamily),
    body: resolveSingle(overrides?.body, pair.bodyFamily),
  }
}
