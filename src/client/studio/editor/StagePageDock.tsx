import {
  IconChevronLeftOutlineRegular,
  IconChevronRightOutlineRegular,
  IconCopyOutlineRegular,
  IconPlusOutlineRegular,
  IconTrashOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { ReactNode } from 'react'
import type { CardPage } from '../../../shared/paginator.ts'
import { MAX_CARD_PAGES } from '../../../shared/schema.ts'
import { useCardMessages } from '../../i18n.ts'
import css from '../Studio.module.css'
import { dshPath, dshSvg, smBtn } from '../ui-kit.tsx'
import type { GalleryLayoutMetrics } from './StageGallery.tsx'

const ICON_PLUS_14 = <IconPlusOutlineRegular size={14} />
const UNDO_ICON_D = 'M3.5 6H9.75a3.5 3.5 0 1 1 0 7H7M6 3.5L3.5 6L6 8.5'

function dockBtn(
  attr: string,
  label: string,
  icon: ReactNode,
  onClick: () => void,
  disabled = false,
  title = label,
) {
  return (
    <button
      type="button"
      className={css.pN}
      {...{ [attr]: '' }}
      aria-label={label}
      title={title}
      disabled={disabled}
      onClick={onClick}
    >
      {icon}
    </button>
  )
}

interface StagePageDockProps {
  readonly pages: readonly CardPage[]
  readonly safePageIdx: number
  readonly isGalleryOpen: boolean
  readonly canUndo: boolean
  readonly canRedo: boolean
  readonly isMac: boolean
  readonly stageSizeTagLabel: string
  readonly zoomPct: number
  readonly galleryLayout: GalleryLayoutMetrics
  readonly onUndo: () => void
  readonly onRedo: () => void
  readonly onGoToPage: (idx: number) => void
  readonly onAddPage: () => void
  readonly onDuplicatePage: () => void
  readonly onDeletePage: () => void
  readonly onToggleGallery: () => void
  readonly onClickSizeChip: () => void
  readonly onChangeZoomPct: (updater: number | ((prev: number) => number)) => void
}

export function StagePageDock({
  pages,
  safePageIdx,
  isGalleryOpen,
  canUndo,
  canRedo,
  isMac,
  stageSizeTagLabel,
  zoomPct,
  galleryLayout,
  onUndo,
  onRedo,
  onGoToPage,
  onAddPage,
  onDuplicatePage,
  onDeletePage,
  onToggleGallery,
  onClickSizeChip,
  onChangeZoomPct,
}: StagePageDockProps) {
  const msg = useCardMessages()
  const pageCount = pages.length
  const atPageLimit = pageCount >= MAX_CARD_PAGES
  const modKey = isMac ? '⌘' : 'Ctrl+'
  const galleryLabel = isGalleryOpen ? msg.singlePageViewBtn : msg.multiPageGridCount(pageCount)
  const displayZoomPct = isGalleryOpen
    ? Math.round((galleryLayout.scale / galleryLayout.baseScale) * 100)
    : zoomPct
  const zoomOutDisabled =
    zoomPct <= 70 || (isGalleryOpen && galleryLayout.scale <= galleryLayout.minScale + 0.005)
  const zoomInDisabled =
    zoomPct >= 130 || (isGalleryOpen && galleryLayout.scale >= galleryLayout.maxScale - 0.005)

  const stepZoom = (dir: -1 | 1) =>
    onChangeZoomPct((z) =>
      Math.max(
        70,
        Math.min(
          130,
          isGalleryOpen
            ? (dir < 0 ? Math.min : Math.max)(
                z + dir * 10,
                (dir < 0
                  ? Math.floor((displayZoomPct - 1) / 10)
                  : Math.ceil((displayZoomPct + 1) / 10)) * 10,
              )
            : z + dir * 10,
        ),
      ),
    )

  return (
    <div className={css.stageFooter}>
      <div className={css.sCr}>
        {smBtn('ghost', css.iB, null, onUndo, {
          'aria-label': msg.undo,
          title: `${msg.undo} (${modKey}Z)`,
          disabled: !canUndo,
          icon: dshPath(14, UNDO_ICON_D),
          onMouseDown: (e) => e.preventDefault(),
        })}
        {smBtn('ghost', css.iB, null, onRedo, {
          'aria-label': msg.redo,
          title: `${msg.redo} (${isMac ? '⌘⇧Z' : 'Ctrl+Shift+Z'})`,
          disabled: !canRedo,
          icon: dshPath(14, UNDO_ICON_D, true),
          onMouseDown: (e) => e.preventDefault(),
        })}
      </div>

      <div data-fc-page-dock="">
        {pageCount > 1 ? (
          <div>
            {dockBtn(
              'data-fc-footer-prev',
              msg.prevPage,
              <IconChevronLeftOutlineRegular size={14} />,
              () => onGoToPage(safePageIdx - 1),
              safePageIdx === 0,
            )}
            {pageCount <= 6 ? (
              <div>
                {pages.map((pg, idx) => (
                  <button
                    key={pg.id}
                    type="button"
                    aria-label={msg.pageNth(pg.pageNumber)}
                    aria-current={idx === safePageIdx ? 'page' : undefined}
                    className={css.pNm}
                    onClick={() => onGoToPage(idx)}
                  >
                    {pg.pageNumber}
                  </button>
                ))}
              </div>
            ) : null}
            <span className={css.pCo} data-all={pageCount > 6 ? '' : undefined}>
              {safePageIdx + 1} / {pageCount}
            </span>
            {dockBtn(
              'data-fc-footer-next',
              msg.nextPage,
              <IconChevronRightOutlineRegular size={14} />,
              () => onGoToPage(safePageIdx + 1),
              safePageIdx >= pageCount - 1,
            )}
            {dockBtn(
              'data-fc-add-page',
              msg.addPage,
              ICON_PLUS_14,
              onAddPage,
              atPageLimit,
              msg.addPageTip,
            )}
            <span aria-hidden="true" />
            {dockBtn(
              'data-fc-dup-page',
              msg.duplicatePage,
              <IconCopyOutlineRegular size={14} />,
              onDuplicatePage,
              atPageLimit,
            )}
            {dockBtn(
              'data-fc-del-page',
              msg.deletePage,
              <IconTrashOutlineRegular size={14} />,
              onDeletePage,
            )}
            <span aria-hidden="true" />
            {smBtn(
              'outline',
              `${css.aB}${isGalleryOpen ? ` ${css.toggleBtnActive}` : ''}`,
              <span>{galleryLabel}</span>,
              onToggleGallery,
              {
                icon: dshSvg(
                  14,
                  [2.25, 9.75].flatMap((y) =>
                    [2.25, 9.75].map((x) => (
                      <rect key={`${x}-${y}`} x={x} y={y} width={4} height={4} rx={1} />
                    )),
                  ),
                ),
                'data-fc-gallery-toggle': '',
                'aria-label': galleryLabel,
                title: galleryLabel,
                'aria-pressed': isGalleryOpen,
              },
            )}
          </div>
        ) : (
          <div>
            <span className={css.pNm} aria-current="page">
              1
            </span>
            <button
              type="button"
              className={css.pageAddPillBtn}
              data-fc-add-page=""
              aria-label={msg.addPage}
              title={msg.addPageTip}
              onClick={onAddPage}
            >
              {ICON_PLUS_14}
              <span>{msg.addPage}</span>
            </button>
            <span aria-hidden="true" />
            <button
              type="button"
              className={css.stageSizeChip}
              data-fc-size-chip=""
              title={msg.sizeLabel}
              onClick={onClickSizeChip}
            >
              {stageSizeTagLabel}
            </button>
          </div>
        )}
      </div>

      <div className={css.sCr}>
        <div>
          <button
            type="button"
            aria-label={msg.zoomOutLabel}
            title={msg.zoomOutLabel}
            disabled={zoomOutDisabled}
            onClick={() => stepZoom(-1)}
          >
            {dshPath(12, 'M2 8H14')}
          </button>
          <button type="button" onClick={() => onChangeZoomPct(100)} title={msg.zoomFitLabel}>
            {displayZoomPct}%
          </button>
          <button
            type="button"
            aria-label={msg.zoomInLabel}
            title={msg.zoomInLabel}
            disabled={zoomInDisabled}
            onClick={() => stepZoom(1)}
          >
            <IconPlusOutlineRegular size={12} />
          </button>
        </div>
      </div>
    </div>
  )
}
