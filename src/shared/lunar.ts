import { memoSet, pad2, type TimestampFormat } from './constants.ts'
import type { UiLocale } from './i18n.ts'

const STEMS = '甲乙丙丁戊己庚辛壬癸'
const BRANCHES = '子丑寅卯辰巳午未申酉戌亥'
const LUNAR_MONTHS = '正二三四五六七八九十冬腊'
const CN_DIGITS = '一二三四五六七八九'
const LUNAR_DAYS: readonly string[] = Array.from({ length: 30 }, (_, i) =>
  (i + 1) % 10 === 0
    ? `${'初二三'[Math.floor(i / 10)]!}十`
    : `${'初十廿'[Math.floor(i / 10)]!}${CN_DIGITS[i % 10]!}`,
)
const MONTHS_EN: readonly string[] = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')

let cachedLunarFormatter: Intl.DateTimeFormat | null | undefined

function getLunarFormatter(): Intl.DateTimeFormat | null {
  if (cachedLunarFormatter !== undefined) return cachedLunarFormatter
  try {
    cachedLunarFormatter = new Intl.DateTimeFormat('zh-CN-u-ca-chinese', {
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
    })
  } catch {
    cachedLunarFormatter = null
  }
  return cachedLunarFormatter
}

const fmtDotDate = (d: Date): string =>
  `${d.getFullYear()}.${pad2(d.getMonth() + 1)}.${pad2(d.getDate())}`

const parseClampedDigits = (clean: string, max: number): number => {
  const digits = clean.replace(/\D/g, '')
  const num = digits ? Number.parseInt(digits, 10) : 0
  return num >= 1 && num <= max ? num : 1
}

function parseLunarMonth(monthRaw: string): number {
  const clean = monthRaw
    .replace(/^[闰閏]/, '')
    .replace(/(?:月|bis)$/i, '')
    .trim()
  if (clean.length === 1) {
    const idx = LUNAR_MONTHS.indexOf(clean)
    if (idx !== -1) return idx + 1
    if (clean === '一') return 1
    if (clean === '臘') return 12
  }
  if (clean === '十一') return 11
  if (clean === '十二') return 12
  return parseClampedDigits(clean, 12)
}

function parseLunarDay(dayRaw: string): number {
  const clean = dayRaw.replace(/日$/, '').trim()
  const labelIdx = LUNAR_DAYS.indexOf(clean)
  if (labelIdx !== -1) return labelIdx + 1
  if (clean.startsWith('二十') && clean.length === 3) {
    const unit = CN_DIGITS.indexOf(clean[2]!)
    if (unit !== -1) return 21 + unit
  }
  return parseClampedDigits(clean, 30)
}

const LUNAR_DATE_CACHE = new Map<string, string>()

function formatLunarDate(date: Date, locale?: UiLocale): string {
  const ts = date.getTime()
  if (Number.isNaN(ts)) {
    return fmtDotDate(date)
  }
  const key = `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}-${locale === 'zh-TW' ? 1 : 0}`
  const cached = LUNAR_DATE_CACHE.get(key)
  if (cached !== undefined) return cached
  let result: string
  try {
    const fmt = getLunarFormatter()
    if (!fmt) throw new Error('Lunar formatter unavailable')
    const parts = fmt.formatToParts(date)
    const parsedYear = Number.parseInt(
      parts.find((p) => String(p.type) === 'relatedYear')?.value ?? '',
      10,
    )
    const relatedYear = Number.isFinite(parsedYear) ? parsedYear : date.getFullYear()
    const monthRaw = parts.find((p) => p.type === 'month')?.value ?? '1'
    const dayRaw = parts.find((p) => p.type === 'day')?.value ?? '1'
    const isLeap = /^[闰閏]/.test(monthRaw) || monthRaw.includes('bis')
    const monthNum = parseLunarMonth(monthRaw)
    const dayNum = parseLunarDay(dayRaw)
    const stem = STEMS[(((relatedYear - 4) % 10) + 10) % 10]!
    const branch = BRANCHES[(((relatedYear - 4) % 12) + 12) % 12]!
    const mName = monthNum === 12 && locale === 'zh-TW' ? '臘' : LUNAR_MONTHS[monthNum - 1]!
    const dName = LUNAR_DAYS[dayNum - 1]!
    const leapChar = isLeap ? (locale === 'zh-TW' ? '閏' : '闰') : ''
    result = `${stem}${branch}年${leapChar}${mName}月${dName}`
  } catch {
    result = fmtDotDate(date)
  }
  return memoSet(LUNAR_DATE_CACHE, key, result, 64)
}

export function formatCardTimestamp(
  isoDate: string,
  format: TimestampFormat,
  locale?: UiLocale,
): string {
  if (format === 'off') return ''
  const d = new Date(isoDate)
  const date = Number.isNaN(d.getTime()) ? new Date() : d
  switch (format) {
    case 'time-date':
      return `${fmtDotDate(date)} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`
    case 'date':
      return fmtDotDate(date)
    case 'locale-date':
      return locale === 'en'
        ? `${MONTHS_EN[date.getMonth()]!} ${date.getDate()}, ${date.getFullYear()}`
        : `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`
    case 'lunar':
      return formatLunarDate(date, locale)
  }
}

export function resolveCardTimestamp(
  updatedAt: string,
  elements: { readonly timestamp: TimestampFormat; readonly timestampText?: string },
  locale?: UiLocale,
): string {
  if (elements.timestamp === 'off') return ''
  return elements.timestampText !== undefined
    ? elements.timestampText.trim()
    : formatCardTimestamp(updatedAt, elements.timestamp, locale)
}
