import { IconPlusOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import {
  type CSSProperties,
  type MouseEvent,
  memo,
  type Ref,
  useCallback,
  useRef,
  useState,
} from 'react'
import { type CornerPosition, pad2 } from '../../shared/constants.ts'
import { resolveFontStacks } from '../../shared/fonts.ts'
import { computeMaxAutoImageHeight } from '../../shared/image-layout.ts'
import { resolveCardTimestamp } from '../../shared/lunar.ts'
import {
  type CardPage,
  paginateCard,
  resolveCardChromeVisibility,
  resolveCardMetrics,
  resolveNoteRuleStep,
  TITLE_LH,
} from '../../shared/paginator.ts'
import { generateQrMatrix, qrMatrixToSvgPath } from '../../shared/qrcode.ts'
import {
  type BrandProfile,
  type CardDocument,
  type CardElements,
  type CardImageItem,
  type CustomFontEntry,
  clampPageIdx,
  DEFAULT_BRAND,
  localizeBrandDefaults,
  resolveCardFootnote,
  type ThemeDefinition,
} from '../../shared/schema.ts'
import {
  hexToRgba,
  representativeBgHex,
  resolveBackgroundStyle,
  resolveCardPalette,
  resolveThemeById,
} from '../../shared/themes.ts'
import { useTitleContentSync } from '../dom-hooks.ts'
import { useCardLocale, useCardMessages } from '../i18n.ts'
import { ABS_INSET_STYLE, CardBgImageOverlay } from './card/CardBgImageOverlay.tsx'
import {
  CardBody,
  isNonTextBlock,
  type RichCssStyle,
  tryPasteClipboardImages,
} from './card/CardBody.tsx'
import {
  CardAuthorIdentity,
  CardFooter,
  FLEX_BETWEEN_STYLE,
  FLEX_CENTER_ROW_STYLE,
  FLEX_COL_STYLE,
  FONT_SANS,
  makeQBadgeStyle,
  mutedStyle,
  toneRgba,
} from './card/CardFooter.tsx'
import { CardImageGrid } from './card/CardImageGrid.tsx'
import {
  getSelectionInside,
  insertPlainTextNode,
  isImeEvent,
  queryRichFormatState,
  type RichFormatState,
  setCaretAtRichEdge,
} from './rich-editor.ts'
import css from './Studio.module.css'
import { brandDefaultLabels } from './studio-utils.ts'
import { bgCssProps } from './ui-kit.tsx'

export { CardBgImageOverlay }

export interface CardRendererProps {
  readonly card: CardDocument
  readonly page?: CardPage
  readonly pageIndex?: number
  readonly brand?: BrandProfile
  readonly customThemes?: readonly ThemeDefinition[]
  readonly customFonts?: readonly CustomFontEntry[]
  readonly workspaceDir?: string
  readonly scale?: number
  readonly editable?: boolean
  readonly bodyEditing?: boolean
  readonly richSyncVersion?: number
  readonly richBodyRef?: (el: HTMLDivElement | null) => void
  readonly onStartBodyEdit?: () => void
  readonly onEndBodyEdit?: () => void
  readonly onFormatStateChange?: (state: RichFormatState) => void
  readonly placeholder?: string
  readonly overflowDetected?: boolean
  readonly onTitleEdit?: (nextTitle: string) => void
  readonly onBodyEdit?: (nextMarkdown: string, coalesce?: boolean) => void
  readonly onSplitPageAtCaret?: () => void
  readonly onAppendPastedPages?: (
    currentPageMarkdown: string,
    extraMarkdowns: readonly string[],
  ) => void
  readonly onPasteImageFiles?: (files: readonly File[]) => void
  readonly onUpdateImageElements?: (patch: Partial<CardElements>, coalesceKey?: string) => void
  readonly onUpdateImageItem?: (
    id: string,
    patch: Partial<CardImageItem>,
    coalesceKey?: string,
  ) => void
  readonly onReorderImages?: (fromIndex: number, toIndex: number) => void
  readonly onRemoveImage?: (id: string) => void
  readonly onEnablePaginate?: () => void
  readonly cardRef?: Ref<HTMLDivElement>
}

const paperNoiseSvg = (opacity: string) =>
  `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='120' height='120'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='2' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='120' height='120' filter='url(%23n)' opacity='${opacity}'/%3E%3C/svg%3E")`

const PAPER_NOISE_SVG_LIGHT = paperNoiseSvg('0.055')
const PAPER_NOISE_SVG_DARK = paperNoiseSvg('0.09')

const CORNER_POS_STYLES: Readonly<Record<CornerPosition, CSSProperties>> = {
  'top-left': { top: 5, left: 22 },
  'bottom-right': { bottom: 5, right: 22 },
  'bottom-left': { bottom: 5, left: 22 },
  'top-right': { top: 5, right: 22 },
}

export const CardRenderer = memo(function CardRenderer({
  card,
  page,
  pageIndex = 0,
  brand = DEFAULT_BRAND,
  customThemes = [],
  customFonts = [],
  workspaceDir,
  scale = 1,
  editable = false,
  bodyEditing,
  richSyncVersion = 0,
  richBodyRef,
  onStartBodyEdit,
  onEndBodyEdit,
  onFormatStateChange,
  placeholder,
  overflowDetected = false,
  onTitleEdit,
  onBodyEdit,
  onSplitPageAtCaret,
  onAppendPastedPages,
  onPasteImageFiles,
  onUpdateImageElements,
  onUpdateImageItem,
  onReorderImages,
  onRemoveImage,
  onEnablePaginate,
  cardRef,
}: CardRendererProps) {
  const msg = useCardMessages()
  const locale = useCardLocale()
  const [localBodyEditing, setLocalBodyEditing] = useState(false)
  const [titleOpenPageId, setTitleOpenPageId] = useState<string | null>(null)
  const [titleEditingPageId, setTitleEditingPageId] = useState<string | null>(null)
  const isBodyEditing = bodyEditing ?? localBodyEditing
  const richElRef = useRef<HTMLDivElement | null>(null)
  const titleElRef = useRef<HTMLDivElement | null>(null)
  const titleComposingRef = useRef(false)
  const committedTitleRef = useRef<{ readonly pageId: string; readonly title: string } | null>(null)

  const setLocalEdit = (next: boolean) => {
    if (bodyEditing === undefined) setLocalBodyEditing(next)
    ;(next ? onStartBodyEdit : onEndBodyEdit)?.()
  }
  const attachRichBodyRef = useCallback(
    (el: HTMLDivElement | null) => {
      richElRef.current = el
      richBodyRef?.(el)
    },
    [richBodyRef],
  )

  const theme = resolveThemeById(card.theme, customThemes)
  const effectiveBg = card.overrides?.background ?? theme.background
  const bgStyle = resolveBackgroundStyle(effectiveBg)
  const palette = resolveCardPalette(theme, card.surface, card.overrides?.background)
  const fonts = resolveFontStacks(
    card.typography.fontPair,
    {
      title: card.typography.titleFontOverride,
      body: card.typography.bodyFontOverride,
    },
    customFonts,
  )

  const pagination = page ? null : paginateCard(card)
  const activePage: CardPage =
    page ?? pagination!.pages[clampPageIdx(pageIndex, pagination!.pages.length)]!
  const pageTitle = activePage.title
  const pageMarkdown = activePage.markdown
  const pageImages = activePage.images
  const hasOverflow = overflowDetected || activePage.overflowDetected
  const isOverflowing = hasOverflow || activePage.singleBlockClipped

  const {
    canvas,
    compactLandscape,
    pad,
    paperRadius,
    innerWidth,
    bodyFs: bodyFontSize,
    titleFs: titleFontSize,
  } = resolveCardMetrics(card)

  const isArticle = card.template === 'article'
  const isQuote = card.template === 'quote'
  const isCover = card.template === 'cover'
  const isQaFallback = card.template === 'qa' && activePage.blocks.every((b) => b.type !== 'qa')
  const isVertical = card.typography.direction === 'vertical'
  const isDarkTone = palette.tone === 'dark'
  const subtleLine = toneRgba(isDarkTone, 0.16, 0.14)

  const qrValue = card.elements.qrcode?.trim() || ''
  const qrSvg = qrValue ? qrMatrixToSvgPath(generateQrMatrix(qrValue), 2) : null

  const localizedBrand = localizeBrandDefaults(brand, brandDefaultLabels(msg))
  const footnote = resolveCardFootnote(
    card,
    localizedBrand,
    msg.qrScanDefault,
    msg.defaultBrandAvatarText,
  )
  const formattedTime = resolveCardTimestamp(card.updatedAt, card.elements, locale)
  const hasRenderedAvatar =
    footnote.avatarMode !== 'none' &&
    (footnote.avatarMode !== 'image' || Boolean(footnote.avatarImage) || editable)
  const chrome = resolveCardChromeVisibility(card, activePage, localizedBrand, hasRenderedAvatar)
  const { showPageNum, showPostHeader, showNoteHeader, hasFooter } = chrome

  const isFixedH = canvas.logicalHeight !== null
  const isGroupCentered = isCover || isQuote

  const centerJustify = (cond: boolean, allowVertical = false): CSSProperties['justifyContent'] =>
    (!isVertical || allowVertical) && cond
      ? isOverflowing
        ? 'flex-start'
        : 'safe center'
      : 'flex-start'
  const stackJustify = centerJustify(isGroupCentered)
  const stackGap = compactLandscape ? '6px' : isArticle ? '14px' : '12px'
  const shrinkBody = isGroupCentered && !isVertical && !isOverflowing
  const canScrollStack = isFixedH && isBodyEditing && isOverflowing

  const noteRuleStep = resolveNoteRuleStep(bodyFontSize, card.typography.lineHeight)
  const canEditBody = Boolean(editable && onBodyEdit)
  const canEditTitle = Boolean(editable && onTitleEdit)

  useTitleContentSync(titleElRef, pageTitle, titleEditingPageId === activePage.id, richSyncVersion)

  const overflowMaskStop =
    card.surface === 'solid'
      ? hexToRgba(palette.paperBg, 0.94)
      : card.surface === 'none' && effectiveBg.type !== 'image'
        ? hexToRgba(representativeBgHex(effectiveBg), 0.92)
        : undefined

  const isBlankPage = activePage.blocks.length === 0 && pageImages.length === 0
  const pageFraction = `${activePage.pageNumber} / ${activePage.totalPages}`
  const isDupQuoteTitle =
    isQuote &&
    pageTitle.trim() !== '' &&
    pageMarkdown.trim().replace(/^[#>*\s]+/, '') === pageTitle.trim()
  const canRevealPageTitle =
    canEditTitle &&
    card.elements.showTitle &&
    !isBlankPage &&
    titleOpenPageId !== activePage.id &&
    ((!pageTitle.trim() && (activePage.pageNumber > 1 || isQaFallback)) || isDupQuoteTitle)
  const activeTitlePlaceholder =
    activePage.pageNumber > 1 ? msg.pageTitlePlaceholder : msg.titlePlaceholder
  const shouldRenderTitle =
    !(isDupQuoteTitle && (!canEditTitle || titleOpenPageId !== activePage.id)) &&
    (activePage.showTitle ||
      (canEditTitle &&
        card.elements.showTitle &&
        ((activePage.pageNumber === 1 && !isQaFallback) ||
          isBlankPage ||
          titleOpenPageId === activePage.id))) &&
    (canEditTitle || Boolean(pageTitle.trim()))

  const articleTitleBorder = isArticle ? `1px solid ${subtleLine}` : undefined
  const showQaFallbackQ = Boolean(
    isQaFallback &&
      !shouldRenderTitle &&
      activePage.blocks.length > 0 &&
      !isNonTextBlock(activePage.blocks[0]!.type),
  )
  const showQaAnswerBar = isQaFallback && (shouldRenderTitle || activePage.blocks.length > 1)

  const insertTitleText = (el: HTMLElement, text: string) => {
    const sel = getSelectionInside(el)
    if (sel) insertPlainTextNode(sel, sel.getRangeAt(0), text)
    else el.textContent = `${el.textContent ?? ''}${text}`
  }

  const titleEditProps = canEditTitle
    ? {
        ref: titleElRef,
        contentEditable: true as const,
        suppressContentEditableWarning: true,
        role: 'textbox',
        'aria-label': activeTitlePlaceholder,
        'data-placeholder': activeTitlePlaceholder,
        onFocus: () => {
          committedTitleRef.current = null
          setTitleEditingPageId(activePage.id)
        },
        onCompositionStart: () => {
          titleComposingRef.current = true
        },
        onCompositionEnd: () => {
          titleComposingRef.current = false
        },
        onPaste: (e: React.ClipboardEvent<HTMLDivElement>) => {
          if (tryPasteClipboardImages(e, onPasteImageFiles)) return
          const raw = e.clipboardData.getData('text/plain')
          if (!raw) return
          e.preventDefault()
          const text = isCover ? raw.replace(/\r\n?/g, '\n') : raw.replace(/[\r\n]+/g, ' ')
          insertTitleText(e.currentTarget, text)
        },
        onKeyDown: (e: React.KeyboardEvent<HTMLDivElement>) => {
          if (isImeEvent(e.nativeEvent, titleComposingRef.current)) return
          if (e.key === 'Enter' && e.shiftKey && isCover) {
            e.preventDefault()
            insertTitleText(e.currentTarget, '\n')
            return
          }
          if (e.key === 'Enter') {
            e.preventDefault()
            const next = e.currentTarget.textContent ?? ''
            if (next !== pageTitle) {
              committedTitleRef.current = { pageId: activePage.id, title: next }
              onTitleEdit!(next)
            }
            if (richElRef.current) richElRef.current.focus()
            else e.currentTarget.blur()
          } else if (e.key === 'Escape') {
            e.preventDefault()
            e.currentTarget.textContent = pageTitle
            e.currentTarget.blur()
          }
        },
        onBlur: (e: React.FocusEvent<HTMLDivElement>) => {
          titleComposingRef.current = false
          setTitleEditingPageId((prev) => (prev === activePage.id ? null : prev))
          const next = e.currentTarget.textContent ?? ''
          const alreadyCommitted =
            committedTitleRef.current?.pageId === activePage.id &&
            committedTitleRef.current.title === next
          committedTitleRef.current = null
          if (next !== pageTitle && !alreadyCommitted) {
            onTitleEdit!(next)
          }
          if (!next.trim() && titleOpenPageId === activePage.id) {
            setTitleOpenPageId(null)
          }
        },
      }
    : undefined

  const paperStyle: RichCssStyle = {
    ...FLEX_COL_STYLE,
    '--ra': palette.accent,
    '--rkm': palette.inkMuted,
    position: 'relative',
    zIndex: 2,
    flex: 1,
    minHeight: 0,
    padding: `${pad.inner}px`,
    borderRadius: `${paperRadius}px`,
    backgroundColor: palette.paperBg,
    border: card.surface === 'none' ? 'none' : `1px solid ${palette.paperBorder}`,
    color: palette.ink,
    justifyContent: stackJustify,
    gap: stackGap,
    overflow: 'hidden',
  }

  const bodyFlex = isFixedH ? (shrinkBody ? '0 1 auto' : '1 1 auto') : '0 0 auto'
  const imageContentWidth = Math.max(160, innerWidth)
  const maxAutoBandHeight = computeMaxAutoImageHeight(canvas.logicalHeight)

  const renderImageGrid = () => (
    <CardImageGrid
      images={pageImages}
      elements={card.elements}
      contentWidth={imageContentWidth}
      maxAutoBandHeight={maxAutoBandHeight}
      isDarkTone={isDarkTone}
      scale={scale}
      editable={editable}
      workspaceDir={workspaceDir}
      onUpdateImageElements={onUpdateImageElements}
      onUpdateImageItem={onUpdateImageItem}
      onReorderImages={onReorderImages}
      onRemoveImage={onRemoveImage}
    />
  )

  const handleBodySurfaceClick = canEditBody
    ? (e: MouseEvent<HTMLDivElement>) => {
        const target = e.target instanceof Element ? e.target : null
        if (
          target?.closest(
            '[data-fc-rich-body],[data-fc-card-title],button,a,input,[data-fc-image-grid],[data-fc-image-toolbar]',
          )
        ) {
          return
        }
        const rich = richElRef.current
        if (!rich) return
        const sel = getSelectionInside(rich)
        if (sel && !sel.isCollapsed) return
        const rect = rich.getBoundingClientRect()
        const atStart = isVertical ? e.clientX > rect.right : e.clientY < rect.top
        if (!isBodyEditing) setLocalEdit(true)
        rich.focus()
        setCaretAtRichEdge(rich, atStart)
        onFormatStateChange?.(queryRichFormatState(rich))
      }
    : undefined

  return (
    <div
      ref={cardRef}
      data-fc-card={card.id}
      data-template={card.template}
      data-page={activePage.pageNumber}
      style={{
        ...FLEX_COL_STYLE,
        position: 'relative',
        width: `${canvas.logicalWidth}px`,
        height: isFixedH ? `${canvas.logicalHeight}px` : 'auto',
        minHeight: isFixedH ? `${canvas.logicalHeight}px` : '220px',
        padding: `${pad.outer}px`,
        ...bgCssProps(bgStyle),
        overflow: 'hidden',
        textRendering: 'optimizeLegibility',
        WebkitFontSmoothing: 'antialiased',
        fontSynthesis: 'weight style',
        transform: scale !== 1 ? `scale(${scale})` : undefined,
        transformOrigin: 'top left',
        flexShrink: 0,
      }}
    >
      {bgStyle.imageUrl ? (
        <div aria-hidden="true" style={{ ...ABS_INSET_STYLE, zIndex: 0, overflow: 'hidden' }}>
          <CardBgImageOverlay bg={bgStyle} workspaceDir={workspaceDir} />
        </div>
      ) : null}

      {bgStyle.isPaperGrain ? (
        <div
          aria-hidden="true"
          style={{
            ...ABS_INSET_STYLE,
            zIndex: 1,
            backgroundImage: isDarkTone ? PAPER_NOISE_SVG_DARK : PAPER_NOISE_SVG_LIGHT,
            backgroundRepeat: 'repeat',
            pointerEvents: 'none',
          }}
        />
      ) : null}

      {card.elements.cornerMark?.text ? (
        <div
          style={{
            position: 'absolute',
            zIndex: 3,
            ...mutedStyle(palette.inkMuted, '9.5px', {
              letterSpacing: '0.08em',
              fontFamily: FONT_SANS,
            }),
            ...CORNER_POS_STYLES[card.elements.cornerMark.position],
          }}
        >
          {card.elements.cornerMark.text}
        </div>
      ) : null}

      <div data-interactive={editable ? '' : undefined} style={paperStyle}>
        {canRevealPageTitle ? (
          <button
            type="button"
            data-fc-add-page-title=""
            data-dark={isDarkTone ? 'true' : undefined}
            onClick={() => {
              setTitleOpenPageId(activePage.id)
              requestAnimationFrame(() => {
                titleElRef.current?.focus()
              })
            }}
          >
            <IconPlusOutlineRegular size={10} />
            {msg.addPageTitleBtn}
          </button>
        ) : null}
        {showPostHeader ? (
          <div
            data-fc-post-header=""
            style={{
              ...FLEX_BETWEEN_STYLE,
              flex: 'none',
              gap: '10px',
              fontFamily: FONT_SANS,
            }}
          >
            <CardAuthorIdentity
              footnote={footnote}
              palette={palette}
              editable={editable}
              workspaceDir={workspaceDir}
              defaultAvatarText={msg.defaultBrandAvatarText}
              avatarPx={34}
              gap="10px"
              authorSize="13.5px"
              authorWeight={600}
              handleSize="11px"
            />
            {showPageNum ? (
              <span
                style={mutedStyle(palette.inkMuted, '10px', {
                  flexShrink: 0,
                  background: palette.badgeBg,
                  borderRadius: '999px',
                  padding: '2px 8px',
                })}
              >
                {pageFraction}
              </span>
            ) : null}
          </div>
        ) : null}
        <div
          className={canScrollStack ? css.bS : undefined}
          onClick={handleBodySurfaceClick}
          style={{
            ...FLEX_COL_STYLE,
            flex: isFixedH ? '1 1 0%' : '0 0 auto',
            minHeight: 0,
            overflow: isFixedH ? (canScrollStack ? 'auto' : 'hidden') : undefined,
            justifyContent: stackJustify,
            gap: stackGap,
          }}
        >
          {showNoteHeader ? (
            <div
              aria-hidden="true"
              data-fc-note-header=""
              style={{
                ...FLEX_CENTER_ROW_STYLE,
                gap: '8px',
                flexShrink: 0,
                height: showPageNum ? '14px' : '4px',
              }}
            >
              <span style={{ flex: 1, borderTop: `1px dashed ${subtleLine}` }} />
              {showPageNum ? (
                <span
                  style={mutedStyle(palette.inkMuted, '10px', {
                    fontFamily: FONT_SANS,
                    fontVariantNumeric: 'tabular-nums',
                    letterSpacing: '0.04em',
                    flexShrink: 0,
                  })}
                >
                  {`${pad2(activePage.pageNumber)} / ${pad2(activePage.totalPages)}`}
                </span>
              ) : null}
            </div>
          ) : null}
          {isQuote ? (
            <div
              aria-hidden="true"
              style={{
                fontFamily: 'Georgia, serif',
                fontSize: '58px',
                lineHeight: 0.65,
                height: '28px',
                flexShrink: 0,
                color: palette.accent,
                textAlign: card.typography.align,
              }}
            >
              “
            </div>
          ) : null}

          {activePage.showImages && card.elements.imagePosition === 'top'
            ? renderImageGrid()
            : null}

          {shouldRenderTitle ? (
            <div
              style={{
                display: isQaFallback ? 'flex' : 'block',
                alignItems: isQaFallback ? 'flex-start' : undefined,
                gap: isQaFallback ? '10px' : undefined,
                borderBottom: articleTitleBorder,
                paddingBottom: isArticle ? (compactLandscape ? '6px' : '12px') : undefined,
                flexShrink: 0,
              }}
            >
              {isQaFallback ? (
                <span data-fc-qa-q="" style={makeQBadgeStyle(palette.accent, fonts.title, '4px')}>
                  {msg.qaQ}
                </span>
              ) : null}
              <div
                key={canEditTitle ? `title:${activePage.id}` : undefined}
                data-fc-card-title=""
                {...titleEditProps}
                style={{
                  flex: isQaFallback ? 1 : undefined,
                  minWidth: isQaFallback ? 0 : undefined,
                  fontFamily: fonts.title,
                  fontSize: `${titleFontSize}px`,
                  lineHeight: showNoteHeader
                    ? `${noteRuleStep}px`
                    : (TITLE_LH[card.template] ?? 1.35),
                  fontWeight: isQuote ? 500 : 700,
                  letterSpacing: isQuote ? '0.1em' : isArticle ? '-0.015em' : undefined,
                  textAlign: card.typography.align,
                  whiteSpace: isCover ? 'pre-wrap' : undefined,
                  color: isQuote ? palette.inkMuted : palette.ink,
                  outline: canEditTitle ? 'none' : undefined,
                  minHeight:
                    canEditTitle && !pageTitle
                      ? `${showNoteHeader ? noteRuleStep : Math.round(titleFontSize * (TITLE_LH[card.template] ?? 1.35))}px`
                      : undefined,
                }}
              >
                {canEditTitle ? null : pageTitle}
              </div>
            </div>
          ) : null}

          {isCover && shouldRenderTitle ? (
            <div
              aria-hidden="true"
              data-fc-cover-rule=""
              style={{
                width: '40px',
                height: '2px',
                borderRadius: '2px',
                background: palette.accent,
                alignSelf:
                  card.typography.align === 'center'
                    ? 'center'
                    : card.typography.align === 'right'
                      ? 'flex-end'
                      : 'flex-start',
                flexShrink: 0,
              }}
            />
          ) : null}

          <CardBody
            card={card}
            page={activePage}
            palette={palette}
            fonts={fonts}
            layout={{
              scale,
              isFixedH,
              showNoteHeader,
              noteRuleStep,
              bodyFontSize,
              justifyContent: centerJustify(isQuote, isQuote && card.typography.align === 'center'),
              bodyFlex,
              showQaFallbackQ,
              showQaAnswerBar,
              hasOverflow,
              overflowMaskStop,
            }}
            edit={{
              editable,
              isBodyEditing,
              richSyncVersion,
              richElRef,
              attachRichBodyRef,
              placeholder,
              setLocalEdit,
              onFormatStateChange,
              onBodyEdit,
              onSplitPageAtCaret,
              onAppendPastedPages,
              onPasteImageFiles,
              onEnablePaginate,
            }}
          />

          {activePage.showImages && card.elements.imagePosition === 'bottom'
            ? renderImageGrid()
            : null}
        </div>

        {hasFooter ? (
          <CardFooter
            card={card}
            page={activePage}
            footnote={footnote}
            palette={palette}
            chrome={chrome}
            formattedTime={formattedTime}
            qrSvg={qrSvg}
            editable={editable}
            workspaceDir={workspaceDir}
            qrCodeAriaLabel={msg.qrCodeAriaLabel}
            defaultAvatarText={msg.defaultBrandAvatarText}
          />
        ) : null}
      </div>
    </div>
  )
})
