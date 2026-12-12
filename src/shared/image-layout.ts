import type { CardElements } from './schema.ts'

export interface ResolvedImageGridLayout {
  readonly cols: number
  readonly rows: number
  readonly gapPx: number
  readonly radiusPx: number
  readonly scalePct: number
  readonly itemHeight: number
  readonly fit: 'cover' | 'contain'
  readonly totalHeight: number
}

export function resolveImageGridLayout(
  elements: CardElements,
  imageCount: number,
  contentWidth: number,
  maxAutoBandHeight?: number,
): ResolvedImageGridLayout {
  const count = Math.max(0, Math.min(9, imageCount))
  const gapPx = elements.imageGap === 'compact' ? 4 : elements.imageGap === 'spacious' ? 10 : 6
  const radiusPx =
    elements.imageRadius === 'compact' ? 4 : elements.imageRadius === 'spacious' ? 16 : 10
  const scalePct =
    typeof elements.imageScale === 'number' && Number.isFinite(elements.imageScale)
      ? Math.max(40, Math.min(100, Math.round(elements.imageScale)))
      : 100
  const fit = elements.imageFit === 'contain' ? 'contain' : 'cover'

  if (count === 0) {
    return {
      cols: 1,
      rows: 0,
      gapPx,
      radiusPx,
      scalePct,
      itemHeight: 0,
      fit,
      totalHeight: 0,
    }
  }

  const explicitCols = elements.imageCols
  const cols =
    explicitCols === 1 || explicitCols === 2 || explicitCols === 3
      ? Math.min(count, explicitCols)
      : count === 1
        ? 1
        : count === 2 || count === 4
          ? 2
          : 3

  const gridWidth = Math.max(96, (contentWidth * scalePct) / 100)
  const cellWidth = Math.max(48, (gridWidth - gapPx * (cols - 1)) / cols)

  let itemHeight: number
  const hasExplicitHeight =
    typeof elements.imageHeight === 'number' && Number.isFinite(elements.imageHeight)
  if (hasExplicitHeight) {
    itemHeight = Math.max(60, Math.min(360, Math.round(elements.imageHeight!)))
  } else {
    switch (elements.imageAspect) {
      case '16:9':
        itemHeight = Math.round(cellWidth * (9 / 16))
        break
      case '4:3':
        itemHeight = Math.round(cellWidth * (3 / 4))
        break
      case '1:1':
        itemHeight = Math.round(cellWidth)
        break
      case '3:4':
        itemHeight = Math.round(cellWidth * (4 / 3))
        break
      default:
        itemHeight =
          count === 1
            ? Math.round(Math.min(260, Math.max(112, cellWidth * 0.75)))
            : count <= 3
              ? Math.round(Math.min(140, Math.max(78, cellWidth * 0.72)))
              : Math.round(Math.min(110, Math.max(62, cellWidth * 0.72)))
        break
    }
  }
  const rows = Math.ceil(count / cols)
  if (!hasExplicitHeight && maxAutoBandHeight !== undefined && maxAutoBandHeight > 0) {
    const maxItemH = Math.max(
      44,
      Math.floor((maxAutoBandHeight - Math.max(0, rows - 1) * gapPx) / rows),
    )
    itemHeight = Math.min(itemHeight, maxItemH)
    itemHeight = Math.max(44, Math.min(360, itemHeight))
  } else {
    itemHeight = Math.max(56, Math.min(360, itemHeight))
  }

  const totalHeight = rows * itemHeight + Math.max(0, rows - 1) * gapPx

  return {
    cols,
    rows,
    gapPx,
    radiusPx,
    scalePct,
    itemHeight,
    fit,
    totalHeight,
  }
}

export function computeMaxAutoImageHeight(logicalHeight: number | null): number | undefined {
  if (logicalHeight === null) return undefined
  return Math.max(48, Math.min(220, Math.round((logicalHeight - 202) * 0.5)))
}

export function reorderItems<T>(items: readonly T[], fromIndex: number, toIndex: number): T[] {
  if (
    fromIndex === toIndex ||
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= items.length ||
    toIndex >= items.length
  ) {
    return [...items]
  }
  const next = [...items]
  const [moved] = next.splice(fromIndex, 1)
  if (moved !== undefined) {
    next.splice(toIndex, 0, moved)
  }
  return next
}

export function resolveDragIndex(
  raw: string,
  refIdx: number | null,
  stateIdx: number | null,
): number | null {
  if (raw) {
    const parsed = Number.parseInt(raw, 10)
    if (Number.isInteger(parsed)) return parsed
  }
  return refIdx ?? stateIdx
}
