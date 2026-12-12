import type { CSSProperties } from 'react'
import { appendWorkspaceQuery } from '../../../shared/constants.ts'
import type { BackgroundStyleResult } from '../../../shared/themes.ts'

export const ABS_INSET_STYLE: CSSProperties = { position: 'absolute', inset: 0 }

export function CardBgImageOverlay({
  bg,
  blurScale = 1,
  workspaceDir,
}: {
  readonly bg: BackgroundStyleResult
  readonly blurScale?: number
  readonly workspaceDir?: string
}) {
  if (!bg.imageUrl) return null
  return (
    <>
      <img
        src={appendWorkspaceQuery(bg.imageUrl, workspaceDir)}
        alt=""
        style={{
          ...ABS_INSET_STYLE,
          width: '100%',
          height: '100%',
          objectFit: 'cover',
          filter: bg.imageBlur ? `blur(${Math.round(bg.imageBlur * blurScale)}px)` : undefined,
          transform: bg.imageBlur ? 'scale(1.12)' : undefined,
        }}
      />
      <div
        aria-hidden="true"
        style={{
          ...ABS_INSET_STYLE,
          background: `rgba(18, 17, 16, ${Math.max(0.2, bg.imageDim ?? 0.42)})`,
        }}
      />
    </>
  )
}
