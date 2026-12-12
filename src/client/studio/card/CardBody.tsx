import { type CSSProperties, type MouseEvent, type ReactNode, type RefObject, useRef } from 'react'
import {
  type InlineNode,
  type MarkdownBlock,
  parseVisibleBlocks,
} from '../../../shared/markdown.ts'
import {
  type CardPage,
  HEADING_SIZE_OFFSETS,
  LIST_ROW_PAD_EM,
  resolveBodyGapEm,
  VERTICAL_AUTO_MAX_HEIGHT,
} from '../../../shared/paginator.ts'
import { type CardDocument, splitMarkdownByExplicitBreaks } from '../../../shared/schema.ts'
import { type ResolvedCardPalette, resolveHighlightStyle } from '../../../shared/themes.ts'
import { useRichContentSync } from '../../dom-hooks.ts'
import { useCardMessages } from '../../i18n.ts'
import { extractClipboardImageFiles } from '../image-upload.ts'
import {
  buildRichSyncKey,
  cleanZeroWidthAnchors,
  getSelectionInside,
  handleRichEditorKeyDown,
  hasVisibleText,
  insertPlainTextAsRichBlocks,
  isImeEvent,
  matchRichFormatShortcut,
  queryRichFormatState,
  type RichFormatState,
  serializeRichBodyToMarkdown,
  setCaretAtRichEdge,
  splitRichBodyAtCaret,
  syncRichBodyBlocks,
  tryConvertMarkdownShortcut,
} from '../rich-editor.ts'
import css from '../Studio.module.css'
import { contrastFg, FLEX_COL_STYLE, makeQBadgeStyle, toneRgba } from './CardFooter.tsx'

export type RichCssStyle = CSSProperties & Readonly<Record<`--${string}`, string>>

export const isNonTextBlock = (type: string): boolean => type === 'hr' || type === 'pageBreak'

export function tryPasteClipboardImages(
  e: { readonly clipboardData: DataTransfer; preventDefault: () => void },
  onPasteImageFiles?: (files: readonly File[]) => void,
): boolean {
  if (!onPasteImageFiles) return false
  const pastedImages = extractClipboardImageFiles(e.clipboardData)
  if (pastedImages.length === 0) return false
  e.preventDefault()
  onPasteImageFiles(pastedImages)
  return true
}

function hasGhostRichNodes(el: HTMLElement, expectEmpty: boolean): boolean {
  if (el.textContent?.includes('\u200B')) return true
  if (expectEmpty) {
    if (el.children.length > 1 || el.textContent !== '') return true
    const only = el.children[0]
    if (
      !(only instanceof HTMLElement) ||
      only.tagName !== 'P' ||
      (only.dataset.fcBlock !== undefined && only.dataset.fcBlock !== 'paragraph')
    ) {
      return true
    }
    return (
      only.textContent !== '' ||
      only.childElementCount > 1 ||
      (only.childElementCount === 1 && only.firstElementChild?.tagName !== 'BR')
    )
  }
  for (const n of el.querySelectorAll<HTMLElement>(
    'p,div,li,h1,h2,h3,h4,h5,h6,blockquote,ul,ol,strong,b,em,i,mark,del,s,strike',
  )) {
    const kind = n.dataset.fcBlock
    if (kind && isNonTextBlock(kind)) continue
    if (!hasVisibleText(n)) return true
  }
  return false
}

function renderInlineNodes(nodes: readonly InlineNode[]): ReactNode {
  return nodes.map((node, i) => {
    if (node.type === 'text') return node.value
    if (node.type === 'link') {
      return (
        <span key={i} data-fc-inline="link" data-href={node.href}>
          {node.label}
        </span>
      )
    }
    const Tag = node.type === 'highlight' ? 'mark' : node.type
    return <Tag key={i}>{renderInlineNodes(node.children)}</Tag>
  })
}

const HEADING_TAGS = ['h1', 'h2', 'h3'] as const

function renderStaticBlocks(blocks: readonly MarkdownBlock[]): ReactNode[] {
  const out: ReactNode[] = []
  let i = 0
  while (i < blocks.length) {
    const block = blocks[i]!
    if (block.type === 'pageBreak') {
      i += 1
      continue
    }
    if (block.type === 'listItem') {
      const startIdx = i
      const { ordered, index: firstNum } = block
      const items: ReactNode[] = []
      while (i < blocks.length) {
        const cur = blocks[i]!
        if (cur.type !== 'listItem' || cur.ordered !== ordered) break
        items.push(
          <li
            key={i}
            data-fc-ordered-item={ordered ? '' : undefined}
            data-checked={cur.checked === undefined ? undefined : cur.checked ? 'true' : 'false'}
          >
            {renderInlineNodes(cur.inline)}
          </li>,
        )
        i += 1
      }
      const ListTag = ordered ? 'ol' : 'ul'
      out.push(
        <ListTag
          key={startIdx}
          data-fc-block="list"
          start={ordered && firstNum > 1 ? firstNum : undefined}
          style={ordered && firstNum > 1 ? { counterReset: `fc-ol ${firstNum - 1}` } : undefined}
        >
          {items}
        </ListTag>,
      )
      continue
    }
    if (block.type === 'hr') {
      out.push(<hr key={i} data-fc-block="hr" />)
    } else if (block.type === 'heading') {
      const HeadingTag = HEADING_TAGS[block.level - 1] ?? 'h3'
      out.push(
        <HeadingTag key={i} data-fc-block="heading" data-level={String(block.level)}>
          {renderInlineNodes(block.inline)}
        </HeadingTag>,
      )
    } else if (block.type === 'blockquote') {
      out.push(
        <blockquote key={i} data-fc-block="blockquote">
          {renderInlineNodes(block.inline)}
        </blockquote>,
      )
    } else {
      out.push(
        <p
          key={i}
          data-fc-block={block.type}
          data-qa-role={block.type === 'qa' ? block.role : undefined}
        >
          {renderInlineNodes(block.inline)}
        </p>,
      )
    }
    i += 1
  }
  return out
}

interface CardBodyProps {
  readonly card: CardDocument
  readonly page: CardPage
  readonly palette: ResolvedCardPalette
  readonly fonts: { readonly title: string; readonly body: string }
  readonly layout: {
    readonly scale: number
    readonly isFixedH: boolean
    readonly showNoteHeader: boolean
    readonly noteRuleStep: number
    readonly bodyFontSize: number
    readonly justifyContent: CSSProperties['justifyContent']
    readonly bodyFlex: string
    readonly showQaFallbackQ: boolean
    readonly showQaAnswerBar: boolean
    readonly hasOverflow: boolean
    readonly overflowMaskStop?: string
  }
  readonly edit: {
    readonly editable: boolean
    readonly isBodyEditing: boolean
    readonly richSyncVersion: number
    readonly richElRef: RefObject<HTMLDivElement | null>
    readonly attachRichBodyRef: (el: HTMLDivElement | null) => void
    readonly placeholder?: string
    readonly setLocalEdit: (next: boolean) => void
    readonly onFormatStateChange?: (state: RichFormatState) => void
    readonly onBodyEdit?: (nextMarkdown: string, coalesce?: boolean) => void
    readonly onSplitPageAtCaret?: () => void
    readonly onAppendPastedPages?: (
      currentPageMarkdown: string,
      extraMarkdowns: readonly string[],
    ) => void
    readonly onPasteImageFiles?: (files: readonly File[]) => void
    readonly onEnablePaginate?: () => void
  }
}

export function CardBody({ card, page, palette, fonts, layout, edit }: CardBodyProps) {
  const msg = useCardMessages()
  const composingRef = useRef(false)
  const { template } = card
  const { id: pageId, pageNumber, totalPages, markdown: pageMarkdown, blocks } = page
  const isVertical = card.typography.direction === 'vertical'
  const isRtl = card.typography.direction === 'rtl'
  const isNote = template === 'note'
  const isCover = template === 'cover'
  const isDarkTone = palette.tone === 'dark'
  const subtleLine = toneRgba(isDarkTone, 0.16, 0.14)
  const noteRuleColor = toneRgba(isDarkTone, 0.085, 0.08)
  const bodyGapCss = layout.showNoteHeader
    ? `${layout.noteRuleStep}px`
    : `${resolveBodyGapEm(template, card.typography.paragraphSpacing).toFixed(2)}em`
  const highlightStyle = resolveHighlightStyle(
    card.overrides?.highlightColor,
    palette.accent,
    isDarkTone,
  )
  const qBadgeFg = contrastFg(palette.accent)
  const canEditBody = Boolean(edit.editable && edit.onBodyEdit)
  const isOverflowing = layout.hasOverflow || page.singleBlockClipped
  const canScrollEdit = edit.isBodyEditing && isOverflowing
  const canScrollBodyY = !isVertical && layout.isFixedH && canScrollEdit
  const canScrollBodyX = isVertical && canScrollEdit
  const contrastInk = isDarkTone ? '#161513' : '#FFFFFF'
  const richRenderOpts = { pageBreakLabel: msg.fmtPageBreakMarker, template }
  const richSyncKey = canEditBody
    ? buildRichSyncKey(
        card.id,
        pageId,
        pageNumber,
        totalPages,
        template,
        msg.fmtPageBreakMarker,
        edit.richSyncVersion,
        pageMarkdown,
      )
    : ''

  const notifyFormat = (el: HTMLElement) => edit.onFormatStateChange?.(queryRichFormatState(el))
  const syncRichDom = (el: HTMLElement) => {
    syncRichBodyBlocks(el, blocks, richRenderOpts, richSyncKey)
  }

  useRichContentSync(edit.richElRef, richSyncKey, !canEditBody || edit.isBodyEditing, syncRichDom)

  const isTaskCheckboxHit = (e: MouseEvent<HTMLDivElement>): HTMLElement | null => {
    const target = e.target instanceof Element ? e.target : null
    const taskLi = target?.closest('li[data-checked]')
    if (!(taskLi instanceof HTMLElement) || !e.currentTarget.contains(taskLi)) return null
    const rect = taskLi.getBoundingClientRect()
    const safeScale = Math.max(0.2, layout.scale)
    const hitRange = Math.max(24, Math.round(layout.bodyFontSize * 1.35)) * safeScale
    const lineBoxPx = layout.bodyFontSize * card.typography.lineHeight * safeScale
    const hit = isVertical
      ? e.clientY - rect.top <= hitRange && rect.right - e.clientX <= lineBoxPx
      : (isRtl ? rect.right - e.clientX : e.clientX - rect.left) <= hitRange &&
        e.clientY - rect.top <= lineBoxPx
    return hit ? taskLi : null
  }

  const flushRichInput = (coalesce = true, convertShortcuts = true) => {
    const el = edit.richElRef.current
    if (!el || !edit.onBodyEdit) return
    cleanZeroWidthAnchors(el)
    if (convertShortcuts) tryConvertMarkdownShortcut(el)
    const nextMd = serializeRichBodyToMarkdown(el)
    el.dataset.fcEmpty = nextMd.trim().length === 0 ? 'true' : 'false'
    el.dataset.fcSyncedMd = nextMd
    edit.onBodyEdit(nextMd, coalesce)
    notifyFormat(el)
  }

  const listBadgeTop = `${((layout.bodyFontSize * (card.typography.lineHeight - 0.78 * 1.55)) / 2).toFixed(2)}px`
  const listBadgeBlockStart = isVertical
    ? `${Math.max(0, (layout.bodyFontSize * (card.typography.lineHeight - 0.78 * 1.9)) / 2).toFixed(2)}px`
    : listBadgeTop
  const listChkTop = `${((layout.bodyFontSize * (card.typography.lineHeight - 0.95)) / 2).toFixed(2)}px`

  const richBodyStyle: RichCssStyle = {
    '--rk': palette.ink,
    '--fc-rich-qa-q-fg': qBadgeFg,
    '--qa': contrastInk,
    '--tf': fonts.title,
    '--mb': highlightStyle.bg,
    '--ms': highlightStyle.selectionBg,
    '--rg': bodyGapCss,
    '--fc-rich-list-top': listBadgeBlockStart,
    '--fc-rich-list-pad': `${LIST_ROW_PAD_EM}em`,
    '--fc-rich-chk-top': listChkTop,
    '--fc-rich-h1-size': `${layout.bodyFontSize + HEADING_SIZE_OFFSETS[0]}px`,
    '--fc-rich-h2-size': `${layout.bodyFontSize + HEADING_SIZE_OFFSETS[1]}px`,
    '--fc-rich-h3-size': `${layout.bodyFontSize + HEADING_SIZE_OFFSETS[2]}px`,
    '--hr': subtleLine,
    '--qa-q': `"${msg.qaQ}"`,
    '--qa-a': `"${msg.qaA}"`,
  }

  const bodyContainerStyle: CSSProperties = {
    ...FLEX_COL_STYLE,
    flex: layout.bodyFlex,
    minHeight: isVertical && !layout.isFixedH && blocks.length === 0 ? '160px' : 0,
    maxHeight: isVertical && !layout.isFixedH ? `${VERTICAL_AUTO_MAX_HEIGHT}px` : undefined,
    overflowX: canScrollBodyX ? 'auto' : 'hidden',
    overflowY: canScrollBodyY ? 'auto' : 'hidden',
    justifyContent: layout.justifyContent,
    alignItems: isVertical ? 'flex-start' : undefined,
    gap: bodyGapCss,
    fontFamily: fonts.body,
    fontSize: `${layout.bodyFontSize}px`,
    lineHeight: layout.showNoteHeader
      ? `${layout.noteRuleStep}px`
      : card.typography.lineHeight.toFixed(2),
    letterSpacing: `${card.typography.letterSpacing.toFixed(3)}em`,
    color: isCover ? palette.inkMuted : undefined,
    textAlign: isVertical ? 'left' : card.typography.align,
    writingMode: isVertical ? 'vertical-rl' : 'horizontal-tb',
    direction: isRtl ? 'rtl' : 'ltr',
    wordBreak: 'break-word',
    lineBreak: 'strict',
    overflowWrap: 'anywhere',
    borderBlockStart: isNote && isVertical ? `1px dashed ${subtleLine}` : undefined,
    paddingBlockStart: isNote && isVertical ? '10px' : undefined,
    backgroundImage: layout.showNoteHeader
      ? `repeating-linear-gradient(to bottom, transparent 0, transparent ${layout.noteRuleStep - 1}px, ${noteRuleColor} ${layout.noteRuleStep - 1}px, ${noteRuleColor} ${layout.noteRuleStep}px)`
      : undefined,
    backgroundPosition: layout.showNoteHeader ? '0 -2px' : undefined,
    cursor: canEditBody ? 'text' : undefined,
  }

  const richEditProps = canEditBody
    ? {
        ref: edit.attachRichBodyRef,
        contentEditable: true as const,
        suppressContentEditableWarning: true,
        role: 'textbox',
        'aria-multiline': true,
        'aria-label': edit.placeholder ?? msg.contentPlaceholder,
        'data-placeholder': edit.placeholder ?? msg.contentPlaceholder,
        'data-fc-inline-body-editor': '',
        'data-fc-editing': edit.isBodyEditing ? 'true' : undefined,
        'data-fc-scroll-x': canScrollBodyX ? 'true' : undefined,
        onMouseDown: (e: MouseEvent<HTMLDivElement>) => {
          if (edit.isBodyEditing && isTaskCheckboxHit(e)) e.preventDefault()
        },
        onClick: (e: MouseEvent<HTMLDivElement>) => {
          const taskLi = isTaskCheckboxHit(e)
          if (taskLi) {
            e.preventDefault()
            taskLi.dataset.checked = taskLi.dataset.checked === 'true' ? 'false' : 'true'
            if (!edit.isBodyEditing) {
              e.currentTarget.focus()
              edit.setLocalEdit(true)
            }
            flushRichInput(false)
            return
          }
          if (!edit.isBodyEditing) {
            edit.setLocalEdit(true)
            notifyFormat(e.currentTarget)
          }
        },
        onFocus: (e: React.FocusEvent<HTMLDivElement>) => {
          if (
            !edit.isBodyEditing &&
            richSyncKey &&
            e.currentTarget.dataset.fcRichKey !== richSyncKey
          ) {
            syncRichDom(e.currentTarget)
          }
          edit.setLocalEdit(true)
          notifyFormat(e.currentTarget)
        },
        onBlur: (e: React.FocusEvent<HTMLDivElement>) => {
          const el = e.currentTarget
          const wasComposing = composingRef.current
          composingRef.current = false
          const curMd = serializeRichBodyToMarkdown(el)
          const syncedMd = el.dataset.fcSyncedMd ?? ''
          if (wasComposing || curMd !== syncedMd) flushRichInput()
          const afterMd = serializeRichBodyToMarkdown(el)
          if (
            (afterMd === pageMarkdown ||
              (el.dataset.fcRichKey === richSyncKey && afterMd === el.dataset.fcCanonMd)) &&
            hasGhostRichNodes(el, blocks.length === 0)
          ) {
            syncRichDom(el)
          }
          edit.setLocalEdit(false)
        },
        onCompositionStart: (e: React.CompositionEvent<HTMLDivElement>) => {
          composingRef.current = true
          e.currentTarget.removeAttribute('data-fc-empty')
        },
        onCompositionEnd: () => {
          composingRef.current = false
          flushRichInput()
        },
        onInput: () => {
          if (!composingRef.current) flushRichInput()
        },
        onKeyUp: (e: React.KeyboardEvent<HTMLDivElement>) => {
          if (!composingRef.current) notifyFormat(e.currentTarget)
        },
        onMouseUp: (e: MouseEvent<HTMLDivElement>) => notifyFormat(e.currentTarget),
        onKeyDown: (e: React.KeyboardEvent<HTMLDivElement>) => {
          if (isImeEvent(e.nativeEvent, composingRef.current)) {
            if (e.key === 'Escape') e.stopPropagation()
            return
          }
          if (e.key === 'Escape') {
            e.preventDefault()
            e.currentTarget.blur()
            return
          }
          if (edit.onSplitPageAtCaret && matchRichFormatShortcut(e.nativeEvent) === 'pageBreak') {
            e.preventDefault()
            edit.onSplitPageAtCaret()
            return
          }
          if (handleRichEditorKeyDown(e.currentTarget, e.nativeEvent, richRenderOpts)) {
            flushRichInput(false, false)
          }
        },
        onPaste: (e: React.ClipboardEvent<HTMLDivElement>) => {
          if (tryPasteClipboardImages(e, edit.onPasteImageFiles)) return
          e.preventDefault()
          const text = e.clipboardData.getData('text/plain')
          if (!text) return
          if (!edit.isBodyEditing) edit.setLocalEdit(true)
          const el = e.currentTarget
          const splitChunks = edit.onAppendPastedPages ? splitMarkdownByExplicitBreaks(text) : null
          const pastedPages = splitChunks && splitChunks.length > 1 ? splitChunks : null
          if (pastedPages) {
            const sel = getSelectionInside(el)
            if (!sel) {
              setCaretAtRichEdge(el, false)
            } else {
              const range = sel.getRangeAt(0)
              if (!range.collapsed) {
                range.deleteContents()
                range.collapse(true)
              }
            }
            const firstChunk = pastedPages[0] ?? ''
            if (firstChunk) insertPlainTextAsRichBlocks(el, firstChunk, richRenderOpts)
            const { beforeMarkdown, afterMarkdown } = splitRichBodyAtCaret(el)
            syncRichBodyBlocks(el, parseVisibleBlocks(beforeMarkdown), richRenderOpts, richSyncKey)
            const middle = pastedPages.slice(1, -1)
            const lastChunk = pastedPages[pastedPages.length - 1] ?? ''
            const tail = [lastChunk, afterMarkdown].filter((s) => s.length > 0).join('\n\n')
            edit.onAppendPastedPages!(beforeMarkdown, [...middle, tail])
            return
          }
          if (insertPlainTextAsRichBlocks(el, text, richRenderOpts)) {
            flushRichInput(false)
          }
        },
      }
    : undefined

  return (
    <div style={{ ...FLEX_COL_STYLE, position: 'relative', flex: layout.bodyFlex, minHeight: 0 }}>
      <div
        data-fc-card-body=""
        className={canScrollBodyY || canScrollBodyX ? css.bS : undefined}
        style={bodyContainerStyle}
      >
        {canEditBody || blocks.length > 0 ? (
          <div
            style={{
              position: 'relative',
              inlineSize: '100%',
              ...(isVertical
                ? canScrollBodyX
                  ? { minWidth: 0 }
                  : { maxWidth: '100%', minWidth: 0 }
                : undefined),
            }}
          >
            {layout.showQaFallbackQ ? (
              <span
                data-fc-qa-q=""
                aria-hidden="true"
                style={{
                  ...makeQBadgeStyle(palette.accent, fonts.title, '3px'),
                  position: 'absolute',
                  insetInlineStart: 0,
                  insetBlockStart: 0,
                  pointerEvents: 'none',
                }}
              >
                {msg.qaQ}
              </span>
            ) : null}
            <div
              data-fc-rich-body=""
              data-fc-rich-template={template}
              data-fc-dir={isVertical ? 'vertical' : undefined}
              data-fc-qa-a={layout.showQaAnswerBar ? '' : undefined}
              data-fc-qa-fallback-q={layout.showQaFallbackQ ? 'true' : undefined}
              className={css.richBody}
              style={richBodyStyle}
              {...richEditProps}
            >
              {canEditBody ? null : renderStaticBlocks(blocks)}
            </div>
          </div>
        ) : null}
      </div>

      {edit.editable && !edit.isBodyEditing && layout.hasOverflow ? (
        <div
          data-fc-overflow-mask=""
          data-dark={isDarkTone ? 'true' : undefined}
          style={
            layout.overflowMaskStop
              ? {
                  background: `linear-gradient(to bottom, transparent, ${layout.overflowMaskStop})`,
                }
              : undefined
          }
        >
          {edit.onEnablePaginate ? (
            <button
              type="button"
              data-fc-overflow-split=""
              style={{ background: palette.accent, color: qBadgeFg }}
              onClick={edit.onEnablePaginate}
            >
              {msg.overflowSplitBtn}
            </button>
          ) : null}
        </div>
      ) : edit.editable && !edit.isBodyEditing && !layout.hasOverflow && page.singleBlockClipped ? (
        <div data-fc-overflow-hint="" data-vertical={isVertical ? 'true' : undefined}>
          {isVertical || !layout.isFixedH ? msg.overflowClipHintSplit : msg.overflowClipHint}
        </div>
      ) : null}
    </div>
  )
}
