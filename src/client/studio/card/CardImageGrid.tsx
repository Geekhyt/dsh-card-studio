import {
  IconChevronUpOutlineRegular,
  IconDragHandleOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives'
import { type MouseEvent, useRef, useState } from 'react'
import { appendWorkspaceQuery } from '../../../shared/constants.ts'
import { resolveImageGridLayout } from '../../../shared/image-layout.ts'
import type { CardElements, CardImageItem } from '../../../shared/schema.ts'
import { useCardMessages } from '../../i18n.ts'
import { ICON_CHEVRON_DOWN_12, ICON_CLOSE_11, useReorderDrag } from '../ui-kit.tsx'
import { toneRgba } from './CardFooter.tsx'

const clampPct = (v: number): number => Math.max(0, Math.min(100, Math.round(v)))

function releaseCapture(el: Element, pointerId: number): void {
  if (el.hasPointerCapture?.(pointerId)) {
    el.releasePointerCapture(pointerId)
  }
}

interface CardImageGridProps {
  readonly images: readonly CardImageItem[]
  readonly elements: CardElements
  readonly contentWidth: number
  readonly maxAutoBandHeight?: number
  readonly isDarkTone: boolean
  readonly scale: number
  readonly editable: boolean
  readonly workspaceDir?: string
  readonly onUpdateImageElements?: (patch: Partial<CardElements>, coalesceKey?: string) => void
  readonly onUpdateImageItem?: (
    id: string,
    patch: Partial<CardImageItem>,
    coalesceKey?: string,
  ) => void
  readonly onReorderImages?: (fromIndex: number, toIndex: number) => void
  readonly onRemoveImage?: (id: string) => void
}

export function CardImageGrid({
  images,
  elements,
  contentWidth,
  maxAutoBandHeight,
  isDarkTone,
  scale,
  editable,
  workspaceDir,
  onUpdateImageElements,
  onUpdateImageItem,
  onReorderImages,
  onRemoveImage,
}: CardImageGridProps) {
  const msg = useCardMessages()
  const [panningId, setPanningId] = useState<string | null>(null)
  const panRef = useRef<{
    readonly id: string
    readonly startX: number
    readonly startY: number
    readonly baseX: number
    readonly baseY: number
    readonly w: number
    readonly h: number
  } | null>(null)
  const resizeRef = useRef<{
    readonly startY: number
    readonly startHeight: number
    readonly rows: number
  } | null>(null)

  const visibleImages = images.slice(0, 9)
  const canDragReorder = editable && visibleImages.length > 1 && Boolean(onReorderImages)
  const imgDragProps = useReorderDrag('application/x-fc-img-idx', canDragReorder, (from, to) =>
    onReorderImages?.(from, to),
  )
  if (visibleImages.length === 0) return null

  const layout = resolveImageGridLayout(
    elements,
    visibleImages.length,
    contentWidth,
    maxAutoBandHeight,
  )
  const isSingleAuto =
    visibleImages.length === 1 &&
    (elements.imageAspect ?? 'auto') === 'auto' &&
    elements.imageHeight == null
  const singleMaxH = maxAutoBandHeight ?? 280
  const autoMaxH = isSingleAuto ? `${singleMaxH}px` : undefined
  const safeScale = Math.max(0.2, scale)
  const frameBg =
    layout.fit === 'contain' ? toneRgba(isDarkTone, 0.06, 0.05) : 'rgba(128,128,128,0.12)'
  const onPan = editable && layout.fit === 'cover' ? onUpdateImageItem : undefined
  const endPan = () => {
    panRef.current = null
    setPanningId(null)
  }

  return (
    <div
      data-fc-image-grid=""
      style={{
        position: 'relative',
        width: `${layout.scalePct}%`,
        margin: layout.scalePct < 100 ? '0 auto' : undefined,
        flexShrink: 0,
      }}
    >
      {editable && onUpdateImageElements ? (
        <div data-fc-image-toolbar="">
          <button
            type="button"
            data-fc-img-pos-toggle=""
            onClick={(e) => {
              e.stopPropagation()
              onUpdateImageElements({
                imagePosition: elements.imagePosition === 'top' ? 'bottom' : 'top',
              })
            }}
          >
            {elements.imagePosition === 'top' ? (
              ICON_CHEVRON_DOWN_12
            ) : (
              <IconChevronUpOutlineRegular size={12} />
            )}
            <span>{elements.imagePosition === 'top' ? msg.imgMoveBottom : msg.imgMoveTop}</span>
          </button>
          <button
            type="button"
            data-fc-img-fit-toggle=""
            onClick={(e) => {
              e.stopPropagation()
              onUpdateImageElements({
                imageFit: layout.fit === 'cover' ? 'contain' : 'cover',
              })
            }}
          >
            {layout.fit === 'cover' ? msg.imgFitContain : msg.imgFitCover}
          </button>
          {elements.imageHeight != null ? (
            <button
              type="button"
              data-fc-img-reset-h=""
              onClick={(e) => {
                e.stopPropagation()
                onUpdateImageElements({ imageHeight: null })
              }}
            >
              {msg.imgResetSize}
            </button>
          ) : null}
        </div>
      ) : null}

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: `repeat(${layout.cols}, minmax(0, 1fr))`,
          gap: `${layout.gapPx}px`,
        }}
      >
        {visibleImages.map((img, idx) => {
          const drag = canDragReorder ? imgDragProps(idx) : null
          const isDragOver = drag?.['data-drag-over'] !== undefined
          const isPanning = panningId === img.id
          return (
            <div
              key={img.id}
              data-fc-card-img={img.id}
              onDragOver={drag?.onDragOver}
              onDrop={drag?.onDrop}
              {...(onPan
                ? {
                    title: msg.imgPanHint,
                    onDoubleClick: (e: MouseEvent) => {
                      e.stopPropagation()
                      onPan(img.id, { posX: 50, posY: 50 })
                    },
                    onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => {
                      if (e.button !== 0) return
                      const target = e.target instanceof Element ? e.target : null
                      if (target?.closest('button,[data-fc-img-grip]')) {
                        return
                      }
                      const rect = e.currentTarget.getBoundingClientRect()
                      panRef.current = {
                        id: img.id,
                        startX: e.clientX,
                        startY: e.clientY,
                        baseX: img.posX ?? 50,
                        baseY: img.posY ?? 50,
                        w: Math.max(40, rect.width / safeScale),
                        h: Math.max(40, rect.height / safeScale),
                      }
                      setPanningId(img.id)
                      e.currentTarget.setPointerCapture?.(e.pointerId)
                    },
                    onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => {
                      const state = panRef.current
                      if (!state || state.id !== img.id) return
                      const dx = (e.clientX - state.startX) / safeScale
                      const dy = (e.clientY - state.startY) / safeScale
                      const nextX = clampPct(state.baseX - (dx / state.w) * 100)
                      const nextY = clampPct(state.baseY - (dy / state.h) * 100)
                      onPan(img.id, { posX: nextX, posY: nextY }, `img-pan:${img.id}`)
                    },
                    onPointerUp: (e: React.PointerEvent<HTMLDivElement>) => {
                      if (panRef.current?.id === img.id) {
                        endPan()
                        releaseCapture(e.currentTarget, e.pointerId)
                      }
                    },
                    onPointerCancel: endPan,
                  }
                : undefined)}
              style={{
                position: 'relative',
                height: isSingleAuto ? 'auto' : `${layout.itemHeight}px`,
                maxHeight: autoMaxH,
                minHeight: isSingleAuto ? `${Math.min(56, singleMaxH)}px` : undefined,
                borderRadius: `${layout.radiusPx}px`,
                overflow: 'hidden',
                background: frameBg,
                cursor: onPan ? (isPanning ? 'grabbing' : 'grab') : undefined,
                outline: isDragOver ? '2px solid var(--fc)' : undefined,
                outlineOffset: isDragOver ? '-2px' : undefined,
                userSelect: editable ? 'none' : undefined,
                touchAction: onPan ? 'none' : undefined,
              }}
            >
              <img
                src={appendWorkspaceQuery(img.src, workspaceDir)}
                alt={img.alt ?? ''}
                draggable={false}
                style={{
                  width: '100%',
                  height: isSingleAuto ? 'auto' : '100%',
                  maxHeight: autoMaxH,
                  objectFit: layout.fit,
                  objectPosition: `${img.posX ?? 50}% ${img.posY ?? 50}%`,
                  display: 'block',
                  pointerEvents: 'none',
                }}
              />
              {drag ? (
                <div
                  draggable={drag.draggable}
                  data-fc-img-grip={idx}
                  onDragStart={(e) => {
                    e.stopPropagation()
                    drag.onDragStart(e)
                  }}
                  onDragEnd={drag.onDragEnd}
                >
                  <IconDragHandleOutlineRegular size={12} />
                </div>
              ) : null}
              {editable && onRemoveImage ? (
                <button
                  type="button"
                  data-fc-img-del={img.id}
                  aria-label={msg.deleteCard}
                  onClick={(e) => {
                    e.stopPropagation()
                    onRemoveImage(img.id)
                  }}
                >
                  {ICON_CLOSE_11}
                </button>
              ) : null}
            </div>
          )
        })}
      </div>

      {editable && onUpdateImageElements ? (
        <div
          data-fc-img-resize=""
          onDoubleClick={(e) => {
            e.stopPropagation()
            onUpdateImageElements({ imageHeight: null })
          }}
          onPointerDown={(e) => {
            if (e.button !== 0) return
            e.stopPropagation()
            const imgBox = e.currentTarget.parentElement?.querySelector('[data-fc-card-img]')
            const measuredH = imgBox
              ? Math.round(imgBox.getBoundingClientRect().height / safeScale)
              : 0
            resizeRef.current = {
              startY: e.clientY,
              startHeight: measuredH > 0 ? measuredH : layout.itemHeight,
              rows: layout.rows,
            }
            e.currentTarget.setPointerCapture?.(e.pointerId)
          }}
          onPointerMove={(e) => {
            const state = resizeRef.current
            if (!state) return
            const deltaY = (e.clientY - state.startY) / safeScale / Math.max(1, state.rows)
            const nextH = Math.max(60, Math.min(360, Math.round(state.startHeight + deltaY)))
            onUpdateImageElements({ imageHeight: nextH }, 'img-resize')
          }}
          onPointerUp={(e) => {
            if (resizeRef.current) {
              resizeRef.current = null
              releaseCapture(e.currentTarget, e.pointerId)
            }
          }}
          onPointerCancel={() => {
            resizeRef.current = null
          }}
        >
          <span />
        </div>
      ) : null}
    </div>
  )
}
