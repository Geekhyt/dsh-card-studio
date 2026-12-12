import {
  BORDERLESS_PADDING_PX,
  type DensityLevel,
  PADDING_PX,
  RADIUS_PX,
  resolveCardCanvas,
} from './constants.ts'
import { computeMaxAutoImageHeight, resolveImageGridLayout } from './image-layout.ts'
import {
  type InlineNode,
  type MarkdownBlock,
  type MarkdownBlockSpan,
  parseMarkdownBlockSpans,
  parseVisibleBlocks,
  stripDangerousHtml,
} from './markdown.ts'
import type {
  BrandProfile,
  CardDocument,
  CardImageItem,
  CardPageContent,
  TemplateId,
} from './schema.ts'

export interface CardPage {
  readonly id: string
  readonly pageNumber: number
  readonly totalPages: number
  readonly title: string
  readonly markdown: string
  readonly images: readonly CardImageItem[]
  readonly blocks: readonly MarkdownBlock[]
  readonly showTitle: boolean
  readonly showImages: boolean
  readonly startBlockIndex: number
  readonly overflowDetected: boolean
  readonly singleBlockClipped: boolean
}

export interface PaginationResult {
  readonly pages: readonly CardPage[]
  readonly overflowDetected: boolean
  readonly totalBlocks: number
}

function flattenInlineText(nodes: readonly InlineNode[]): string {
  let out = ''
  for (const n of nodes) {
    if (n.type === 'text') out += n.value
    else if (n.type === 'link') out += n.label
    else out += flattenInlineText(n.children)
  }
  return out
}

function measureVisualUnits(text: string): number {
  let units = 0
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i)
    units += code <= 0x7f ? 0.56 : 1
  }
  return units
}

function resolveBodyFontSize(card: CardDocument): number {
  return card.template === 'quote' ? card.typography.fontSize + 4 : card.typography.fontSize
}

export const HEADING_SIZE_OFFSETS: readonly [number, number, number] = [5, 3, 1]
export const VERTICAL_AUTO_MAX_HEIGHT = 520
export const LIST_ROW_PAD_EM = 0.48

export function resolveNoteRuleStep(bodyFontSize: number, lineHeight: number): number {
  return Math.max(20, Math.round(bodyFontSize * lineHeight))
}

export function resolveBodyGapEm(template: TemplateId, paragraphSpacing: number): number {
  return template === 'list' ? Math.max(0.24, paragraphSpacing * 0.42) : paragraphSpacing
}

export interface CardChromeVisibility {
  readonly hasQr: boolean
  readonly hasTimestamp: boolean
  readonly showPageNum: boolean
  readonly hasFootnoteLine: boolean
  readonly showPostHeader: boolean
  readonly showNoteHeader: boolean
  readonly showFooterAuthor: boolean
  readonly showFooterPageNum: boolean
  readonly inlinePostFooter: boolean
  readonly hasFooter: boolean
}

const PAGINATOR_BRAND_FALLBACK: Pick<BrandProfile, 'author' | 'handle' | 'footnoteText'> = {
  author: 'x',
  handle: '',
  footnoteText: '',
}

export function resolveCardChromeVisibility(
  card: CardDocument,
  activePage: { readonly showImages: boolean; readonly totalPages: number },
  brand: Pick<BrandProfile, 'author' | 'handle' | 'footnoteText'>,
  hasRenderedAvatar: boolean,
): CardChromeVisibility {
  const { elements: el, template, typography } = card
  const ov = el.footnote
  const hasQr = Boolean(el.qrcode?.trim())
  const hasTimestamp =
    el.timestamp !== 'off' && (el.timestampText === undefined || Boolean(el.timestampText.trim()))
  const showPageNum = el.pageNumber !== 'off' && activePage.totalPages > 1
  const hasAuthor =
    el.signature &&
    Boolean(
      (ov?.author ?? brand.author).trim() ||
        (ov?.handle ?? brand.handle).trim() ||
        hasRenderedAvatar,
    )
  const hasFootnoteLine =
    el.signature && Boolean((ov?.footnoteText ?? brand.footnoteText ?? '').trim())
  const showPostHeader = template === 'post' && el.showFooter && hasAuthor
  const showNoteHeader = template === 'note' && typography.direction !== 'vertical'
  const showFooterAuthor = hasAuthor && !showPostHeader
  const showFooterPageNum = showPageNum && !showPostHeader && !showNoteHeader
  const hasFooter =
    el.showFooter &&
    (showFooterAuthor || hasFootnoteLine || hasTimestamp || showFooterPageNum || hasQr)
  return {
    hasQr,
    hasTimestamp,
    showPageNum,
    hasFootnoteLine,
    showPostHeader,
    showNoteHeader,
    showFooterAuthor,
    showFooterPageNum,
    inlinePostFooter: showPostHeader && !hasQr,
    hasFooter,
  }
}

export const TITLE_LH: Partial<Record<CardDocument['template'], number>> = {
  cover: 1.24,
  article: 1.3,
  quote: 1.4,
}

export function resolveCardMetrics(card: CardDocument) {
  const canvas = resolveCardCanvas(card.size)
  const compactLandscape = canvas.isWide && (canvas.logicalHeight ?? 999) < 300
  const borderless = card.surface === 'none'
  const pad = compactLandscape
    ? borderless
      ? { outer: 0, inner: 16 }
      : { outer: 8, inner: 10 }
    : (borderless ? BORDERLESS_PADDING_PX : PADDING_PX)[card.overrides?.padding ?? 'medium']
  const paperRadius = borderless
    ? 0
    : compactLandscape
      ? 12
      : RADIUS_PX[card.overrides?.radius ?? 'medium']
  const innerWidth = canvas.logicalWidth - (pad.outer + pad.inner) * 2
  const bodyFs = resolveBodyFontSize(card)
  const tpl = card.template
  const titleBase =
    tpl === 'cover'
      ? compactLandscape
        ? 26
        : 36
      : tpl === 'article'
        ? compactLandscape
          ? 20
          : 24
        : tpl === 'post'
          ? 18
          : compactLandscape
            ? 19
            : tpl === 'note'
              ? 20
              : 21
  const titleFs =
    tpl === 'quote'
      ? Math.max(12, Math.round(card.typography.fontSize * 0.82))
      : Math.max(titleBase, Math.round(bodyFs * (tpl === 'post' ? 1.12 : 1.18)))
  return { canvas, compactLandscape, pad, paperRadius, innerWidth, bodyFs, titleFs }
}

function countWrappedLines(
  inline: readonly InlineNode[],
  perLine: number,
  splitNewlines: boolean,
): number {
  const text = flattenInlineText(inline)
  const parts = splitNewlines ? text.split('\n') : [text]
  let total = 0
  for (const ln of parts) {
    total += Number.isFinite(perLine) ? Math.max(1, Math.ceil(measureVisualUnits(ln) / perLine)) : 1
  }
  return total
}

function pageBudget(card: CardDocument, page: CardPageContent, pageNumber = 1, totalPages = 1) {
  return computeCardBudget(card, true, true, {
    title: page.title,
    imageCount: page.images.length,
    pageNumber,
    totalPages,
  })
}

function emptyPageBudget(card: CardDocument, totalPages = Math.max(2, card.content.pages.length)) {
  return computeCardAvailableHeight(card, false, false, {
    title: '',
    imageCount: 0,
    pageNumber: 2,
    totalPages,
  })
}

function resolveBodyGapPx(card: CardDocument): number {
  const bodyFs = resolveBodyFontSize(card)
  if (card.template === 'note' && card.typography.direction !== 'vertical') {
    return resolveNoteRuleStep(bodyFs, card.typography.lineHeight)
  }
  return Math.round(bodyFs * resolveBodyGapEm(card.template, card.typography.paragraphSpacing))
}

function resolveListDividerPx(card: CardDocument, block: MarkdownBlock): number {
  if (card.template !== 'list') return 0
  if (block.type !== 'paragraph' && (block.type !== 'listItem' || block.checked !== undefined)) {
    return 0
  }
  return Math.round(card.typography.fontSize * LIST_ROW_PAD_EM) + 1
}

function estimateBlockHeight(
  block: MarkdownBlock,
  card: CardDocument,
  contentWidthPx: number,
): number {
  const isList = card.template === 'list'
  const fs = resolveBodyFontSize(card)
  const lh = fs * card.typography.lineHeight
  const charW = fs * (1 + card.typography.letterSpacing) * 0.94
  const charsPerLine = Math.max(8, Math.floor(contentWidthPx / Math.max(8, charW)))

  switch (block.type) {
    case 'pageBreak':
      return 0
    case 'hr':
      return 18
    case 'heading': {
      const hfs = fs + (HEADING_SIZE_OFFSETS[block.level - 1] ?? 0)
      const hPerLine = Math.max(6, Math.floor(contentWidthPx / (hfs * 0.98)))
      return countWrappedLines(block.inline, hPerLine, false) * hfs * 1.35
    }
    case 'paragraph':
    case 'blockquote':
    case 'qa': {
      const effectivePerLine =
        block.type === 'blockquote' || block.type === 'qa' || (isList && block.type === 'paragraph')
          ? Math.max(6, charsPerLine - 3)
          : charsPerLine
      return (
        countWrappedLines(block.inline, effectivePerLine, true) * lh +
        (block.type === 'blockquote' ? 12 : 0)
      )
    }
    case 'listItem':
      return countWrappedLines(block.inline, Math.max(6, charsPerLine - 3), false) * lh
  }
}

function computeCardBudget(
  card: CardDocument,
  includeTitle: boolean,
  includeImages: boolean,
  pageOverride?: {
    readonly title?: string
    readonly imageCount?: number
    readonly pageNumber?: number
    readonly totalPages?: number
  },
): {
  readonly contentWidth: number
  readonly availHeight: number
  readonly rawAvailHeight: number
} {
  const { canvas, compactLandscape, pad, innerWidth, titleFs } = resolveCardMetrics(card)
  const contentWidth = Math.max(180, innerWidth)
  if (canvas.logicalHeight === null) {
    if (card.typography.direction === 'vertical') {
      return {
        contentWidth,
        availHeight: VERTICAL_AUTO_MAX_HEIGHT,
        rawAvailHeight: VERTICAL_AUTO_MAX_HEIGHT,
      }
    }
    return {
      contentWidth,
      availHeight: Number.POSITIVE_INFINITY,
      rawAvailHeight: Number.POSITIVE_INFINITY,
    }
  }
  const paperGap = compactLandscape ? 6 : 12
  const imgCount = includeImages ? (pageOverride?.imageCount ?? card.content.images.length) : 0
  const chrome = resolveCardChromeVisibility(
    card,
    { showImages: imgCount > 0, totalPages: pageOverride?.totalPages ?? 1 },
    PAGINATOR_BRAND_FALLBACK,
    true,
  )
  const { hasQr, hasFootnoteLine: hasCustomFootnote, showPostHeader, showNoteHeader } = chrome
  const postHeaderHeight = showPostHeader ? 34 + paperGap : 0
  const hasFooter =
    chrome.hasFooter ||
    (card.elements.showFooter && !showPostHeader && card.elements.pageNumber !== 'off')
  const postFooterHeight = hasQr
    ? 38 + 10 + 1 + paperGap
    : 14 + (hasCustomFootnote ? 11 : 6) + paperGap
  const standardFooterHeight = Math.max(
    hasQr ? 62 : 0,
    card.elements.signature && hasCustomFootnote ? 68 : hasCustomFootnote ? 52 : 42,
  )
  const footerHeight = !hasFooter ? 0 : showPostHeader ? postFooterHeight : standardFooterHeight
  const quoteGlyphHeight = card.template === 'quote' ? 38 : 0
  const hasNotePageNum = (pageOverride?.totalPages ?? 1) > 1 || (pageOverride?.pageNumber ?? 1) > 1
  const noteHeaderHeight = showNoteHeader
    ? (card.elements.pageNumber !== 'off' && hasNotePageNum ? 14 : 4) + paperGap
    : 0
  const titleText = (pageOverride?.title ?? card.title).trim()
  const hasTitle = includeTitle && card.elements.showTitle && Boolean(titleText)
  const articleRuleHeight =
    card.template === 'article' && hasTitle ? (compactLandscape ? 7 : 13) : 0
  const coverRuleHeight = card.template === 'cover' && hasTitle ? 14 : 0
  const titleCharsPerLine = Math.max(4, Math.round((contentWidth / 272) * (242 / titleFs)))
  const titleLines = hasTitle
    ? (card.template === 'cover' ? titleText.split('\n') : [titleText]).reduce(
        (sum, seg) => sum + Math.max(1, Math.ceil(measureVisualUnits(seg) / titleCharsPerLine)),
        0,
      )
    : 0
  const titleLinePx = Math.round(titleFs * (TITLE_LH[card.template] ?? 1.35))
  const titleHeight = titleLines > 0 ? titleLines * titleLinePx + 14 : 0
  const maxAutoBandHeight = computeMaxAutoImageHeight(canvas.logicalHeight)
  const imagesHeight =
    imgCount === 0
      ? 0
      : resolveImageGridLayout(card.elements, imgCount, contentWidth, maxAutoBandHeight)
          .totalHeight + 12
  const rawAvailHeight =
    canvas.logicalHeight -
    (pad.outer + pad.inner) * 2 -
    postHeaderHeight -
    footerHeight -
    quoteGlyphHeight -
    noteHeaderHeight -
    articleRuleHeight -
    coverRuleHeight -
    titleHeight -
    imagesHeight
  return { contentWidth, availHeight: Math.max(64, rawAvailHeight), rawAvailHeight }
}

export function computeCardAvailableHeight(
  card: CardDocument,
  includeTitle: boolean,
  includeImages: boolean,
  pageOverride?: {
    readonly title?: string
    readonly imageCount?: number
    readonly pageNumber?: number
    readonly totalPages?: number
  },
): { readonly contentWidth: number; readonly availHeight: number } {
  const { contentWidth, availHeight } = computeCardBudget(
    card,
    includeTitle,
    includeImages,
    pageOverride,
  )
  return { contentWidth, availHeight }
}

function serializeBucketItems(
  items: readonly MarkdownBlockSpan[],
  sourceLines: readonly string[],
): string {
  if (items.length === 0) return ''
  const parts: string[] = []
  let runStart: number | null = null
  let runEnd = 0
  const flushRun = () => {
    if (runStart !== null) {
      parts.push(sourceLines.slice(runStart, runEnd).join('\n').trim())
      runStart = null
    }
  }
  for (const it of items) {
    if (runStart === null) {
      runStart = it.startLine
      runEnd = it.endLine
    } else if (it.startLine >= runEnd) {
      runEnd = it.endLine
    } else {
      flushRun()
      runStart = it.startLine
      runEnd = it.endLine
    }
  }
  flushRun()
  return parts.filter((p) => p.length > 0).join('\n\n')
}

export function splitSinglePageIntoPages(
  card: CardDocument,
  page: CardPageContent,
  makePageId: (offset: number) => string,
): readonly CardPageContent[] {
  const cleanedMarkdown = stripDangerousHtml(page.markdown).replace(/\r\n?/g, '\n')
  const sourceLines = cleanedMarkdown.split('\n')
  const rawSpans: readonly MarkdownBlockSpan[] = parseMarkdownBlockSpans(cleanedMarkdown)
  const canvas = resolveCardCanvas(card.size)

  if (canvas.logicalHeight === null || card.typography.direction === 'vertical') {
    return [page]
  }

  const gapPx = resolveBodyGapPx(card)
  const currentTotalPages = Math.max(card.content.pages.length, 1)
  const firstBudget = pageBudget(card, page, 1, currentTotalPages)
  const nextBudget = emptyPageBudget(card, Math.max(2, currentTotalPages))
  const blockHeight = (b: MarkdownBlock) => estimateBlockHeight(b, card, firstBudget.contentWidth)
  const hasPageOneChrome =
    (card.elements.showTitle && Boolean(page.title.trim())) || page.images.length > 0

  const packBuckets = (firstRawAvailHeight: number) => {
    const buckets: MarkdownBlockSpan[][] = []
    let current: MarkdownBlockSpan[] = []
    let currentH = 0
    let currentBudget = Math.max(0, firstRawAvailHeight)
    let pendingBreak = false

    const commitBucket = () => {
      buckets.push(current)
      current = []
      currentH = 0
      currentBudget = nextBudget.availHeight
    }

    for (let i = 0; i < rawSpans.length; i += 1) {
      const item = rawSpans[i]!
      const block = item.block

      if (block.type === 'pageBreak') {
        if (current.length > 0 || pendingBreak) {
          commitBucket()
        }
        pendingBreak = true
        continue
      }

      pendingBreak = false

      const prevItem = current[current.length - 1]
      const appliedDividerPx = prevItem ? resolveListDividerPx(card, prevItem.block) : 0
      const blockH = blockHeight(block)
      const addedH = blockH + (current.length > 0 ? gapPx + appliedDividerPx : 0)

      let requiredWithCompanion = addedH
      if (block.type === 'heading' && i + 1 < rawSpans.length) {
        let lookIdx = i + 1
        let companionExtra = 0
        let prevInRun: MarkdownBlock = block
        while (lookIdx < rawSpans.length) {
          const nb = rawSpans[lookIdx]!.block
          if (nb.type === 'pageBreak') break
          const nH = blockHeight(nb)
          const div = resolveListDividerPx(card, prevInRun)
          companionExtra += gapPx + div + nH
          if (nb.type !== 'heading') break
          prevInRun = nb
          lookIdx += 1
        }
        requiredWithCompanion = addedH + companionExtra
      }

      const fitsNextBudget =
        block.type === 'heading' &&
        current.length === 0 &&
        buckets.length === 0 &&
        hasPageOneChrome &&
        currentBudget < nextBudget.availHeight &&
        requiredWithCompanion > currentBudget &&
        requiredWithCompanion <= nextBudget.availHeight

      const onlyHeadingsInCurrent =
        current.length > 0 && current.every((it) => it.block.type === 'heading')

      if (
        fitsNextBudget ||
        (!onlyHeadingsInCurrent &&
          current.length > 0 &&
          currentH + requiredWithCompanion > currentBudget)
      ) {
        commitBucket()
      }

      current.push(item)
      currentH += current.length === 1 ? blockH : blockH + gapPx + appliedDividerPx
    }

    if (current.length > 0 || pendingBreak || buckets.length === 0) {
      buckets.push(current)
    }

    return buckets
  }

  let buckets = packBuckets(firstBudget.rawAvailHeight)

  if (buckets.length <= 1) {
    return [page]
  }

  if (currentTotalPages < 2) {
    const multiFirstBudget = pageBudget(card, page, 1, 2)
    if (multiFirstBudget.rawAvailHeight !== firstBudget.rawAvailHeight) {
      buckets = packBuckets(multiFirstBudget.rawAvailHeight)
    }
  }

  if (buckets.length <= 1) {
    return [page]
  }

  return buckets.map((items, idx) => ({
    id: idx === 0 ? page.id : makePageId(idx),
    title: idx === 0 ? page.title : '',
    markdown: serializeBucketItems(items, sourceLines),
    images: idx === 0 ? page.images : [],
  }))
}

function estimateVerticalBlockWidth(
  block: MarkdownBlock,
  fs: number,
  lineHeight: number,
  charsPerCol: number,
): number {
  switch (block.type) {
    case 'pageBreak':
      return 0
    case 'hr':
      return fs * lineHeight
    case 'heading':
    case 'paragraph':
    case 'blockquote':
    case 'qa':
    case 'listItem':
      return countWrappedLines(block.inline, charsPerCol, true) * fs * lineHeight
  }
}

function measurePageOverflow(
  card: CardDocument,
  page: CardPageContent,
  blocks: readonly MarkdownBlock[],
  pageNumber = 1,
  totalPages = Math.max(pageNumber, card.content.pages.length, 1),
): { readonly splittable: boolean; readonly clipped: boolean } {
  const visibleBlocks = blocks.filter((b) => b.type !== 'pageBreak')
  if (card.typography.direction === 'vertical') {
    const budget = pageBudget(card, page, pageNumber, totalPages)
    const fs = resolveBodyFontSize(card)
    const charAdv = Math.max(8, fs * (1 + card.typography.letterSpacing) * 0.94)
    const charsPerCol = Number.isFinite(budget.availHeight)
      ? Math.max(4, Math.floor(budget.availHeight / charAdv))
      : Number.POSITIVE_INFINITY
    let fixedWidth = Math.max(0, visibleBlocks.length - 1) * resolveBodyGapPx(card)

    for (let i = 0; i < visibleBlocks.length; i += 1) {
      const block = visibleBlocks[i]!
      const dividerPx = i < visibleBlocks.length - 1 ? resolveListDividerPx(card, block) : 0
      const blockW = estimateVerticalBlockWidth(block, fs, card.typography.lineHeight, charsPerCol)
      fixedWidth += blockW + dividerPx
    }

    return {
      splittable: false,
      clipped: fixedWidth > budget.contentWidth * 1.02,
    }
  }
  const canvas = resolveCardCanvas(card.size)
  if (canvas.logicalHeight === null) {
    return { splittable: false, clipped: false }
  }
  const budget = pageBudget(card, page, pageNumber, totalPages)
  const gapPx = resolveBodyGapPx(card)
  let used = 0
  let count = 0
  for (let i = 0; i < visibleBlocks.length; i += 1) {
    const block = visibleBlocks[i]!
    const dividerPx = i < visibleBlocks.length - 1 ? resolveListDividerPx(card, block) : 0
    const h = estimateBlockHeight(block, card, budget.contentWidth) + dividerPx
    used += count === 0 ? h : h + gapPx
    count += 1
  }
  const realAvail = Math.max(0, budget.rawAvailHeight)
  if (used <= realAvail) return { splittable: false, clipped: false }
  if (count < 2) {
    return { splittable: false, clipped: used > realAvail * 1.15 }
  }
  return { splittable: true, clipped: false }
}

export function detectPageOverflow(
  card: CardDocument,
  page: CardPageContent,
  blocks: readonly MarkdownBlock[],
  pageNumber = 1,
  totalPages?: number,
): boolean {
  return measurePageOverflow(card, page, blocks, pageNumber, totalPages).splittable
}

export function detectSingleBlockClip(
  card: CardDocument,
  page: CardPageContent,
  blocks: readonly MarkdownBlock[],
  pageNumber = 1,
  totalPages?: number,
): boolean {
  return measurePageOverflow(card, page, blocks, pageNumber, totalPages).clipped
}

const PAGE_EVAL_CACHE = new WeakMap<
  CardPageContent,
  readonly [
    string,
    CardDocument['size'],
    CardDocument['typography'],
    CardDocument['elements'],
    DensityLevel | undefined,
    boolean,
    string,
    string,
    number,
    number,
    readonly MarkdownBlock[],
    boolean,
    boolean,
  ]
>()

export function paginateCard(card: CardDocument): PaginationResult {
  const sourcePages: readonly CardPageContent[] =
    card.content.pages.length > 0
      ? card.content.pages
      : [
          {
            id: 'p_1',
            title: card.title,
            markdown: card.content.markdown,
            images: card.content.images,
          },
        ]

  const totalPages = sourcePages.length
  let totalBlocks = 0
  let anyOverflow = false
  const padKey = card.overrides?.padding
  const borderless = card.surface === 'none'

  const pages: CardPage[] = sourcePages.map((pg, idx) => {
    let hit = PAGE_EVAL_CACHE.get(pg)
    if (
      !hit ||
      hit[0] !== card.template ||
      hit[1] !== card.size ||
      hit[2] !== card.typography ||
      hit[3] !== card.elements ||
      hit[4] !== padKey ||
      hit[5] !== borderless ||
      hit[6] !== pg.title ||
      hit[7] !== pg.markdown ||
      hit[8] !== pg.images.length ||
      hit[9] !== totalPages
    ) {
      const cleanBlocks = parseVisibleBlocks(pg.markdown)
      const measured = measurePageOverflow(card, pg, cleanBlocks, idx + 1, totalPages)
      hit = [
        card.template,
        card.size,
        card.typography,
        card.elements,
        padKey,
        borderless,
        pg.title,
        pg.markdown,
        pg.images.length,
        totalPages,
        cleanBlocks,
        measured.splittable,
        measured.clipped,
      ]
      PAGE_EVAL_CACHE.set(pg, hit)
    }
    const blocks = hit[10]
    const overflowDetected = hit[11]
    const startBlockIndex = totalBlocks
    totalBlocks += blocks.length
    if (overflowDetected) anyOverflow = true
    return {
      id: pg.id,
      pageNumber: idx + 1,
      totalPages,
      title: pg.title,
      markdown: pg.markdown,
      images: pg.images,
      blocks,
      showTitle: card.elements.showTitle && Boolean(pg.title.trim()),
      showImages: pg.images.length > 0,
      startBlockIndex,
      overflowDetected,
      singleBlockClipped: hit[12],
    }
  })

  return {
    pages,
    overflowDetected: anyOverflow,
    totalBlocks,
  }
}
