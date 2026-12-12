import {
  IconCheckOutlineRegular,
  IconChevronLeftOutlineRegular,
  IconChevronRightOutlineRegular,
  IconCopyOutlineRegular,
  IconDownloadOutlineRegular,
  IconPanelLeftOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives'
import { useCardMessages } from '../../i18n.ts'
import css from '../Studio.module.css'
import { dshSvg, smBtn } from '../ui-kit.tsx'
import type { InspectorLayout, StageToastState } from './editor-helpers.ts'

const ICON_CHECK_13 = <IconCheckOutlineRegular size={13} />

interface ExportActionProps {
  readonly isCopied: boolean
  readonly exporting: boolean
  readonly pageCount: number
  readonly safePageIdx: number
  readonly isMac: boolean
  readonly modKey: string
  readonly onCopy: () => void
  readonly onOpenExport: () => void
}

export function ExportActionButtons({
  compact,
  isCopied,
  exporting,
  pageCount,
  safePageIdx,
  isMac,
  modKey,
  onCopy,
  onOpenExport,
}: ExportActionProps & { readonly compact: boolean }) {
  const msg = useCardMessages()
  const exportLabel = msg.exportPages(pageCount)
  return (
    <>
      {smBtn(
        'outline',
        compact ? css.headerActionBtn : `${css.aB} ${css.f1}`,
        isCopied ? msg.exportCopiedShort : msg.exportCopy,
        onCopy,
        {
          icon: isCopied ? ICON_CHECK_13 : <IconCopyOutlineRegular size={13} />,
          disabled: exporting,
          'data-fc-copy-btn': '',
          title: `${msg.exportCopy}${pageCount > 1 ? ` · ${msg.pageNth(safePageIdx + 1)}` : ''} (${isMac ? '⌘⇧C' : 'Ctrl+Shift+C'})`,
        },
      )}
      {smBtn(
        'primary',
        compact ? css.headerActionBtn : css.aB,
        <span>{exportLabel}</span>,
        onOpenExport,
        {
          icon: <IconDownloadOutlineRegular size={13} />,
          'data-fc-open-export': '',
          title: `${exportLabel} (${modKey}E)`,
        },
      )}
    </>
  )
}

export function EditorTopBarTrailing({
  isNarrow,
  inspLayout,
  exportActions,
  onToggleSide,
  onToggleCollapsed,
}: {
  readonly isNarrow: boolean
  readonly inspLayout: InspectorLayout
  readonly exportActions: ExportActionProps
  readonly onToggleSide: () => void
  readonly onToggleCollapsed: () => void
}) {
  const msg = useCardMessages()
  const panelToggleTip = `${inspLayout.collapsed ? msg.panelExpand : msg.panelCollapse} (${exportActions.modKey}\\)`
  const panelSideTip = inspLayout.side === 'left' ? msg.panelDockRight : msg.panelDockLeft

  return (
    <>
      {inspLayout.collapsed ? <ExportActionButtons compact={true} {...exportActions} /> : null}
      {!isNarrow && !inspLayout.collapsed
        ? smBtn(
            'ghost',
            `${css.tbI}${inspLayout.side === 'left' ? ` ${css.iconFlipX}` : ''}`,
            null,
            onToggleSide,
            {
              'data-fc-inspector-side': '',
              'aria-label': panelSideTip,
              title: panelSideTip,
              icon: dshSvg(
                16,
                <>
                  <rect x="1.5" y="1.5" width="13" height="13" rx="1" />
                  <path d="M4.5 4.5v7M11.5 8H6.75M8.75 6L6.75 8L8.75 10" />
                </>,
              ),
            },
          )
        : null}
      {smBtn(
        'ghost',
        `${css.tbI}${!isNarrow && inspLayout.side === 'right' ? ` ${css.iconFlipX}` : ''}`,
        null,
        onToggleCollapsed,
        {
          'data-fc-inspector-toggle': '',
          'aria-expanded': !inspLayout.collapsed,
          'aria-label': panelToggleTip,
          title: panelToggleTip,
          icon: <IconPanelLeftOutlineRegular size={16} />,
        },
      )}
    </>
  )
}

export function StageDropOverlay({ zone }: { readonly zone: 'top' | 'bottom' | null }) {
  const msg = useCardMessages()
  if (zone === null) return null
  return (
    <div data-fc-stage-drop="">
      {(
        [
          ['top', msg.imgDropTop],
          ['bottom', msg.imgDropBottom],
        ] as const
      ).map(([itemZone, label]) => (
        <div key={itemZone} data-active={zone === itemZone ? '' : undefined}>
          <span>{label}</span>
        </div>
      ))}
    </div>
  )
}

export function StageCarouselArrows({
  pageCount,
  safePageIdx,
  bodyEditing,
  onGoToPage,
}: {
  readonly pageCount: number
  readonly safePageIdx: number
  readonly bodyEditing: boolean
  readonly onGoToPage: (idx: number) => void
}) {
  const msg = useCardMessages()
  return (
    <>
      <button
        type="button"
        className={css.stageNavBtn}
        data-muted={bodyEditing ? '' : undefined}
        data-fc-page-prev=""
        aria-label={msg.prevPage}
        title={msg.prevPage}
        disabled={safePageIdx === 0}
        onClick={() => onGoToPage(safePageIdx - 1)}
      >
        <IconChevronLeftOutlineRegular size={16} />
      </button>
      <button
        type="button"
        className={css.stageNavBtn}
        data-muted={bodyEditing ? '' : undefined}
        data-fc-page-next=""
        aria-label={msg.nextPage}
        title={msg.nextPage}
        disabled={safePageIdx >= pageCount - 1}
        onClick={() => onGoToPage(safePageIdx + 1)}
      >
        <IconChevronRightOutlineRegular size={16} />
      </button>
    </>
  )
}

export function StageToast({
  toast,
  onUndo,
}: {
  readonly toast: StageToastState | null
  readonly onUndo: () => void
}) {
  const msg = useCardMessages()
  if (!toast) return null
  return (
    <div
      role="status"
      data-fc-stage-toast=""
      data-error={toast.ok ? undefined : ''}
      data-interactive={toast.undo ? '' : undefined}
    >
      <span>{toast.text}</span>
      {toast.undo ? (
        <button type="button" data-fc-toast-undo="" onClick={onUndo}>
          {msg.undo}
        </button>
      ) : null}
    </div>
  )
}
