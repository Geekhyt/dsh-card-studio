import { memoSet } from './constants.ts'

export type InlineNode =
  | { readonly type: 'text'; readonly value: string }
  | { readonly type: 'strong'; readonly children: readonly InlineNode[] }
  | { readonly type: 'em'; readonly children: readonly InlineNode[] }
  | { readonly type: 'del'; readonly children: readonly InlineNode[] }
  | { readonly type: 'highlight'; readonly children: readonly InlineNode[] }
  | { readonly type: 'link'; readonly label: string; readonly href: string }

export type MarkdownBlock =
  | {
      readonly type: 'heading'
      readonly level: 1 | 2 | 3 | 4 | 5 | 6
      readonly inline: readonly InlineNode[]
      readonly text: string
    }
  | { readonly type: 'paragraph'; readonly inline: readonly InlineNode[]; readonly text: string }
  | { readonly type: 'blockquote'; readonly inline: readonly InlineNode[]; readonly text: string }
  | {
      readonly type: 'listItem'
      readonly ordered: boolean
      readonly index: number
      readonly checked?: boolean
      readonly inline: readonly InlineNode[]
      readonly text: string
    }
  | { readonly type: 'hr' }
  | { readonly type: 'pageBreak' }
  | {
      readonly type: 'qa'
      readonly role: 'q' | 'a'
      readonly inline: readonly InlineNode[]
      readonly text: string
    }

export function applyChineseTypography(text: string): string {
  return text
    .replace(/([\u4e00-\u9fff])([A-Za-z0-9])/g, '$1\u2009$2')
    .replace(/([A-Za-z0-9])([\u4e00-\u9fff])/g, '$1\u2009$2')
}

function sanitizeHref(href: string): string {
  const trimmed = href.trim()
  if (/^(?:https?:|mailto:)/i.test(trimmed)) return trimmed
  return ''
}

export function parseInline(text: string): readonly InlineNode[] {
  const nodes: InlineNode[] = []
  let i = 0
  let buf = ''
  const nextCache = new Int32Array(8).fill(-2)
  let parenCloseMap: Int32Array | null = null

  const findNext = (slot: number, marker: string, from: number): number => {
    if (nextCache[slot] !== -1 && nextCache[slot]! < from) {
      nextCache[slot] = text.indexOf(marker, from)
    }
    return nextCache[slot]!
  }

  const findBoundaryUnder = (slot: number, marker: string, from: number): number => {
    const cached = nextCache[slot]!
    if (cached !== -1 && cached <= from) {
      let search = Math.max(from + 1, cached)
      let found = -1
      while (search < text.length) {
        const candidate = text.indexOf(marker, search)
        if (candidate === -1) break
        if (!/[A-Za-z0-9_]/.test(text[candidate + marker.length] ?? '')) {
          found = candidate
          break
        }
        search = candidate + 1
      }
      nextCache[slot] = found
    }
    return nextCache[slot]!
  }

  const getParenClose = (openIdx: number): number => {
    if (parenCloseMap === null) {
      parenCloseMap = new Int32Array(text.length).fill(-1)
      const stack: number[] = []
      for (let k = 0; k < text.length; k += 1) {
        const ch = text[k]
        if (ch === '(') stack.push(k)
        else if (ch === ')' && stack.length > 0) {
          parenCloseMap[stack.pop()!] = k
        }
      }
    }
    return parenCloseMap[openIdx] ?? -1
  }

  const flush = () => {
    if (buf) {
      nodes.push({ type: 'text', value: applyChineseTypography(buf) })
      buf = ''
    }
  }

  const matchWrapped = (
    slot: number,
    marker: string,
    type: 'strong' | 'em' | 'highlight' | 'del',
    boundary = false,
  ): boolean => {
    const len = marker.length
    if (
      (boundary && i > 0 && /[A-Za-z0-9_]/.test(text[i - 1]!)) ||
      (len === 1 ? text[i] !== marker || text[i + 1] === marker : !text.startsWith(marker, i))
    ) {
      return false
    }
    const end = (boundary ? findBoundaryUnder : findNext)(slot, marker, i + len)
    if (end === -1 || end <= i + len) return false
    flush()
    nodes.push({ type, children: parseInline(text.slice(i + len, end)) })
    i = end + len
    return true
  }

  const matchBracketLink = (from: number): readonly [string, string, number] | null => {
    const closeBracket = findNext(0, ']', from)
    if (closeBracket === -1 || text[closeBracket + 1] !== '(') return null
    const closeParen = getParenClose(closeBracket + 1)
    if (closeParen === -1) return null
    return [
      text.slice(from, closeBracket),
      text.slice(closeBracket + 2, closeParen),
      closeParen + 1,
    ]
  }

  while (i < text.length) {
    if (text[i] === '!' && text[i + 1] === '[') {
      const hit = matchBracketLink(i + 2)
      if (hit) {
        const alt = hit[0].trim()
        if (alt) {
          flush()
          nodes.push({ type: 'text', value: applyChineseTypography(alt) })
        }
        i = hit[2]
        continue
      }
    }

    if (text.startsWith('***', i)) {
      const end = findNext(1, '***', i + 3)
      if (end !== -1 && end > i + 3) {
        flush()
        nodes.push({
          type: 'strong',
          children: [{ type: 'em', children: parseInline(text.slice(i + 3, end)) }],
        })
        i = end + 3
        continue
      }
    }

    if (
      matchWrapped(2, '**', 'strong') ||
      matchWrapped(3, '==', 'highlight') ||
      matchWrapped(4, '~~', 'del') ||
      matchWrapped(5, '*', 'em') ||
      matchWrapped(6, '__', 'strong', true) ||
      matchWrapped(7, '_', 'em', true)
    ) {
      continue
    }

    if (text[i] === '[') {
      const hit = matchBracketLink(i + 1)
      if (hit) {
        const safeHref = sanitizeHref(hit[1])
        const label = applyChineseTypography(hit[0])
        flush()
        nodes.push(
          safeHref ? { type: 'link', label, href: safeHref } : { type: 'text', value: label },
        )
        i = hit[2]
        continue
      }
    }

    buf += text[i]
    i += 1
  }

  flush()
  return nodes
}

const DANGEROUS_PAIR_TAGS = new Set(['script', 'iframe', 'style', 'object', 'svg'])

function findHtmlTagEnd(text: string, from: number): number {
  let quote = ''
  for (let i = from; i < text.length; i += 1) {
    const ch = text[i]!
    if (quote) {
      if (ch === quote) quote = ''
      continue
    }
    if (ch === '"' || ch === "'") quote = ch
    else if (ch === '>') return i
    else if (ch === '<') return -1
  }
  return -1
}

const DOM_EVENT_ATTR_RE =
  /^on(?:a[bcfnu]|b[elo]|c(?:an|h|l|o|u)|d[bru]|e(?:mp|nd|nt|rr)|f[iou]|go|ha|in|ke|l[aeo]|m[eo]|o[fnpr]|p[alor]|r[ae]|s[cehltu]|t(?:i|og|ou|r)|un|vo|wa[iy]|wh)/i

function hasDangerousHtmlAttrs(attrs: string): boolean {
  const re = /"[^"]*"|'[^']*'|(?<=^|[\s/"'])([a-z_:][a-z0-9_.:-]*)\s*=/gi
  for (let m = re.exec(attrs); m !== null; m = re.exec(attrs)) {
    if (m[1] && DOM_EVENT_ATTR_RE.test(m[1])) return true
  }
  return false
}

export function stripDangerousHtml(input: string): string {
  let cur = input.replace(/\0/g, '')
  if (!cur.includes('<')) return cur
  const openRe = /<([a-z][a-z0-9_:-]*)/gi
  for (let pass = 0; pass < 32; pass += 1) {
    if (!cur.includes('<')) break
    let out = ''
    let pos = 0
    let changed = false
    openRe.lastIndex = 0
    for (let m = openRe.exec(cur); m !== null; m = openRe.exec(cur)) {
      if (m.index < pos) continue
      const lt = m.index
      const tag = m[1]!.toLowerCase()
      const nameEnd = lt + 1 + tag.length
      if (DANGEROUS_PAIR_TAGS.has(tag)) {
        const gt = findHtmlTagEnd(cur, nameEnd)
        const isTailSafe = tag === 'svg' || tag === 'object'
        if (gt === -1) {
          if (isTailSafe) {
            openRe.lastIndex = nameEnd
            continue
          }
          out += cur.slice(pos, lt)
          pos = cur.length
          changed = true
          break
        }
        const closeRe = new RegExp(`</${tag}(?![a-z0-9_:-])`, 'gi')
        closeRe.lastIndex = gt + 1
        const cm = closeRe.exec(cur)
        const endGt = cm ? cur.indexOf('>', cm.index + 2 + tag.length) : -1
        out += cur.slice(pos, lt)
        pos = endGt === -1 ? (isTailSafe ? gt + 1 : cur.length) : endGt + 1
        changed = true
        if (pos === cur.length) break
        openRe.lastIndex = pos
        continue
      }
      const nextCh = cur[nameEnd] ?? ''
      if (tag === 'embed' || /[\s/]/.test(nextCh)) {
        const gt = findHtmlTagEnd(cur, nameEnd)
        if (gt !== -1) {
          if (tag === 'embed' || hasDangerousHtmlAttrs(cur.slice(nameEnd, gt))) {
            out += cur.slice(pos, lt)
            pos = gt + 1
            changed = true
            openRe.lastIndex = pos
            continue
          }
          openRe.lastIndex = gt + 1
        }
      }
    }
    if (!changed) break
    cur = out + cur.slice(pos)
  }
  return cur
}

const PAGE_BREAK_LINE_RE = /^(?:---page---|<!--\s*pagebreak\s*-->)$/i
const HR_LINE_RE = /^(?:---+|\*\*\*+|___+)$/
const QA_LINE_START_RE = /^(Q|问|Question|A|答|Answer)\s*[:：]/i
const UL_LINE_START_RE = /^(?:[-*+]\s+|[•·]\s*)/
const OL_LINE_START_RE = /^(\d+)(?:[.)]\s+|、\s*)/

function isBlockTerminatorLine(trimmed: string): boolean {
  return (
    !trimmed ||
    /^#{1,6}\s+/.test(trimmed) ||
    trimmed.startsWith('>') ||
    PAGE_BREAK_LINE_RE.test(trimmed) ||
    HR_LINE_RE.test(trimmed)
  )
}

export interface MarkdownBlockSpan {
  readonly block: MarkdownBlock
  readonly startLine: number
  readonly endLine: number
}

export function parseMarkdownBlockSpans(raw: string): readonly MarkdownBlockSpan[] {
  const cleaned = stripDangerousHtml(raw).replace(/\r\n?/g, '\n')
  const lines = cleaned.split('\n')
  const spans: MarkdownBlockSpan[] = []
  let i = 0
  let orderedCounter = 0

  while (i < lines.length) {
    const startLine = i
    const line = lines[i] ?? ''
    const trimmed = line.trim()
    const push = (block: MarkdownBlock, keepOrdered = false) => {
      if (!keepOrdered) orderedCounter = 0
      spans.push({ block, startLine, endLine: i })
    }

    if (!trimmed) {
      orderedCounter = 0
      i += 1
      continue
    }

    if (PAGE_BREAK_LINE_RE.test(trimmed)) {
      i += 1
      push({ type: 'pageBreak' })
      continue
    }

    if (HR_LINE_RE.test(trimmed)) {
      i += 1
      push({ type: 'hr' })
      continue
    }

    const headingMatch = /^(#{1,6})\s+(.+)$/.exec(trimmed)
    if (headingMatch) {
      const level = headingMatch[1]!.length as 1 | 2 | 3 | 4 | 5 | 6
      const text = headingMatch[2]!.trim()
      i += 1
      push({ type: 'heading', level, inline: parseInline(text), text })
      continue
    }

    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = []
      while (i < lines.length && (lines[i] ?? '').trim().startsWith('>')) {
        quoteLines.push((lines[i] ?? '').trim().replace(/^>\s?/, ''))
        i += 1
      }
      const text = quoteLines.join('\n').trim()
      push({ type: 'blockquote', inline: parseInline(text), text })
      continue
    }

    const qaMatch = QA_LINE_START_RE.exec(trimmed)
    if (qaMatch) {
      const text = trimmed.slice(qaMatch[0].length).trim()
      if (text) {
        const role = /^(?:q|问|question)$/i.test(qaMatch[1]!) ? 'q' : 'a'
        i += 1
        push({ type: 'qa', role, inline: parseInline(text), text })
        continue
      }
    }

    const taskMatch = /^[-*+]\s+\[([ xX])\]\s+(.+)$/.exec(trimmed)
    if (taskMatch) {
      const checked = taskMatch[1]!.toLowerCase() === 'x'
      const text = taskMatch[2]!.trim()
      i += 1
      push({
        type: 'listItem',
        ordered: false,
        index: 0,
        checked,
        inline: parseInline(text),
        text,
      })
      continue
    }

    const ulMatch = UL_LINE_START_RE.exec(trimmed)
    const olMatch = !ulMatch ? OL_LINE_START_RE.exec(trimmed) : null
    const listMatch = ulMatch ?? olMatch
    if (listMatch) {
      const text = trimmed.slice(listMatch[0].length).trim()
      if (text) {
        orderedCounter = olMatch ? Number.parseInt(olMatch[1]!, 10) : orderedCounter + 1
        i += 1
        push(
          {
            type: 'listItem',
            ordered: Boolean(olMatch),
            index: orderedCounter,
            inline: parseInline(text),
            text,
          },
          true,
        )
        continue
      }
    }

    const paraLines: string[] = [trimmed]
    i += 1
    while (i < lines.length) {
      const next = (lines[i] ?? '').trim()
      if (
        isBlockTerminatorLine(next) ||
        UL_LINE_START_RE.test(next) ||
        OL_LINE_START_RE.test(next) ||
        QA_LINE_START_RE.test(next)
      ) {
        break
      }
      paraLines.push(next)
      i += 1
    }
    const text = paraLines.join('\n')
    push({ type: 'paragraph', inline: parseInline(text), text })
  }

  return spans
}

function parseCachedBlocks(raw: string) {
  const hit = MD_BLOCKS_CACHE.get(raw)
  if (hit) return hit
  const all = parseMarkdownBlockSpans(raw).map((s) => s.block)
  const visible = all.filter((b) => b.type !== 'pageBreak')
  return raw.length <= 32768
    ? memoSet(MD_BLOCKS_CACHE, raw, [all, visible] as const, 128)
    : ([all, visible] as const)
}

const MD_BLOCKS_CACHE = new Map<
  string,
  readonly [readonly MarkdownBlock[], readonly MarkdownBlock[]]
>()
const PREVIEW_TEXT_CACHE = new Map<string, string>()

export function parseMarkdownBlocks(raw: string): readonly MarkdownBlock[] {
  return parseCachedBlocks(raw)[0]
}

export function parseVisibleBlocks(raw: string): readonly MarkdownBlock[] {
  return parseCachedBlocks(raw)[1]
}

export function stripMarkdownForPreview(raw: string): string {
  const sample = raw.length > 2000 ? raw.slice(0, 2000) : raw
  const cached = PREVIEW_TEXT_CACHE.get(sample)
  if (cached !== undefined) return cached
  const cleaned = sample
    .replace(/\r\n?/g, '\n')
    .replace(/^(?:---page---|<!--\s*pagebreak\s*-->|\s*(?:---+|\*\*\*+|___+)\s*)$/gim, ' ')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s*#{1,6}\s+/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/^\s*(?:[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|[•·]\s*)/gm, '')
    .replace(/(\*\*\*|\*\*|~~|==|\*)/g, '')
    .replace(/(^|[^A-Za-z0-9_])(__?)([^_\n]+)\2(?=[^A-Za-z0-9_]|$)/g, '$1$3')
    .replace(/\s+/g, ' ')
    .trim()
  return memoSet(PREVIEW_TEXT_CACHE, sample, cleaned, 256)
}
