import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { Features, transform } from 'lightningcss'

const LOCAL_CSS_IMPORT_RE = /^@import\s+['"](\.[^'"]+\.css)['"]\s*;\s*$/

export interface ParsedCssRule {
  readonly selector: string
  readonly selectors: readonly string[]
  readonly declarations: ReadonlyMap<string, string>
  readonly atRules: readonly string[]
}

export function readExpandedCss(filePath: string, seen = new Set<string>()): string {
  const abs = resolve(filePath)
  if (seen.has(abs)) return ''
  seen.add(abs)
  return readFileSync(abs, 'utf8')
    .split('\n')
    .map((line) => {
      const m = LOCAL_CSS_IMPORT_RE.exec(line.trim())
      return m?.[1] ? readExpandedCss(resolve(dirname(abs), m[1]), seen) : line
    })
    .join('\n')
}

function normalizeWs(value: string): string {
  return value.replace(/\s+/g, ' ').trim()
}

function splitTopLevel(input: string, delimiter: string): string[] {
  const parts: string[] = []
  let start = 0
  let paren = 0
  let bracket = 0
  let quote: '' | '"' | "'" = ''
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!
    if (quote) {
      if (ch === '\\') {
        i++
      } else if (ch === quote) {
        quote = ''
      }
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
    } else if (ch === '(') {
      paren++
    } else if (ch === ')') {
      paren = Math.max(0, paren - 1)
    } else if (ch === '[') {
      bracket++
    } else if (ch === ']') {
      bracket = Math.max(0, bracket - 1)
    } else if (ch === delimiter && paren === 0 && bracket === 0) {
      parts.push(input.slice(start, i))
      start = i + 1
    }
  }
  parts.push(input.slice(start))
  return parts
}

function parseDeclarations(block: string): Map<string, string> {
  const decls = new Map<string, string>()
  for (const raw of splitTopLevel(block, ';')) {
    const trimmed = raw.trim()
    if (!trimmed) continue
    const colon = trimmed.indexOf(':')
    if (colon <= 0) continue
    const prop = trimmed.slice(0, colon).trim().toLowerCase()
    const val = normalizeWs(trimmed.slice(colon + 1))
    decls.set(prop, val)
  }
  return decls
}

function parseBlocks(css: string, atRules: readonly string[], out: ParsedCssRule[]): void {
  let i = 0
  const len = css.length
  while (i < len) {
    while (i < len && /\s/.test(css[i]!)) i++
    if (i >= len) break
    const headerStart = i
    let quote: '' | '"' | "'" = ''
    let paren = 0
    while (i < len) {
      const ch = css[i]!
      if (quote) {
        if (ch === '\\') {
          i += 2
          continue
        }
        if (ch === quote) quote = ''
        i++
        continue
      }
      if (ch === '"' || ch === "'") {
        quote = ch
        i++
        continue
      }
      if (ch === '(') paren++
      else if (ch === ')') paren = Math.max(0, paren - 1)
      else if (paren === 0 && (ch === '{' || ch === ';')) break
      i++
    }
    if (i >= len) break
    const header = normalizeWs(css.slice(headerStart, i))
    if (css[i] === ';') {
      i++
      continue
    }
    i++
    const bodyStart = i
    let depth = 1
    quote = ''
    while (i < len && depth > 0) {
      const ch = css[i]!
      if (quote) {
        if (ch === '\\') {
          i += 2
          continue
        }
        if (ch === quote) quote = ''
        i++
        continue
      }
      if (ch === '"' || ch === "'") {
        quote = ch
      } else if (ch === '{') {
        depth++
      } else if (ch === '}') {
        depth--
        if (depth === 0) break
      }
      i++
    }
    const body = css.slice(bodyStart, i)
    if (i < len && css[i] === '}') i++
    if (!header) continue
    if (header.startsWith('@')) {
      if (header.startsWith('@keyframes') || header.startsWith('@font-face')) continue
      parseBlocks(body, [...atRules, header], out)
    } else {
      const selectors = splitTopLevel(header, ',')
        .map(normalizeWs)
        .filter((s) => s.length > 0)
      out.push({
        selector: header,
        selectors,
        declarations: parseDeclarations(body),
        atRules,
      })
    }
  }
}

export function compileExpandedCss(filePath: string): string {
  const expanded = readExpandedCss(filePath)
  const result = transform({
    filename: resolve(filePath),
    code: Buffer.from(expanded),
    minify: false,
    include: Features.Nesting,
  })
  return new TextDecoder().decode(result.code)
}

export function parseCssRules(filePath: string): readonly ParsedCssRule[] {
  const compiled = compileExpandedCss(filePath)
  const rules: ParsedCssRule[] = []
  parseBlocks(compiled, [], rules)
  return rules
}

export function findCssRules(
  rules: readonly ParsedCssRule[],
  predicate: (rule: ParsedCssRule) => boolean,
): readonly ParsedCssRule[] {
  return rules.filter(predicate)
}

export function collectDeclarationsForSelector(
  rules: readonly ParsedCssRule[],
  selectorMatcher: (selector: string, rule: ParsedCssRule) => boolean,
): Map<string, string> {
  const merged = new Map<string, string>()
  for (const rule of rules) {
    if (rule.selectors.some((s) => selectorMatcher(s, rule))) {
      for (const [k, v] of rule.declarations) merged.set(k, v)
    }
  }
  return merged
}
