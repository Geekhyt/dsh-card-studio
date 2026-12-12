import { IconFlatListOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ReactNode } from 'react'
import { MAX_CARD_PAGES } from '../../../shared/schema.ts'
import { useCardMessages } from '../../i18n.ts'
import { formatShortcutLabel, type RichFormatAction, type RichFormatState } from '../rich-editor.ts'
import css from '../Studio.module.css'
import { dshPath, dshSvg, quoteIcon } from '../ui-kit.tsx'

const ICON_HEADING = dshPath(14, 'M4 3v10M12 3v10M4 8h8')
const ICON_BOLD = dshPath(14, 'M4.5 3H9a2.5 2.5 0 0 1 0 5H4.5V3Zm0 5H9.5a2.5 2.5 0 0 1 0 5H4.5V8Z')
const ICON_ITALIC = dshPath(14, 'M6.5 3h5M4.5 13h5M9 3L7 13')
const ICON_QUOTE = quoteIcon(14)
const ICON_LIST = <IconFlatListOutlineRegular size={14} />
const ICON_PAGE_BREAK = dshPath(
  14,
  'M3.5 1.5v3a1 1 0 0 0 1 1h7a1 1 0 0 0 1-1v-3M1.75 8h2.5M6.75 8h2.5M11.75 8h2.5M3.5 14.5v-3a1 1 0 0 1 1-1h7a1 1 0 0 1 1 1v3',
)

interface StageFormatBarProps {
  readonly bodyEditing: boolean
  readonly pageCount: number
  readonly safePageIdx: number
  readonly isMac: boolean
  readonly richFormatState: RichFormatState
  readonly highlightBarColor: string
  readonly onApplyFormat: (action: RichFormatAction) => void
}

export function StageFormatBar({
  bodyEditing,
  pageCount,
  safePageIdx,
  isMac,
  richFormatState,
  highlightBarColor,
  onApplyFormat,
}: StageFormatBarProps) {
  const msg = useCardMessages()

  const items: readonly (readonly [
    RichFormatAction,
    string,
    string,
    boolean,
    ReactNode,
    boolean?,
  ])[] = [
    [
      'heading',
      msg.fmtHeading,
      msg.fmtHeadingTip,
      richFormatState.block === 'heading',
      ICON_HEADING,
    ],
    ['bold', msg.fmtBold, msg.fmtBoldTip, richFormatState.bold, ICON_BOLD],
    ['italic', msg.fmtItalic, msg.fmtItalicTip, richFormatState.italic, ICON_ITALIC],
    [
      'highlight',
      msg.fmtHighlight,
      msg.fmtHighlightTip,
      richFormatState.highlight,
      dshSvg(
        14,
        <>
          <path d="M4.75 10.25L8 2.5l3.25 7.75M5.85 7.75h4.3" />
          <rect
            x="2.25"
            y="12.25"
            width="11.5"
            height="2"
            rx="0.75"
            fill={highlightBarColor}
            stroke="none"
            data-fc-hl-bar=""
          />
        </>,
      ),
    ],
    ['quote', msg.fmtQuote, msg.fmtQuoteTip, richFormatState.block === 'blockquote', ICON_QUOTE],
    ['list', msg.fmtList, msg.fmtListTip, richFormatState.block === 'list', ICON_LIST],
    [
      'pageBreak',
      msg.fmtPageBreak,
      msg.fmtPageBreakTip,
      false,
      ICON_PAGE_BREAK,
      pageCount >= MAX_CARD_PAGES,
    ],
  ]

  return (
    <div data-fc-format-bar="" data-fc-editing={bodyEditing ? 'true' : 'false'}>
      <div>
        {items.map(([action, label, tip, activeOn, glyph, disabled]) => (
          <button
            key={action}
            type="button"
            title={`${tip} (${formatShortcutLabel(action, isMac)})`}
            aria-label={label}
            aria-pressed={bodyEditing && activeOn}
            disabled={disabled}
            className={css.formatBarBtn}
            data-fc-fmt={action}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onApplyFormat(action)}
          >
            {glyph}
            <span>{label}</span>
          </button>
        ))}
      </div>
      <div>
        {bodyEditing && pageCount > 1 ? (
          <span data-fc-editing-page="">{msg.pageNth(safePageIdx + 1)}</span>
        ) : null}
      </div>
    </div>
  )
}
