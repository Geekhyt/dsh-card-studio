import {
  type InlineNode,
  type MarkdownBlock,
  parseInline,
  parseVisibleBlocks,
} from '../../shared/markdown.ts'
import type { TemplateId } from '../../shared/schema.ts'

export type RichFormatAction =
  | 'heading'
  | 'bold'
  | 'italic'
  | 'highlight'
  | 'quote'
  | 'list'
  | 'pageBreak'

type RichBlockKind = 'paragraph' | 'heading' | 'blockquote' | 'list'

export interface RichFormatState {
  readonly bold: boolean
  readonly italic: boolean
  readonly highlight: boolean
  readonly block: RichBlockKind
}

interface RichRenderOptions {
  readonly pageBreakLabel: string
  readonly template: TemplateId
}

interface RichFormatLabels {
  readonly pageBreakLabel: string
}

export const DEFAULT_RICH_FORMAT_STATE: RichFormatState = {
  bold: false,
  italic: false,
  highlight: false,
  block: 'paragraph',
}

export function isMacPlatform(): boolean {
  if (typeof navigator === 'undefined') return false
  return /mac|iphone|ipad|ipod/i.test(navigator.platform || navigator.userAgent)
}

const SHORTCUT_KEYS: Readonly<Record<RichFormatAction, string>> = {
  heading: '⌘⇧1',
  bold: '⌘B',
  italic: '⌘I',
  highlight: '⌘⇧H',
  quote: '⌘⇧.',
  list: '⌘⇧8',
  pageBreak: '⌘↵',
}

export function formatShortcutLabel(action: RichFormatAction, mac: boolean): string {
  const s = SHORTCUT_KEYS[action]
  return mac ? s : s.replace('⌘', 'Ctrl+').replace('⇧', 'Shift+').replace('↵', 'Enter')
}

export function matchRichFormatShortcut(event: KeyboardEvent): RichFormatAction | null {
  if (!(event.metaKey || event.ctrlKey) || event.altKey || event.getModifierState?.('AltGraph')) {
    return null
  }
  const { code } = event
  const key = event.key.toLowerCase()
  if (!event.shiftKey) {
    return code === 'KeyB' || key === 'b'
      ? 'bold'
      : code === 'KeyI' || key === 'i'
        ? 'italic'
        : code === 'Enter' || event.key === 'Enter'
          ? 'pageBreak'
          : null
  }
  return code === 'Digit1' || key === '1' || key === '!'
    ? 'heading'
    : code === 'KeyH' || key === 'h'
      ? 'highlight'
      : code === 'Period' || key === '.' || key === '>'
        ? 'quote'
        : code === 'Digit8' || key === '8' || key === '*'
          ? 'list'
          : null
}

function createBlockEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  kind: string,
  inline?: readonly InlineNode[],
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  el.dataset.fcBlock = kind
  if (inline) fillInlineOrBr(el, inline)
  return el
}

function walkTextNodes(root: Node, fn: (textNode: Text) => unknown): void {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  let node = walker.nextNode()
  while (node) {
    if (fn(node as Text) === true) break
    node = walker.nextNode()
  }
}

function selectRangeWith(fn: (r: Range) => void, selArg?: Selection | null): Range | null {
  const sel = selArg ?? window.getSelection()
  if (!sel) return null
  const r = document.createRange()
  fn(r)
  sel.removeAllRanges()
  sel.addRange(r)
  return r
}

function setCollapsedCaret(sel: Selection, node: Node, offset: number): void {
  selectRangeWith((r) => {
    r.setStart(node, offset)
    r.collapse(true)
  }, sel)
}

function setCaretAfterNode(sel: Selection, node: Node): void {
  selectRangeWith((r) => {
    r.setStartAfter(node)
    r.collapse(true)
  }, sel)
}

function selectNodeSpan(first: Node, last: Node): void {
  selectRangeWith((r) => {
    r.setStartBefore(first)
    r.setEndAfter(last)
  })
}

function fillInlineOrBr(el: HTMLElement, nodes: readonly InlineNode[]): void {
  appendInlineNodes(el, nodes)
  if (!el.textContent) el.appendChild(document.createElement('br'))
}

function moveChildrenOrBr(from: Node, to: HTMLElement): void {
  while (from.firstChild) to.appendChild(from.firstChild)
  if (!to.textContent && to.children.length === 0) to.appendChild(document.createElement('br'))
}

function isVoidBlock(el: HTMLElement): boolean {
  const k = el.dataset.fcBlock
  return k === 'pageBreak' || k === 'hr'
}

function isSplittableTextBlock(el: HTMLElement): boolean {
  const tag = el.tagName
  return (
    (tag === 'P' ||
      el.dataset.fcBlock === 'heading' ||
      /^H[1-6]$/.test(tag) ||
      tag === 'BLOCKQUOTE' ||
      tag === 'DIV') &&
    !isVoidBlock(el)
  )
}

function getListItems(listEl: HTMLElement): HTMLElement[] {
  return [...listEl.children].filter(
    (c): c is HTMLElement => c instanceof HTMLElement && c.tagName === 'LI',
  )
}

function readTrimmedInline(el: Node): string {
  return serializeInlineChildNodes(el)
    .replace(/\n+$/g, '')
    .replace(/\u00a0/g, ' ')
    .trim()
}

function appendInlineNodes(parent: ParentNode, nodes: readonly InlineNode[]): void {
  for (const node of nodes) {
    switch (node.type) {
      case 'text': {
        parent.appendChild(document.createTextNode(node.value.replace(/[\u2009\u200B]/g, '')))
        break
      }
      case 'strong':
      case 'em':
      case 'del':
      case 'highlight': {
        const el = document.createElement(node.type === 'highlight' ? 'mark' : node.type)
        appendInlineNodes(el, node.children)
        parent.appendChild(el)
        break
      }
      case 'link': {
        const el = document.createElement('span')
        el.dataset.fcInline = 'link'
        el.dataset.href = node.href
        el.textContent = node.label.replace(/[\u2009\u200B]/g, '')
        parent.appendChild(el)
        break
      }
    }
  }
}

function createEmptyParagraph(): HTMLParagraphElement {
  return createBlockEl('p', 'paragraph', [])
}

function createPageBreakElement(label: string): HTMLDivElement {
  const div = createBlockEl('div', 'pageBreak')
  div.contentEditable = 'false'
  const span = document.createElement('span')
  span.textContent = label
  div.appendChild(span)
  return div
}

function createHeadingEl(level: number): HTMLElement {
  const h = createBlockEl(level === 1 ? 'h1' : level === 2 ? 'h2' : 'h3', 'heading')
  h.dataset.level = String(level)
  return h
}

function createListItem(ordered: boolean, checked?: boolean): HTMLLIElement {
  const li = document.createElement('li')
  if (ordered) li.dataset.fcOrderedItem = ''
  if (checked !== undefined) li.dataset.checked = checked ? 'true' : 'false'
  return li
}

export function buildRichSyncKey(
  cardId: string,
  pageId: string,
  pageNumber: number,
  totalPages: number,
  template: TemplateId,
  pageBreakLabel: string,
  syncVersion: number,
  markdown: string,
): string {
  return `${cardId}:${pageId}:${pageNumber}:${totalPages}:${template}:${pageBreakLabel}:${syncVersion}:${markdown}`
}

function createBlockElement(block: MarkdownBlock, options: RichRenderOptions): HTMLElement | null {
  switch (block.type) {
    case 'paragraph':
      return createBlockEl('p', 'paragraph', block.inline)
    case 'heading': {
      const h = createHeadingEl(block.level)
      fillInlineOrBr(h, block.inline)
      return h
    }
    case 'blockquote':
      return createBlockEl('blockquote', 'blockquote', block.inline)
    case 'hr': {
      const hr = createBlockEl('div', 'hr')
      hr.contentEditable = 'false'
      return hr
    }
    case 'pageBreak':
      return createPageBreakElement(options.pageBreakLabel)
    case 'qa': {
      const p = createBlockEl('p', 'qa', block.inline)
      p.dataset.qaRole = block.role
      return p
    }
    case 'listItem': {
      return null
    }
  }
}

export function buildRichBodyDom(
  container: HTMLElement,
  blocks: readonly MarkdownBlock[],
  options: RichRenderOptions,
): void {
  container.replaceChildren()
  container.dataset.fcRichTemplate = options.template

  if (blocks.length === 0) {
    container.appendChild(createEmptyParagraph())
    return
  }

  let activeList: HTMLUListElement | HTMLOListElement | null = null
  let activeListOrdered: boolean | null = null

  for (const block of blocks) {
    if (block.type === 'listItem') {
      if (!activeList || activeListOrdered !== block.ordered) {
        activeList = createBlockEl(block.ordered ? 'ol' : 'ul', 'list')
        activeListOrdered = block.ordered
        container.appendChild(activeList)
      }
      const li = createListItem(block.ordered, block.checked)
      fillInlineOrBr(li, block.inline)
      activeList.appendChild(li)
      continue
    }

    activeList = null
    activeListOrdered = null
    const el = createBlockElement(block, options)
    if (el) container.appendChild(el)
  }

  if (container.childNodes.length === 0) {
    container.appendChild(createEmptyParagraph())
  }
}

export function syncRichBodyBlocks(
  el: HTMLElement,
  blocks: readonly MarkdownBlock[],
  options: RichRenderOptions,
  richKey: string,
): void {
  buildRichBodyDom(el, blocks, options)
  el.dataset.fcEmpty = blocks.length === 0 ? 'true' : 'false'
  el.dataset.fcRichKey = richKey
  const synced = serializeRichBodyToMarkdown(el)
  el.dataset.fcSyncedMd = synced
  el.dataset.fcCanonMd = synced
}

const INLINE_WRAP_DELIM: Readonly<Record<string, string>> = {
  STRONG: '**',
  B: '**',
  EM: '*',
  I: '*',
  MARK: '==',
  DEL: '~~',
  S: '~~',
  STRIKE: '~~',
}

function serializeInlineNode(child: Node): string {
  if (child.nodeType === Node.TEXT_NODE) {
    return (child.textContent ?? '').replace(/[\u2009\u200B]/g, '')
  }
  if (child.nodeType !== Node.ELEMENT_NODE) return ''
  const el = child as HTMLElement
  const tag = el.tagName
  if (tag === 'BR') return '\n'
  if (el.dataset.fcInline === 'link') {
    const label = (el.textContent ?? '').replace(/[\u2009\u200B]/g, '').trim()
    const href = (el.dataset.href ?? '').trim()
    return href ? `[${label || href}](${href})` : label
  }
  const inner = serializeInlineChildNodes(el)
  if (!inner) return ''
  const hasInk = inner.replace(/[\s\u00a0]/g, '').length > 0
  const delim = INLINE_WRAP_DELIM[tag]
  if (delim) return hasInk ? `${delim}${inner}${delim}` : inner
  if (tag === 'SPAN' && hasInk) {
    const fw = el.style.fontWeight
    const isBoldSpan = fw === 'bold' || Number(fw) >= 600
    const isItalicSpan = el.style.fontStyle === 'italic'
    const wrap = isBoldSpan && isItalicSpan ? '***' : isBoldSpan ? '**' : isItalicSpan ? '*' : ''
    if (wrap) return `${wrap}${inner}${wrap}`
  }
  return inner
}

function serializeInlineChildNodes(parent: Node): string {
  let out = ''
  for (const child of [...parent.childNodes]) out += serializeInlineNode(child)
  return out
}

export function serializeRichBodyToMarkdown(container: HTMLElement): string {
  const parts: string[] = []
  let inlineBuf = ''

  const flushInlineBuf = () => {
    const trimmed = inlineBuf
      .replace(/\n+$/g, '')
      .replace(/\u00a0/g, ' ')
      .trim()
    if (trimmed) parts.push(trimmed)
    inlineBuf = ''
  }

  for (const child of [...container.childNodes]) {
    if (child.nodeType === Node.TEXT_NODE) {
      inlineBuf += (child.textContent ?? '').replace(/[\u2009\u200B]/g, '')
      continue
    }
    if (child.nodeType !== Node.ELEMENT_NODE) continue
    const el = child as HTMLElement
    const tag = el.tagName
    const blockType = el.dataset.fcBlock

    if (isInlineElementTag(tag)) {
      inlineBuf += serializeInlineNode(el)
      continue
    }

    flushInlineBuf()

    if (blockType === 'pageBreak') {
      parts.push('---page---')
      continue
    }
    if (blockType === 'hr' || tag === 'HR') {
      parts.push('***')
      continue
    }
    if (blockType === 'qa') {
      const role = el.dataset.qaRole === 'q' ? 'Q' : 'A'
      const text = readTrimmedInline(el)
      if (text) parts.push(`${role}: ${text}`)
      continue
    }
    if (tag === 'UL' || tag === 'OL') {
      const ordered = tag === 'OL'
      const items: string[] = []
      let idx = 1
      for (const liEl of getListItems(el)) {
        const text = readTrimmedInline(liEl)
        if (!text) continue
        const ck = liEl.dataset.checked
        items.push(
          ck === 'true'
            ? `- [x] ${text}`
            : ck === 'false'
              ? `- [ ] ${text}`
              : ordered
                ? `${idx++}. ${text}`
                : `- ${text}`,
        )
      }
      if (items.length > 0) parts.push(items.join('\n'))
      continue
    }
    if (blockType === 'heading' || /^H[1-6]$/.test(tag)) {
      const level = Math.max(1, Math.min(6, Number(el.dataset.level || tag.slice(1)) || 2))
      const text = readTrimmedInline(el)
      if (text) parts.push(`${'#'.repeat(level)} ${text}`)
      continue
    }
    if (blockType === 'blockquote' || tag === 'BLOCKQUOTE') {
      const text = readTrimmedInline(el)
      if (text) {
        parts.push(
          text
            .split('\n')
            .map((ln) => `> ${ln}`)
            .join('\n'),
        )
      }
      continue
    }
    const text = readTrimmedInline(el)
    if (text) parts.push(text)
  }

  flushInlineBuf()
  return parts.join('\n\n')
}

export function getSelectionInside(container: HTMLElement): Selection | null {
  const sel = window.getSelection()
  if (!sel || sel.rangeCount === 0) return null
  const range = sel.getRangeAt(0)
  if (!container.contains(range.commonAncestorContainer)) return null
  return sel
}

function findAncestorTag(
  node: Node | null,
  container: HTMLElement,
  tags: readonly string[],
): HTMLElement | null {
  let cur: Node | null = node
  while (cur && cur !== container) {
    if (cur.nodeType === Node.ELEMENT_NODE) {
      const el = cur as HTMLElement
      if (tags.includes(el.tagName)) return el
    }
    cur = cur.parentNode
  }
  return null
}

const isInlineElementTag = (tag: string): boolean =>
  Boolean(INLINE_WRAP_DELIM[tag]) || tag === 'SPAN' || tag === 'A' || tag === 'BR'

function isBareInlineChild(node: Node | null): boolean {
  if (!node) return false
  if (node.nodeType === Node.TEXT_NODE) return true
  if (node.nodeType !== Node.ELEMENT_NODE) return false
  const el = node as HTMLElement
  return !el.dataset.fcBlock && isInlineElementTag(el.tagName)
}

function findDirectChild(node: Node | null, container: HTMLElement): Node | null {
  let cur: Node | null = node
  while (cur && cur !== container && cur.parentNode !== container) {
    cur = cur.parentNode
  }
  return cur && cur !== container ? cur : null
}

function findDirectChildBlock(node: Node | null, container: HTMLElement): HTMLElement | null {
  const cur = findDirectChild(node, container)
  return cur && cur.nodeType === Node.ELEMENT_NODE && !isBareInlineChild(cur)
    ? (cur as HTMLElement)
    : null
}

function ensureRangeInsideBlock(container: HTMLElement, sel: Selection, range: Range): Range {
  if (range.startContainer !== container && findDirectChildBlock(range.startContainer, container)) {
    return range
  }
  const nodes: readonly Node[] = [...container.childNodes]
  const offset = Math.max(0, Math.min(range.startOffset, nodes.length))
  let direct: Node | null = range.startContainer
  const fromContainer = direct === container
  if (fromContainer) {
    direct = [nodes[offset], nodes[offset - 1]].find((n) => isBareInlineChild(n ?? null)) ?? null
  } else {
    direct = findDirectChild(direct, container)
  }
  if (direct && isBareInlineChild(direct)) {
    let from = nodes.indexOf(direct)
    let to = from
    while (from > 0 && isBareInlineChild(nodes[from - 1] ?? null)) from -= 1
    while (to + 1 < nodes.length && isBareInlineChild(nodes[to + 1] ?? null)) to += 1
    const [sc, so, ec, eo] = [
      range.startContainer,
      range.startOffset,
      range.endContainer,
      range.endOffset,
    ]
    const p = createBlockEl('p', 'paragraph')
    container.insertBefore(p, nodes[from]!)
    for (let i = from; i <= to; i += 1) p.appendChild(nodes[i]!)
    return selectRangeWith((next) => {
      if (!fromContainer) {
        next.setStart(sc, so)
        next.setEnd(ec, eo)
      } else {
        next.selectNodeContents(p)
        next.collapse(false)
      }
    }, sel)!
  }
  const firstEl = container.firstElementChild
  if (
    nodes.length === 1 &&
    firstEl instanceof HTMLElement &&
    firstEl.children.length === 1 &&
    firstEl.firstChild?.nodeName === 'BR'
  ) {
    selectElementContents(firstEl, true)
  } else {
    const p = createEmptyParagraph()
    container.insertBefore(p, nodes[offset] ?? null)
    selectElementContents(p, true)
  }
  return sel.getRangeAt(0)
}

function selectElementContents(el: HTMLElement, collapseToStart?: boolean): void {
  selectRangeWith((range) => {
    range.selectNodeContents(el)
    if (collapseToStart !== undefined) range.collapse(collapseToStart)
  })
}

export function setCaretAtRichEdge(container: HTMLElement, atStart: boolean): void {
  const edge = atStart ? container.firstElementChild : container.lastElementChild
  let target: HTMLElement = container
  if (edge instanceof HTMLElement && edge.contentEditable !== 'false') {
    const tag = edge.tagName
    if (tag === 'UL' || tag === 'OL') {
      const li = atStart ? edge.firstElementChild : edge.lastElementChild
      target = li instanceof HTMLElement ? li : edge
    } else {
      target = edge
    }
  }
  const isEmptyBr = target.children.length === 1 && target.firstChild?.nodeName === 'BR'
  selectElementContents(target, atStart || isEmptyBr)
}

function unwrapElement(el: HTMLElement, reselect = true): void {
  const parent = el.parentNode
  if (!parent) return
  const first = el.firstChild
  const last = el.lastChild
  while (el.firstChild) {
    parent.insertBefore(el.firstChild, el)
  }
  parent.removeChild(el)
  if (reselect && first && last) selectNodeSpan(first, last)
}

function ensureEditableBlock(container: HTMLElement): HTMLElement {
  const range = getSelectionInside(container)?.getRangeAt(0) ?? null
  if (range) {
    const direct = findDirectChildBlock(range.startContainer, container)
    if (direct && !isVoidBlock(direct)) return direct
  }
  const existing = [...container.children].find(
    (c): c is HTMLElement => c instanceof HTMLElement && !isVoidBlock(c),
  )
  if (existing) {
    selectElementContents(existing, false)
    return existing
  }
  const p = createEmptyParagraph()
  container.appendChild(p)
  selectElementContents(p, true)
  return p
}

export function queryRichFormatState(container: HTMLElement): RichFormatState {
  const range = getSelectionInside(container)?.getRangeAt(0) ?? null
  if (!range) return DEFAULT_RICH_FORMAT_STATE
  const anchor = range.startContainer
  const bold = Boolean(findAncestorTag(anchor, container, ['STRONG', 'B']))
  const italic = Boolean(findAncestorTag(anchor, container, ['EM', 'I']))
  const highlight = Boolean(findAncestorTag(anchor, container, ['MARK']))
  const blockEl = findDirectChildBlock(anchor, container)
  let block: RichBlockKind = 'paragraph'
  if (blockEl) {
    const tag = blockEl.tagName
    const bType = blockEl.dataset.fcBlock
    if (bType === 'heading' || /^H[1-6]$/.test(tag)) block = 'heading'
    else if (bType === 'blockquote' || tag === 'BLOCKQUOTE') block = 'blockquote'
    else if (tag === 'UL' || tag === 'OL' || bType === 'list') block = 'list'
  }
  return { bold, italic, highlight, block }
}

function rangeBound(root: HTMLElement, setBound: (r: Range) => void): Range {
  const r = document.createRange()
  r.selectNodeContents(root)
  setBound(r)
  return r
}

const headBound = (range: Range) => (r: Range) => r.setEnd(range.startContainer, range.startOffset)
const tailBound = (range: Range) => (r: Range) => r.setStart(range.endContainer, range.endOffset)

function isCaretAtElementStart(range: Range, el: HTMLElement): boolean {
  return (
    rangeBound(el, headBound(range))
      .toString()
      .replace(/\u200B/g, '').length === 0
  )
}

function isCaretAtElementEnd(range: Range, el: HTMLElement): boolean {
  return (
    range.collapsed &&
    rangeBound(el, tailBound(range))
      .toString()
      .replace(/\u200B/g, '').length === 0
  )
}

export function cleanZeroWidthAnchors(container: HTMLElement): void {
  const sel = getSelectionInside(container)
  const savedNode = sel?.isCollapsed ? sel.getRangeAt(0).startContainer : null
  const savedOffset = sel?.isCollapsed ? sel.getRangeAt(0).startOffset : 0
  walkTextNodes(container, (textNode) => {
    const raw = textNode.data
    const stripped = raw.replace(/\u200B/g, '')
    if (raw.includes('\u200B') && stripped.length > 0) {
      let nextOffset = savedOffset
      if (textNode === savedNode) {
        const removedBefore = (raw.slice(0, savedOffset).match(/\u200B/g) ?? []).length
        nextOffset = Math.max(0, savedOffset - removedBefore)
      }
      textNode.data = stripped
      if (textNode === savedNode && sel) {
        setCollapsedCaret(sel, textNode, Math.min(nextOffset, textNode.data.length))
      }
    }
  })
}

function splitInlineAncestorForRange(
  existing: HTMLElement,
  range: Range,
  tagName: 'strong' | 'em' | 'mark',
): void {
  const afterFrag = rangeBound(existing, tailBound(range)).extractContents()
  const beforeFrag = rangeBound(existing, headBound(range)).extractContents()

  const middleFrag = document.createDocumentFragment()
  while (existing.firstChild) {
    middleFrag.appendChild(existing.firstChild)
  }

  const parent = existing.parentNode
  if (!parent) return

  const wrapSide = (frag: DocumentFragment) => {
    if ((frag.textContent ?? '').length === 0) return
    const sideEl = document.createElement(tagName)
    sideEl.appendChild(frag)
    parent.insertBefore(sideEl, existing)
  }

  wrapSide(beforeFrag)

  const firstMid = middleFrag.firstChild
  const lastMid = middleFrag.lastChild
  parent.insertBefore(middleFrag, existing)

  wrapSide(afterFrag)

  existing.remove()

  if (firstMid && lastMid) selectNodeSpan(firstMid, lastMid)
}

function toggleMultiBlockInlineStyle(
  container: HTMLElement,
  range: Range,
  tagName: 'strong' | 'em' | 'mark',
  matchTags: readonly string[],
): boolean {
  const textNodes: Text[] = []
  walkTextNodes(container, (textNode) => {
    if (textNode.data.length > 0 && range.intersectsNode(textNode)) {
      const block = findDirectChildBlock(textNode, container)
      if (block && !isVoidBlock(block)) {
        textNodes.push(textNode)
      }
    }
  })
  if (textNodes.length === 0) return false

  const slices: Text[] = []
  for (const textNode of textNodes) {
    let target = textNode
    const startOff = textNode === range.startContainer ? range.startOffset : 0
    const endOff = textNode === range.endContainer ? range.endOffset : textNode.data.length
    if (endOff <= startOff) continue
    if (endOff < target.data.length) target.splitText(endOff)
    if (startOff > 0) target = target.splitText(startOff)
    if (target.data.trim().length > 0 || slices.length > 0) slices.push(target)
  }
  if (slices.length === 0) return false

  const allAlreadyStyled = slices.every((t) => Boolean(findAncestorTag(t, container, matchTags)))
  const wrappedNodes: Node[] = []

  for (const slice of slices) {
    const anc = findAncestorTag(slice, container, matchTags)
    if (allAlreadyStyled) {
      if (anc) {
        if ((anc.textContent ?? '') === slice.data) {
          unwrapElement(anc)
        } else {
          const subRange = document.createRange()
          subRange.selectNodeContents(slice)
          splitInlineAncestorForRange(anc, subRange, tagName)
        }
      }
      wrappedNodes.push(slice)
    } else if (!anc) {
      const wrapper = document.createElement(tagName)
      slice.parentNode?.insertBefore(wrapper, slice)
      wrapper.appendChild(slice)
      wrappedNodes.push(wrapper)
    } else {
      wrappedNodes.push(slice)
    }
  }

  const first = wrappedNodes[0]
  const last = wrappedNodes[wrappedNodes.length - 1]
  if (first && last) selectNodeSpan(first, last)
  return true
}

function selectEndFallback(container: HTMLElement): Selection | null {
  selectElementContents(ensureEditableBlock(container), false)
  return getSelectionInside(container)
}

function toggleInlineStyle(
  container: HTMLElement,
  tagName: 'strong' | 'em' | 'mark',
  matchTags: readonly string[],
): boolean {
  let sel = getSelectionInside(container) ?? selectEndFallback(container)
  if (!sel) return false
  let range = sel.getRangeAt(0)

  if (!range.collapsed) {
    const startBlock = findDirectChildBlock(range.startContainer, container)
    const endBlock = findDirectChildBlock(range.endContainer, container)
    if (
      (startBlock && endBlock && startBlock !== endBlock) ||
      range.startContainer === container ||
      range.endContainer === container
    ) {
      if (toggleMultiBlockInlineStyle(container, range, tagName, matchTags)) return true
      if (range.startContainer === container && range.endContainer === container) {
        sel = selectEndFallback(container)
        if (!sel) return false
        range = sel.getRangeAt(0)
      }
    }
  }
  range = ensureRangeInsideBlock(container, sel, range)

  const insertZwsp = (put: (zwsp: Text) => void): true => {
    const zwsp = document.createTextNode('\u200B')
    put(zwsp)
    setCollapsedCaret(sel, zwsp, 1)
    return true
  }

  const existing = findAncestorTag(range.commonAncestorContainer, container, matchTags)
  if (existing) {
    const cleanExistingText = (existing.textContent ?? '').replace(/\u200B/g, '')
    if (cleanExistingText.length === 0) {
      return insertZwsp((zwsp) => existing.replaceWith(zwsp))
    }
    if (range.collapsed && isCaretAtElementEnd(range, existing)) {
      return insertZwsp((zwsp) => existing.after(zwsp))
    }
    if (range.collapsed || range.toString().trim() === cleanExistingText.trim()) {
      unwrapElement(existing)
      return true
    }
    splitInlineAncestorForRange(existing, range, tagName)
    return true
  }
  if (range.collapsed) {
    const el = document.createElement(tagName)
    return insertZwsp((zwsp) => {
      el.appendChild(zwsp)
      const block = findDirectChildBlock(range.startContainer, container)
      if (block && block.children.length === 1 && block.firstChild?.nodeName === 'BR') {
        block.replaceChildren(el)
      } else {
        range.insertNode(el)
      }
    })
  }
  const el = document.createElement(tagName)
  const frag = range.extractContents()
  for (const nested of [...frag.querySelectorAll<HTMLElement>(matchTags.join(','))]) {
    unwrapElement(nested, false)
  }
  el.appendChild(frag)
  range.insertNode(el)
  selectElementContents(el)
  return true
}

function captureBlockSelectionOffsets(
  blockEl: HTMLElement,
): { readonly start: number; readonly end: number } | null {
  const sel = window.getSelection()
  if (!sel || sel.rangeCount === 0) return null
  const range = sel.getRangeAt(0)
  if (!blockEl.contains(range.startContainer) || !blockEl.contains(range.endContainer)) {
    return null
  }
  return {
    start: rangeBound(blockEl, headBound(range)).toString().length,
    end: rangeBound(blockEl, (r) => r.setEnd(range.endContainer, range.endOffset)).toString()
      .length,
  }
}

function restoreBlockSelectionOffsets(
  blockEl: HTMLElement,
  offsets: { readonly start: number; readonly end: number } | null,
): void {
  if (!offsets) {
    selectElementContents(blockEl, false)
    return
  }
  const sel = window.getSelection()
  if (!sel) return
  let consumed = 0
  let startNode: Node | null = null
  let startOff = 0
  let endNode: Node | null = null
  let endOff = 0
  walkTextNodes(blockEl, (node) => {
    const nextConsumed = consumed + (node.textContent ?? '').length
    if (!startNode && offsets.start <= nextConsumed) {
      startNode = node
      startOff = Math.max(0, offsets.start - consumed)
    }
    if (!endNode && offsets.end <= nextConsumed) {
      endNode = node
      endOff = Math.max(0, offsets.end - consumed)
      return true
    }
    consumed = nextConsumed
  })
  if (!startNode || !endNode) {
    selectElementContents(blockEl, false)
    return
  }
  const sNode = startNode
  const eNode = endNode
  selectRangeWith((range) => {
    range.setStart(sNode, startOff)
    range.setEnd(eNode, endOff)
  }, sel)
}

function swapPreservingSelection(
  source: HTMLElement,
  targetTextHost: HTMLElement,
  replacement: HTMLElement = targetTextHost,
  replaceTarget: HTMLElement = source,
): void {
  const savedOffsets = captureBlockSelectionOffsets(source)
  moveChildrenOrBr(source, targetTextHost)
  replaceTarget.replaceWith(replacement)
  restoreBlockSelectionOffsets(targetTextHost, savedOffsets)
}

function replaceBlockTag(
  blockEl: HTMLElement,
  nextTag: 'p' | 'h2' | 'blockquote',
  blockKind: 'paragraph' | 'heading' | 'blockquote',
): HTMLElement {
  const next = createBlockEl(nextTag, blockKind)
  if (blockKind === 'heading') next.dataset.level = '2'
  swapPreservingSelection(blockEl, next)
  return next
}

function toggleListBlock(container: HTMLElement, blockEl: HTMLElement): boolean {
  const tag = blockEl.tagName
  if (tag !== 'UL' && tag !== 'OL') {
    const ul = createBlockEl('ul', 'list')
    const li = document.createElement('li')
    ul.appendChild(li)
    swapPreservingSelection(blockEl, li, ul)
    return true
  }
  const range = getSelectionInside(container)?.getRangeAt(0) ?? null
  const activeLi = range ? findAncestorTag(range.startContainer, container, ['LI']) : null
  const targetLi = activeLi ?? (blockEl.querySelector('li') as HTMLElement | null)
  if (!targetLi) return false
  const p = createBlockEl('p', 'paragraph')
  const siblings = getListItems(blockEl)
  if (siblings.length <= 1) {
    swapPreservingSelection(targetLi, p, p, blockEl)
    return true
  }
  const savedOffsets = captureBlockSelectionOffsets(targetLi)
  moveChildrenOrBr(targetLi, p)
  const idx = siblings.indexOf(targetLi)
  const afterLis = siblings.slice(idx + 1)
  targetLi.remove()
  blockEl.after(p)
  if (afterLis.length > 0) {
    const nextList = createBlockEl(tag === 'OL' ? 'ol' : 'ul', 'list')
    nextList.append(...afterLis)
    p.after(nextList)
  }
  if (blockEl.children.length === 0) blockEl.remove()
  restoreBlockSelectionOffsets(p, savedOffsets)
  return true
}

const INLINE_ACTION_SPEC: Readonly<
  Record<'bold' | 'italic' | 'highlight', readonly ['strong' | 'em' | 'mark', readonly string[]]>
> = {
  bold: ['strong', ['STRONG', 'B']],
  italic: ['em', ['EM', 'I']],
  highlight: ['mark', ['MARK']],
}

export function applyRichFormatCommand(
  container: HTMLElement,
  action: RichFormatAction,
  labels: RichFormatLabels,
): boolean {
  if (action === 'bold' || action === 'italic' || action === 'highlight') {
    const [tagName, matchTags] = INLINE_ACTION_SPEC[action]
    return toggleInlineStyle(container, tagName, matchTags)
  }

  const blockEl = ensureEditableBlock(container)

  if (action === 'pageBreak') {
    const brk = createPageBreakElement(labels.pageBreakLabel)
    const nextP = createEmptyParagraph()
    blockEl.after(brk)
    brk.after(nextP)
    selectElementContents(nextP, true)
    return true
  }

  const blockTag = blockEl.tagName

  if (action === 'list') {
    return toggleListBlock(container, blockEl)
  }

  const toggleHeadingOrQuote = (target: HTMLElement, forceEnable: boolean) => {
    const isH = action === 'heading'
    const tag = target.tagName
    const kind = target.dataset.fcBlock
    const active =
      !forceEnable &&
      (isH
        ? kind === 'heading' || /^H[1-6]$/.test(tag)
        : kind === 'blockquote' || tag === 'BLOCKQUOTE')
    replaceBlockTag(
      target,
      active ? 'p' : isH ? 'h2' : 'blockquote',
      active ? 'paragraph' : isH ? 'heading' : 'blockquote',
    )
  }

  if (blockTag === 'UL' || blockTag === 'OL') {
    toggleListBlock(container, blockEl)
    toggleHeadingOrQuote(ensureEditableBlock(container), true)
    return true
  }

  if (action === 'heading' || action === 'quote') {
    toggleHeadingOrQuote(blockEl, false)
    return true
  }

  return false
}

export function tryConvertMarkdownShortcut(container: HTMLElement): boolean {
  const sel = getSelectionInside(container)
  if (!sel?.isCollapsed) return false
  const blockEl = findDirectChildBlock(sel.getRangeAt(0).startContainer, container)
  if (!blockEl) return false
  const tag = blockEl.tagName
  if (tag !== 'P' && tag !== 'DIV') return false
  const kind = blockEl.dataset.fcBlock
  if (kind !== undefined && kind !== 'paragraph') return false
  let leadText = ''
  for (const ch of blockEl.childNodes) {
    if (ch.nodeType !== Node.TEXT_NODE) break
    leadText += ch.textContent ?? ''
  }
  const text = leadText.replace(/\u00a0/g, ' ')
  const commit = (wrapper: HTMLElement, target: HTMLElement, prefixLen: number): true => {
    const saved = captureBlockSelectionOffsets(blockEl)
    let rem = prefixLen
    while (rem > 0 && blockEl.firstChild?.nodeType === Node.TEXT_NODE) {
      const tn = blockEl.firstChild as Text
      if (tn.data.length <= rem) {
        rem -= tn.data.length
        tn.remove()
      } else {
        tn.deleteData(0, rem)
        rem = 0
      }
    }
    moveChildrenOrBr(blockEl, target)
    blockEl.replaceWith(wrapper)
    const hasText = Boolean(target.textContent)
    if (hasText && saved) {
      const off = Math.max(0, saved.start - prefixLen)
      restoreBlockSelectionOffsets(target, { start: off, end: off })
    } else {
      selectElementContents(target, !hasText)
    }
    return true
  }
  if (container.dataset.fcRichTemplate === 'qa') {
    const qaHit = /^([Qq问Aa答])[:：]\s/.exec(text)
    if (qaHit) {
      const p = createBlockEl('p', 'qa')
      p.dataset.qaRole = /^[Qq问]$/.test(qaHit[1]!) ? 'q' : 'a'
      return commit(p, p, qaHit[0].length)
    }
  }
  const m = /^(#{1,3}|>|[-*•]|1\.)\s/.exec(text)
  if (!m) return false
  const tok = m[1]!
  if (tok[0] === '#') {
    const h = createHeadingEl(tok.length)
    return commit(h, h, m[0].length)
  }
  if (tok === '>') {
    const bq = createBlockEl('blockquote', 'blockquote')
    return commit(bq, bq, m[0].length)
  }
  const ordered = tok === '1.'
  const list = createBlockEl(ordered ? 'ol' : 'ul', 'list')
  const li = createListItem(ordered)
  list.appendChild(li)
  return commit(list, li, m[0].length)
}

export function isImeEvent(
  e: { readonly isComposing: boolean; readonly keyCode: number },
  composing = false,
): boolean {
  return composing || e.isComposing || e.keyCode === 229
}

function splitElAfterEnter(
  cur: HTMLElement,
  range: Range,
  next: HTMLElement,
  withTail = true,
): true {
  if (withTail) {
    const tailFrag = rangeBound(cur, tailBound(range)).extractContents()
    if (!cur.textContent && cur.children.length === 0) cur.appendChild(document.createElement('br'))
    if (hasVisibleText(tailFrag)) next.replaceChildren(tailFrag)
  }
  cur.after(next)
  selectElementContents(next, true)
  return true
}

export function handleRichEditorKeyDown(
  container: HTMLElement,
  event: KeyboardEvent,
  labels: RichFormatLabels,
): boolean {
  if (isImeEvent(event)) return false
  const prevent = (ok = true) => {
    event.preventDefault()
    return ok
  }
  const shortcut = matchRichFormatShortcut(event)
  if (shortcut) return prevent(applyRichFormatCommand(container, shortcut, labels))

  const sel = getSelectionInside(container)
  if (!sel?.isCollapsed) return false
  let range = sel.getRangeAt(0)
  if (
    range.startContainer !== container &&
    !findDirectChildBlock(range.startContainer, container)
  ) {
    range = ensureRangeInsideBlock(container, sel, range)
  }
  if (range.startContainer === container) {
    const offset = Math.max(0, Math.min(range.startOffset, container.childNodes.length))
    const prev = offset > 0 ? container.childNodes[offset - 1] : null
    if (event.key === 'Backspace' && prev instanceof HTMLElement && isVoidBlock(prev)) {
      prev.remove()
      ensureEditableBlock(container)
      return prevent()
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      const nextP = createEmptyParagraph()
      container.insertBefore(nextP, container.childNodes[offset] ?? null)
      selectElementContents(nextP, true)
      return prevent()
    }
    return false
  }
  const blockEl = findDirectChildBlock(range.startContainer, container)
  if (!blockEl) return false
  const tag = blockEl.tagName
  const kind = blockEl.dataset.fcBlock
  const isHeading = kind === 'heading' || /^H[1-6]$/.test(tag)
  const isQuote = kind === 'blockquote' || tag === 'BLOCKQUOTE'
  const activeLi =
    tag === 'UL' || tag === 'OL' ? findAncestorTag(range.startContainer, container, ['LI']) : null

  if (event.key === 'Enter' && !event.shiftKey) {
    if (kind === 'qa') {
      return prevent(splitElAfterEnter(blockEl, range, createEmptyParagraph()))
    }
    if (isHeading && isCaretAtElementEnd(range, blockEl)) {
      return prevent(splitElAfterEnter(blockEl, range, createEmptyParagraph(), false))
    }
    if (isQuote && !hasVisibleText(blockEl)) {
      replaceBlockTag(blockEl, 'p', 'paragraph')
      return prevent()
    }
    if (activeLi && !hasVisibleText(activeLi)) {
      return prevent(toggleListBlock(container, blockEl))
    }
    if (activeLi?.dataset.checked !== undefined) {
      const nextLi = createListItem(false, false)
      nextLi.appendChild(document.createElement('br'))
      return prevent(splitElAfterEnter(activeLi, range, nextLi))
    }
  }

  if (event.key === 'Backspace') {
    if (activeLi && isCaretAtElementStart(range, activeLi)) {
      return prevent(toggleListBlock(container, blockEl))
    }
    if (isCaretAtElementStart(range, blockEl)) {
      if (isHeading || isQuote || kind === 'qa') {
        replaceBlockTag(blockEl, 'p', 'paragraph')
        return prevent()
      }
      const prev = blockEl.previousElementSibling as HTMLElement | null
      if (prev && isVoidBlock(prev)) {
        prev.remove()
        return prevent()
      }
    }
  }

  return false
}

export function hasVisibleText(node: Node): boolean {
  return (node.textContent ?? '').replace(/\u200B/g, '').trim().length > 0
}

function insertInlinePayload(
  sel: Selection,
  range: Range,
  content: Node,
  focusAnchor: Node,
  wrapContainer?: HTMLElement,
): true {
  const targetRange = wrapContainer ? ensureRangeInsideBlock(wrapContainer, sel, range) : range
  targetRange.insertNode(content)
  setCaretAfterNode(sel, focusAnchor)
  return true
}

export function insertPlainTextNode(
  sel: Selection,
  range: Range,
  text: string,
  wrapContainer?: HTMLElement,
): true {
  range.deleteContents()
  const textNode = document.createTextNode(text)
  return insertInlinePayload(sel, range, textNode, textNode, wrapContainer)
}

function insertBlocksIntoList(
  range: Range,
  listEl: HTMLElement,
  newNodes: readonly HTMLElement[],
): boolean {
  const items = getListItems(listEl)
  const activeLi = findAncestorTag(range.startContainer, listEl, ['LI'])
  const liIdx = activeLi
    ? items.indexOf(activeLi)
    : range.startContainer === listEl
      ? Math.min(range.startOffset, items.length)
      : items.length
  const tailFrag = activeLi ? rangeBound(activeLi, tailBound(range)).extractContents() : null
  const afterItems = items.slice(activeLi ? liIdx + 1 : liIdx)
  const hasHead = activeLi ? hasVisibleText(activeLi) : false
  const hasTail = tailFrag ? hasVisibleText(tailFrag) : false

  if (liIdx === 0 && !hasHead) {
    listEl.before(...newNodes)
    if (activeLi && hasTail && tailFrag) activeLi.replaceChildren(tailFrag)
    else {
      activeLi?.remove()
      if (afterItems.length === 0) listEl.remove()
    }
    selectElementContents(newNodes[newNodes.length - 1]!, false)
    return true
  }

  for (const item of afterItems) item.remove()
  if (activeLi && !hasHead) activeLi.remove()
  listEl.after(...newNodes)
  const lastInserted = newNodes[newNodes.length - 1]!
  if (hasTail || afterItems.length > 0) {
    const afterList = listEl.cloneNode(false) as HTMLElement
    if (activeLi && hasTail && tailFrag) {
      const tailLi = activeLi.cloneNode(false) as HTMLElement
      tailLi.appendChild(tailFrag)
      afterList.appendChild(tailLi)
    }
    afterList.append(...afterItems)
    lastInserted.after(afterList)
  }
  selectElementContents(lastInserted, false)
  return true
}

export function insertPlainTextAsRichBlocks(
  container: HTMLElement,
  plainText: string,
  options: RichRenderOptions,
): boolean {
  const normalized = plainText.replace(/\r\n?/g, '\n')
  if (!normalized) return false

  const sel = getSelectionInside(container)
  if (!sel) return false
  const range = sel.getRangeAt(0)

  const hasBlockMarkup =
    normalized.includes('\n') ||
    /^(?:#{1,3}\s|>\s|[-*]\s|\d+\.\s|---page---|---$)/.test(normalized.trim())
  const hasInlineMarkup =
    /\*\*[^*]+\*\*|==[^=]+==|\*[^*\n]+\*|~~[^~\n]+~~|\[[^\]\n]+\]\([^)\n]+\)|(?:^|[^A-Za-z0-9_])(?:__[^_\n]+__|_[^_\n]+_)(?=$|[^A-Za-z0-9_])/.test(
      normalized,
    )

  if (!hasBlockMarkup && !hasInlineMarkup) {
    return insertPlainTextNode(sel, range, normalized, container)
  }

  const parsedBlocks = hasBlockMarkup ? parseVisibleBlocks(normalized) : null
  if (parsedBlocks && parsedBlocks.length === 0) return false

  range.deleteContents()

  if (!parsedBlocks) {
    const frag = document.createDocumentFragment()
    appendInlineNodes(frag, parseInline(normalized))
    const lastInserted = frag.lastChild
    return lastInserted ? insertInlinePayload(sel, range, frag, lastInserted, container) : true
  }

  const currentBlock = findDirectChildBlock(range.startContainer, container)
  const tempHost = document.createElement('div')
  buildRichBodyDom(tempHost, parsedBlocks, options)
  const newNodes = [...tempHost.children] as HTMLElement[]
  if (newNodes.length === 0) return false

  if (currentBlock && !(currentBlock.textContent ?? '').trim()) {
    currentBlock.after(...newNodes)
    currentBlock.remove()
  } else if (currentBlock) {
    const tag = currentBlock.tagName
    if (tag === 'UL' || tag === 'OL') {
      return insertBlocksIntoList(range, currentBlock, newNodes)
    }
    const isSplittable = isSplittableTextBlock(currentBlock)
    if (isSplittable && isCaretAtElementStart(range, currentBlock)) {
      currentBlock.before(...newNodes)
    } else if (
      isSplittable &&
      currentBlock.contains(range.endContainer) &&
      !isCaretAtElementEnd(range, currentBlock)
    ) {
      const tailFrag = rangeBound(currentBlock, tailBound(range)).extractContents()
      currentBlock.after(...newNodes)
      const anchor = newNodes[newNodes.length - 1]!
      if (hasVisibleText(tailFrag)) {
        const tailBlock = currentBlock.cloneNode(false) as HTMLElement
        tailBlock.appendChild(tailFrag)
        anchor.after(tailBlock)
      }
      if (!hasVisibleText(currentBlock)) currentBlock.remove()
    } else {
      currentBlock.after(...newNodes)
    }
  } else {
    const refChild =
      range.startContainer === container ? (container.childNodes[range.startOffset] ?? null) : null
    for (const node of newNodes) container.insertBefore(node, refChild)
  }
  selectElementContents(newNodes[newNodes.length - 1]!, false)
  return true
}

function appendClonedSlice(
  dest: HTMLElement,
  list: readonly Node[],
  from: number,
  to: number,
): void {
  for (let i = from; i < to; i += 1) dest.appendChild(list[i]!.cloneNode(true))
}

function appendPartialIfVisible(
  dest: HTMLElement,
  el: HTMLElement,
  setBound: (r: Range) => void,
  resetChecked = false,
): void {
  const part = el.cloneNode(false) as HTMLElement
  part.appendChild(rangeBound(el, setBound).cloneContents())
  if (!hasVisibleText(part)) return
  if (resetChecked && part.dataset.checked !== undefined) part.dataset.checked = 'false'
  dest.appendChild(part)
}

export function splitRichBodyAtCaret(container: HTMLElement): {
  readonly beforeMarkdown: string
  readonly afterMarkdown: string
} {
  const fallbackSplit = () => ({
    beforeMarkdown: serializeRichBodyToMarkdown(container),
    afterMarkdown: '',
  })
  const range = getSelectionInside(container)?.getRangeAt(0) ?? null
  if (!range) return fallbackSplit()
  const beforeWrap = document.createElement('div')
  const afterWrap = document.createElement('div')
  const nodes: readonly Node[] = [...container.childNodes]
  if (range.startContainer === container) {
    const splitIdx = Math.max(0, Math.min(range.startOffset, nodes.length))
    appendClonedSlice(beforeWrap, nodes, 0, splitIdx)
    appendClonedSlice(afterWrap, nodes, splitIdx, nodes.length)
  } else {
    const setHead = headBound(range)
    const setTail = tailBound(range)
    const tailBoundFor = (scope: Node) =>
      scope === range.endContainer ||
      (scope instanceof Element && scope.contains(range.endContainer))
        ? setTail
        : (r: Range) => r.setStart(range.startContainer, range.startOffset)
    const blockEl = findDirectChildBlock(range.startContainer, container)
    const blockIndex = blockEl ? nodes.indexOf(blockEl) : -1
    if (!blockEl || blockIndex < 0) {
      const bareDirect = findDirectChild(range.startContainer, container)
      if (!bareDirect) return fallbackSplit()
      const idx = nodes.indexOf(bareDirect)
      appendClonedSlice(beforeWrap, nodes, 0, idx)
      const hRange = document.createRange()
      hRange.setStartBefore(bareDirect)
      hRange.setEnd(range.startContainer, range.startOffset)
      beforeWrap.appendChild(hRange.cloneContents())
      const tRange = document.createRange()
      tailBoundFor(bareDirect)(tRange)
      tRange.setEndAfter(bareDirect)
      afterWrap.appendChild(tRange.cloneContents())
      appendClonedSlice(afterWrap, nodes, idx + 1, nodes.length)
    } else {
      appendClonedSlice(beforeWrap, nodes, 0, blockIndex)
      const hasBeforeContent = beforeWrap.children.length > 0 || hasVisibleText(beforeWrap)
      const tag = blockEl.tagName
      if (tag === 'UL' || tag === 'OL') {
        const listItems = getListItems(blockEl)
        const activeLi = findAncestorTag(range.startContainer, blockEl, ['LI'])
        const liIdx = activeLi ? listItems.indexOf(activeLi) : -1
        if (liIdx >= 0 && activeLi) {
          const atStart = isCaretAtElementStart(range, activeLi)
          const atEnd = isCaretAtElementEnd(range, activeLi)
          const cloneList = (from: number, to: number) => {
            const list = blockEl.cloneNode(false) as HTMLElement
            appendClonedSlice(list, listItems, from, to)
            return list
          }
          if (!atStart && !atEnd) {
            const beforeList = cloneList(0, liIdx)
            appendPartialIfVisible(beforeList, activeLi, setHead)
            if (beforeList.children.length > 0) beforeWrap.appendChild(beforeList)

            const afterList = blockEl.cloneNode(false) as HTMLElement
            appendPartialIfVisible(afterList, activeLi, tailBoundFor(activeLi), true)
            appendClonedSlice(afterList, listItems, liIdx + 1, listItems.length)
            if (afterList.children.length > 0) afterWrap.appendChild(afterList)
          } else {
            const splitAt = atStart && (liIdx > 0 || hasBeforeContent) ? liIdx : liIdx + 1
            if (splitAt > 0) beforeWrap.appendChild(cloneList(0, splitAt))
            if (listItems.length > splitAt) {
              afterWrap.appendChild(cloneList(splitAt, listItems.length))
            }
          }
        } else {
          beforeWrap.appendChild(blockEl.cloneNode(true))
        }
      } else if (isSplittableTextBlock(blockEl)) {
        const atStart = isCaretAtElementStart(range, blockEl)
        const atEnd = isCaretAtElementEnd(range, blockEl)
        if (atStart && hasBeforeContent) {
          afterWrap.appendChild(blockEl.cloneNode(true))
        } else if (atEnd) {
          beforeWrap.appendChild(blockEl.cloneNode(true))
        } else {
          appendPartialIfVisible(beforeWrap, blockEl, setHead)
          appendPartialIfVisible(afterWrap, blockEl, tailBoundFor(blockEl))
        }
      } else {
        beforeWrap.appendChild(blockEl.cloneNode(true))
      }
      appendClonedSlice(afterWrap, nodes, blockIndex + 1, nodes.length)
    }
  }

  return {
    beforeMarkdown: serializeRichBodyToMarkdown(beforeWrap),
    afterMarkdown: serializeRichBodyToMarkdown(afterWrap),
  }
}
