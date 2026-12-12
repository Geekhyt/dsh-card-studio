import {
  IconCopyOutlineRegular,
  IconPlusOutlineRegular,
  IconTrashOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives'
import { type ReactNode, type Ref, useRef } from 'react'
import { computeGalleryFitScale, type ResolvedCardCanvas } from '../../../shared/constants.ts'
import type { CardPage } from '../../../shared/paginator.ts'
import {
  type BrandProfile,
  type CardDocument,
  type CustomFontEntry,
  MAX_CARD_PAGES,
  type ThemeDefinition,
} from '../../../shared/schema.ts'
import { useElementLayoutHeight } from '../../dom-hooks.ts'
import { useCardMessages } from '../../i18n.ts'
import { CardRenderer } from '../CardRenderer.tsx'
import css from '../Studio.module.css'
import { useReorderDrag } from '../ui-kit.tsx'

export interface GalleryLayoutMetrics {
  readonly baseScale: number
  readonly minScale: number
  readonly maxScale: number
  readonly scale: number
  readonly cardW: number
  readonly cardH: number
}

export function computeGalleryLayout(
  canvas: ResolvedCardCanvas,
  stageWidth: number,
  stageHeight: number,
  pageCount: number,
  zoomPct: number,
): GalleryLayoutMetrics {
  const slotCount = pageCount < MAX_CARD_PAGES ? pageCount + 1 : pageCount
  const baseScale = computeGalleryFitScale(canvas, stageWidth, stageHeight, slotCount)
  const maxScale = Math.min(
    Math.max(0.32, Math.max(120, stageWidth - 56) / canvas.logicalWidth),
    1.05,
  )
  const minScale = Math.min(baseScale, 0.28)
  const scale = Number(
    Math.min(maxScale, Math.max(minScale, (baseScale * zoomPct) / 100)).toFixed(3),
  )
  const cardW = Math.round(canvas.logicalWidth * scale)
  const cardH = Math.round(
    (canvas.logicalHeight ?? Math.min(520, Math.round(canvas.logicalWidth * 1.333))) * scale,
  )
  return { baseScale, minScale, maxScale, scale, cardW, cardH }
}

function GalleryCardFrame({
  autoKey,
  width,
  height,
  scale,
  className,
  children,
}: {
  readonly autoKey: string
  readonly width: number
  readonly height: number
  readonly scale: number
  readonly className: string
  readonly children: (cardRef: Ref<HTMLDivElement>) => ReactNode
}) {
  const cardRef = useRef<HTMLDivElement | null>(null)
  const h = useElementLayoutHeight(cardRef, autoKey)
  const boxH = autoKey && h > 0 ? Math.min(height, Math.ceil(h * scale)) : height
  return (
    <div className={className} style={{ width: `${width}px`, height: `${boxH}px` }}>
      {children(cardRef)}
    </div>
  )
}

interface StageGalleryProps {
  readonly card: CardDocument
  readonly pages: readonly CardPage[]
  readonly safePageIdx: number
  readonly layout: GalleryLayoutMetrics
  readonly cardEnv: {
    readonly brand: BrandProfile
    readonly customThemes: readonly ThemeDefinition[]
    readonly customFonts: readonly CustomFontEntry[]
    readonly workspaceDir?: string
  }
  readonly onGoToPage: (idx: number) => void
  readonly onAddPage: () => void
  readonly onDuplicatePage: (idx: number) => void
  readonly onDeletePage: (idx: number) => void
  readonly onReorderPages: (fromIdx: number, toIdx: number) => void
}

export function StageGallery({
  card,
  pages,
  safePageIdx,
  layout,
  cardEnv,
  onGoToPage,
  onAddPage,
  onDuplicatePage,
  onDeletePage,
  onReorderPages,
}: StageGalleryProps) {
  const msg = useCardMessages()
  const atPageLimit = pages.length >= MAX_CARD_PAGES
  const isAutoHeight = card.size.preset === 'auto'
  const pageDragProps = useReorderDrag(
    'application/x-fc-page-idx',
    pages.length > 1,
    onReorderPages,
  )

  return (
    <>
      {pages.map((pg, idx) => (
        <div
          key={pg.id}
          data-fc-gallery-item={pg.pageNumber}
          {...pageDragProps(idx)}
          onClick={() => onGoToPage(idx)}
        >
          <GalleryCardFrame
            autoKey={isAutoHeight ? `${pg.id}:${card.id}` : ''}
            width={layout.cardW}
            height={layout.cardH}
            scale={layout.scale}
            className={`${css.cSw}${idx === safePageIdx ? ` ${css.cSs}` : ''}`}
          >
            {(cardRef) => (
              <>
                <CardRenderer
                  {...cardEnv}
                  card={card}
                  page={pg}
                  scale={layout.scale}
                  cardRef={cardRef}
                />
                <div>
                  <button
                    type="button"
                    data-fc-gallery-dup={pg.pageNumber}
                    aria-label={msg.duplicatePage}
                    title={msg.duplicatePage}
                    disabled={atPageLimit}
                    onClick={(e) => {
                      e.stopPropagation()
                      onDuplicatePage(idx)
                    }}
                  >
                    <IconCopyOutlineRegular size={12} />
                  </button>
                  <button
                    type="button"
                    data-fc-gallery-del={pg.pageNumber}
                    aria-label={msg.deletePage}
                    title={msg.deletePage}
                    onClick={(e) => {
                      e.stopPropagation()
                      onDeletePage(idx)
                    }}
                  >
                    <IconTrashOutlineRegular size={12} />
                  </button>
                </div>
              </>
            )}
          </GalleryCardFrame>
          <button
            type="button"
            data-fc-gallery-jump={pg.pageNumber}
            data-active={idx === safePageIdx ? '' : undefined}
            aria-label={msg.pageNth(pg.pageNumber)}
            onClick={(e) => {
              e.stopPropagation()
              onGoToPage(idx)
            }}
          >
            {msg.pageNth(pg.pageNumber)}
          </button>
        </div>
      ))}
      {!atPageLimit ? (
        <div>
          <button
            type="button"
            className={css.galleryAddTile}
            data-fc-gallery-add=""
            aria-label={msg.addPage}
            style={{ width: `${layout.cardW}px`, height: `${layout.cardH}px` }}
            onClick={onAddPage}
          >
            <IconPlusOutlineRegular size={20} />
            <span>{msg.addPage}</span>
          </button>
          <span aria-hidden="true">&nbsp;</span>
        </div>
      ) : null}
    </>
  )
}
