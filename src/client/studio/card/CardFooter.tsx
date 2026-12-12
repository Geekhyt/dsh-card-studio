import type { CSSProperties, ReactNode } from 'react'
import { appendWorkspaceQuery, sliceCodePoints } from '../../../shared/constants.ts'
import type { CardPage, resolveCardChromeVisibility } from '../../../shared/paginator.ts'
import {
  type CardDocument,
  DEFAULT_BRAND,
  type ResolvedCardFootnote,
} from '../../../shared/schema.ts'
import { contrastRatio, type ResolvedCardPalette } from '../../../shared/themes.ts'

export const FONT_SANS = "'Noto Sans SC', system-ui, sans-serif"
const FONT_SERIF = "'Noto Serif SC', Georgia, serif"
export const FLEX_COL_STYLE: CSSProperties = { display: 'flex', flexDirection: 'column' }
export const FLEX_CENTER_ROW_STYLE: CSSProperties = { display: 'flex', alignItems: 'center' }
export const FLEX_BETWEEN_STYLE: CSSProperties = {
  ...FLEX_CENTER_ROW_STYLE,
  justifyContent: 'space-between',
}
const FLEX_CENTER_STYLE: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
}
const ELLIPSIS_LINE_STYLE: CSSProperties = {
  maxWidth: '100%',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
}

export const toneRgba = (dark: boolean, aDark: number, aLight = aDark): string =>
  dark ? `rgba(255,255,255,${aDark})` : `rgba(38,36,31,${aLight})`

export const contrastFg = (bgHex: string): string =>
  contrastRatio(bgHex, '#161513') > contrastRatio(bgHex, '#FFFFFF') ? '#161513' : '#FFFFFF'

export function mutedStyle(
  inkMuted: string,
  fontSize: string,
  extra?: CSSProperties,
): CSSProperties {
  return { fontSize, color: inkMuted, ...extra }
}

export function makeQBadgeStyle(
  accent: string,
  titleFont: string,
  marginBlockStart: string,
): CSSProperties {
  return {
    ...FLEX_CENTER_STYLE,
    flex: 'none',
    width: '22px',
    height: '22px',
    borderRadius: '6px',
    fontWeight: 700,
    fontSize: '12px',
    background: accent,
    color: contrastFg(accent),
    fontFamily: titleFont,
    marginBlockStart,
  }
}

function renderAvatar(
  footnote: ResolvedCardFootnote,
  sizePx: number,
  isDarkTone: boolean,
  editable: boolean,
  workspaceDir?: string,
  defaultAvatarText = DEFAULT_BRAND.avatarText,
): ReactNode {
  if (footnote.avatarMode === 'none') return null
  const borderRadius =
    footnote.avatarShape === 'circle'
      ? '999px'
      : footnote.avatarShape === 'square'
        ? '2px'
        : sizePx > 28
          ? '8px'
          : '7px'
  const base: CSSProperties = {
    width: `${sizePx}px`,
    height: `${sizePx}px`,
    borderRadius,
    flexShrink: 0,
  }
  if (footnote.avatarMode === 'image') {
    return footnote.avatarImage ? (
      <img
        src={appendWorkspaceQuery(footnote.avatarImage, workspaceDir)}
        alt={footnote.author}
        style={{ ...base, objectFit: 'cover' }}
      />
    ) : editable ? (
      <div
        aria-hidden="true"
        data-fc-avatar-placeholder=""
        style={{
          ...base,
          border: `1.5px dashed ${toneRgba(isDarkTone, 0.28, 0.24)}`,
          background: toneRgba(isDarkTone, 0.06, 0.04),
        }}
      />
    ) : null
  }
  const isEmoji = footnote.avatarMode === 'emoji'
  return (
    <div
      aria-hidden="true"
      style={{
        ...base,
        ...FLEX_CENTER_STYLE,
        background: isEmoji ? toneRgba(isDarkTone, 0.12, 0.08) : footnote.accentColor,
        ...(isEmoji
          ? undefined
          : {
              color: contrastFg(footnote.accentColor),
              fontFamily: FONT_SERIF,
              fontWeight: 700,
            }),
        fontSize: sizePx > 28 ? (isEmoji ? '18px' : '15px') : isEmoji ? '14px' : '12.5px',
      }}
    >
      {isEmoji
        ? footnote.avatarEmoji || '✦'
        : sliceCodePoints(footnote.avatarText || defaultAvatarText, 2)}
    </div>
  )
}

interface CardAuthorIdentityProps {
  readonly footnote: ResolvedCardFootnote
  readonly palette: ResolvedCardPalette
  readonly editable: boolean
  readonly workspaceDir?: string
  readonly defaultAvatarText?: string
  readonly avatarPx: number
  readonly gap: string
  readonly authorSize: string
  readonly authorWeight: number
  readonly handleSize: string
}

export function CardAuthorIdentity({
  footnote,
  palette,
  editable,
  workspaceDir,
  defaultAvatarText = DEFAULT_BRAND.avatarText,
  avatarPx,
  gap,
  authorSize,
  authorWeight,
  handleSize,
}: CardAuthorIdentityProps) {
  const isDarkTone = palette.tone === 'dark'
  return (
    <div style={{ ...FLEX_CENTER_ROW_STYLE, gap, minWidth: 0 }}>
      {renderAvatar(footnote, avatarPx, isDarkTone, editable, workspaceDir, defaultAvatarText)}
      <div style={{ ...FLEX_COL_STYLE, gap: '2px', lineHeight: 1.3, minWidth: 0 }}>
        {footnote.author ? (
          <div
            style={{
              ...ELLIPSIS_LINE_STYLE,
              fontSize: authorSize,
              fontWeight: authorWeight,
              color: palette.ink,
            }}
          >
            {footnote.author}
          </div>
        ) : null}
        {footnote.handle ? (
          <div style={mutedStyle(palette.inkMuted, handleSize, ELLIPSIS_LINE_STYLE)}>
            {footnote.handle}
          </div>
        ) : null}
      </div>
    </div>
  )
}

interface CardFooterProps {
  readonly card: CardDocument
  readonly page: CardPage
  readonly footnote: ResolvedCardFootnote
  readonly palette: ResolvedCardPalette
  readonly chrome: ReturnType<typeof resolveCardChromeVisibility>
  readonly formattedTime: string
  readonly qrSvg: { readonly viewBox: string; readonly path: string } | null
  readonly editable: boolean
  readonly workspaceDir?: string
  readonly qrCodeAriaLabel: string
  readonly defaultAvatarText?: string
}

export function CardFooter({
  card,
  page,
  footnote,
  palette,
  chrome,
  formattedTime,
  qrSvg,
  editable,
  workspaceDir,
  qrCodeAriaLabel,
  defaultAvatarText = DEFAULT_BRAND.avatarText,
}: CardFooterProps) {
  const isDarkTone = palette.tone === 'dark'
  const {
    showPostHeader,
    showFooterAuthor,
    showFooterPageNum,
    inlinePostFooter,
    hasFootnoteLine,
    hasTimestamp: hasTime,
  } = chrome
  const { pageNumber, totalPages } = page
  const pageNumberStyle = card.elements.pageNumber
  const hasFooterDivider = Boolean(qrSvg || hasFootnoteLine)
  const hasFooterLeft =
    showFooterAuthor || (hasFootnoteLine && !inlinePostFooter) || (showPostHeader && hasTime)
  const pageFraction = `${pageNumber} / ${totalPages}`
  const mergeTimePage = Boolean(qrSvg && !showPostHeader && formattedTime && showFooterPageNum)

  const renderPageDots = (style: CSSProperties) => (
    <div style={{ display: 'flex', gap: '4px', ...style }}>
      {Array.from({ length: totalPages }, (_, di) => {
        const activeDot = di + 1 === pageNumber
        return (
          <span
            key={di}
            style={{
              width: '5px',
              height: '5px',
              borderRadius: '3px',
              background: activeDot ? palette.accent : palette.inkMuted,
              opacity: activeDot ? 1 : 0.45,
            }}
          />
        )
      })}
    </div>
  )

  return (
    <div
      data-fc-footnote=""
      style={{
        ...FLEX_BETWEEN_STYLE,
        flex: 'none',
        gap: '10px',
        paddingTop: hasFooterDivider ? '10px' : '6px',
        borderTop: hasFooterDivider ? `1px solid ${toneRgba(isDarkTone, 0.14, 0.12)}` : undefined,
        fontFamily: FONT_SANS,
      }}
    >
      {hasFooterLeft ? (
        <div
          style={{
            ...FLEX_COL_STYLE,
            gap: '4px',
            flex: 1,
            minWidth: 0,
          }}
        >
          {showFooterAuthor ? (
            <CardAuthorIdentity
              footnote={footnote}
              palette={palette}
              editable={editable}
              workspaceDir={workspaceDir}
              defaultAvatarText={defaultAvatarText}
              avatarPx={qrSvg && !hasFootnoteLine ? 32 : 28}
              gap="9px"
              authorSize="12px"
              authorWeight={700}
              handleSize="10.5px"
            />
          ) : null}
          {showPostHeader && formattedTime ? (
            <div
              style={mutedStyle(palette.inkMuted, '10.5px', {
                lineHeight: 1.35,
                fontVariantNumeric: 'tabular-nums',
              })}
            >
              {formattedTime}
            </div>
          ) : null}
          {hasFootnoteLine && !inlinePostFooter ? (
            <div
              style={mutedStyle(palette.inkMuted, '10px', {
                lineHeight: 1.4,
                wordBreak: 'break-word',
              })}
            >
              {footnote.footnoteText}
            </div>
          ) : null}
        </div>
      ) : !qrSvg ? (
        <div style={{ flex: 1 }} />
      ) : null}

      {qrSvg ||
      showFooterPageNum ||
      (!showPostHeader && hasTime) ||
      (inlinePostFooter && hasFootnoteLine) ? (
        <div
          style={{
            ...FLEX_CENTER_ROW_STYLE,
            gap: '8px',
            flexShrink: 0,
            minWidth: 0,
            maxWidth: '58%',
            marginLeft: hasFooterLeft ? undefined : 'auto',
          }}
        >
          <div
            style={mutedStyle(palette.inkMuted, inlinePostFooter ? '10px' : '10.5px', {
              ...FLEX_COL_STYLE,
              alignItems: 'flex-end',
              gap: '2px',
              lineHeight: 1.3,
              fontVariantNumeric: 'tabular-nums',
              minWidth: 0,
              flexShrink: 1,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            })}
          >
            {qrSvg && footnote.qrLabel ? (
              <div
                style={{
                  ...ELLIPSIS_LINE_STYLE,
                  fontSize: '11.5px',
                  fontWeight: 600,
                  color: palette.ink,
                }}
              >
                {footnote.qrLabel}
              </div>
            ) : null}
            {mergeTimePage && pageNumberStyle !== 'dots' ? (
              <div style={ELLIPSIS_LINE_STYLE}>{`${formattedTime} · ${pageFraction}`}</div>
            ) : mergeTimePage ? (
              <div style={{ ...FLEX_CENTER_ROW_STYLE, gap: '6px', maxWidth: '100%' }}>
                <span style={ELLIPSIS_LINE_STYLE}>{formattedTime}</span>
                {renderPageDots({ flexShrink: 0 })}
              </div>
            ) : (
              <>
                {!showPostHeader && formattedTime ? (
                  <div style={ELLIPSIS_LINE_STYLE}>{formattedTime}</div>
                ) : null}
                {inlinePostFooter && hasFootnoteLine ? (
                  <div style={ELLIPSIS_LINE_STYLE}>{footnote.footnoteText}</div>
                ) : null}
                {showFooterPageNum ? (
                  pageNumberStyle === 'dots' ? (
                    renderPageDots({ marginTop: '2px' })
                  ) : (
                    <div>{pageFraction}</div>
                  )
                ) : null}
              </>
            )}
          </div>
          {qrSvg ? (
            <svg
              role="img"
              data-fc-qr=""
              aria-label={qrCodeAriaLabel}
              width={hasFootnoteLine ? '38' : '34'}
              height={hasFootnoteLine ? '38' : '34'}
              viewBox={qrSvg.viewBox}
              style={{
                display: 'block',
                boxSizing: 'border-box',
                flexShrink: 0,
                background: '#FFFFFF',
                borderRadius: '6px',
                padding: '2px',
              }}
            >
              <path d={qrSvg.path} fill="#1C1B19" />
            </svg>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
