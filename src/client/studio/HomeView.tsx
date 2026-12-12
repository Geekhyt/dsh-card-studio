import {
  IconCopyOutlineRegular,
  IconPlusOutlineRegular,
  IconRefreshOutlineRegular,
  IconSearchOutlineRegular,
  IconSettingsOutlineRegular,
  IconTrashOutlineRegular,
  Input,
  Tag,
} from '@deepseek-ai/dsh-client-ui-primitives'
import { memo, useCallback, useMemo, useRef, useState } from 'react'
import {
  localizeCanvasShortLabel,
  pad2,
  resolveCardCanvas,
  sliceCodePoints,
} from '../../shared/constants.ts'
import { stripMarkdownForPreview } from '../../shared/markdown.ts'
import {
  type CardDocument,
  getCardSearchableText,
  type ThemeDefinition,
} from '../../shared/schema.ts'
import { TEMPLATE_MAP } from '../../shared/templates.ts'
import {
  resolveBackgroundStyle,
  resolveCardPalette,
  resolveThemeById,
} from '../../shared/themes.ts'
import { useCardsFontPreload, useCommitFocus, useWindowKeydown } from '../dom-hooks.ts'
import { useCardMessages, useLocalePicker } from '../i18n.ts'
import { BrandSealIcon } from '../shell/BrandIcon.tsx'
import { CardBgImageOverlay } from './card/CardBgImageOverlay.tsx'
import { preloadFontPair } from './font-loader.ts'
import css from './Studio.module.css'
import {
  ActionErrorBanner,
  bgCssProps,
  ConfirmPair,
  ReadOnlyBanner,
  StudioTopBar,
  sectionBox,
  smBtn,
} from './ui-kit.tsx'

const SKELETON_CARD_SLOTS = [0, 1, 2] as const

export function formatLocalTimestamp(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso.slice(0, 16).replace('T', ' ')
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

export interface HomeViewProps {
  readonly cards: readonly CardDocument[]
  readonly loading?: boolean
  readonly loadError?: boolean
  readonly actionError?: boolean
  readonly readOnly?: boolean
  readonly customThemes?: readonly ThemeDefinition[]
  readonly workspaceDir?: string
  readonly onDismissActionError?: () => void
  readonly onRetryLoad?: () => void
  readonly onCreateCustom: () => void
  readonly onOpenCard: (card: CardDocument) => void
  readonly onDuplicateCard: (id: string) => void
  readonly onDeleteCard: (id: string) => void
  readonly onOpenSettings: () => void
}

const HomeCardTile = memo(function HomeCardTile({
  card: c,
  customThemes,
  workspaceDir,
  readOnly,
  confirming,
  onOpen,
  onDup,
  onConfirmReq,
  onDelete,
  onCancel,
}: {
  readonly card: CardDocument
  readonly customThemes: readonly ThemeDefinition[]
  readonly workspaceDir?: string
  readonly readOnly: boolean
  readonly confirming: boolean
  readonly onOpen: (card: CardDocument) => void
  readonly onDup: (id: string) => void
  readonly onConfirmReq: (id: string) => void
  readonly onDelete: (id: string) => void
  readonly onCancel: (id: string) => void
}) {
  const msg = useCardMessages()
  const { locale, pickLabel } = useLocalePicker()
  const theme = resolveThemeById(c.theme, customThemes)
  const bg = resolveBackgroundStyle(c.overrides?.background ?? theme.background)
  const pal = resolveCardPalette(theme, c.surface, c.overrides?.background)
  const rawTitle = c.content.pages[0]?.title || c.title
  const cardTitle = rawTitle || msg.untitledCard
  const rawPreview = stripMarkdownForPreview(c.content.pages[0]?.markdown ?? c.content.markdown)
  const cardPreview =
    Array.from(rawPreview).length > 84
      ? `${sliceCodePoints(rawPreview, 84).trimEnd()}…`
      : rawPreview
  const spec = TEMPLATE_MAP.get(c.template)
  return (
    <div data-fc-home-card={c.id}>
      <div
        role="button"
        tabIndex={0}
        aria-label={cardTitle}
        style={bgCssProps(bg)}
        onPointerEnter={() => {
          void preloadFontPair(c.typography.fontPair, `${rawTitle}${rawPreview}`)
        }}
        onFocus={() => {
          void preloadFontPair(c.typography.fontPair, `${rawTitle}${rawPreview}`)
        }}
        onClick={() => onOpen(c)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            onOpen(c)
          }
        }}
      >
        {bg.imageUrl ? (
          <CardBgImageOverlay bg={bg} blurScale={0.5} workspaceDir={workspaceDir} />
        ) : null}
        <div style={{ background: pal.paperBg, color: pal.ink }}>
          <div>{rawTitle || msg.contentPlaceholder}</div>
          <div>{cardPreview}</div>
        </div>
      </div>
      <div>
        <div>
          <span title={cardTitle}>{cardTitle}</span>
          <Tag tone="neutral">{spec ? pickLabel(spec) : c.template}</Tag>
        </div>
        <div>
          {formatLocalTimestamp(c.updatedAt)} ·{' '}
          {localizeCanvasShortLabel(resolveCardCanvas(c.size), locale)}
          {c.content.pages.length > 1 ? ` · ${msg.homePageCount(c.content.pages.length)}` : ''}
        </div>
        <div>
          {confirming ? (
            <ConfirmPair
              stretch={true}
              confirmAttrs={{ 'data-fc-confirm-delete': c.id }}
              cancelAttrs={{ 'data-fc-cancel-delete': c.id }}
              onConfirm={() => onDelete(c.id)}
              onCancel={() => onCancel(c.id)}
            />
          ) : (
            <>
              {smBtn('outline', `${css.aB} ${css.f1}`, msg.duplicateCard, () => onDup(c.id), {
                icon: <IconCopyOutlineRegular size={13} />,
                disabled: readOnly,
                'data-fc-card-dup': c.id,
              })}
              {smBtn('outline', `${css.aB} ${css.bO}`, msg.deleteCard, () => onConfirmReq(c.id), {
                icon: <IconTrashOutlineRegular size={13} />,
                disabled: readOnly,
                'data-fc-card-del': c.id,
              })}
            </>
          )}
        </div>
      </div>
    </div>
  )
})

export function HomeView({
  cards,
  loading = false,
  loadError = false,
  actionError = false,
  readOnly = false,
  customThemes = [],
  workspaceDir,
  onDismissActionError,
  onRetryLoad,
  onCreateCustom,
  onOpenCard,
  onDuplicateCard,
  onDeleteCard,
  onOpenSettings,
}: HomeViewProps) {
  const msg = useCardMessages()
  useCardsFontPreload(cards)
  const [query, setQuery] = useState('')
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const gridRef = useRef<HTMLDivElement | null>(null)
  const [focusReq, setFocusReq] = useState<{
    readonly seq: number
    readonly selector: string
  } | null>(null)

  useCommitFocus(gridRef, focusReq?.selector ?? null, focusReq?.seq ?? 0)

  const queueCardFocus = useCallback((selector: string) => {
    setFocusReq((prev) => ({ seq: (prev?.seq ?? 0) + 1, selector }))
  }, [])

  useWindowKeydown(
    (e) => {
      if (e.key === 'Escape' && confirmDeleteId !== null) {
        e.preventDefault()
        e.stopPropagation()
        queueCardFocus(`[data-fc-card-del=${JSON.stringify(confirmDeleteId)}]`)
        setConfirmDeleteId(null)
      }
    },
    confirmDeleteId !== null,
    true,
  )

  const visibleCards = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return cards
    return cards.filter(
      (c) => getCardSearchableText(c).includes(q) || c.id.toLowerCase().includes(q),
    )
  }, [cards, query])

  const onConfirmReq = useCallback(
    (id: string) => {
      if (readOnly) return
      queueCardFocus(`[data-fc-cancel-delete=${JSON.stringify(id)}]`)
      setConfirmDeleteId(id)
    },
    [readOnly, queueCardFocus],
  )

  const onCancel = useCallback(
    (id: string) => {
      queueCardFocus(`[data-fc-card-del=${JSON.stringify(id)}]`)
      setConfirmDeleteId(null)
    },
    [queueCardFocus],
  )

  const onYes = useCallback(
    (id: string) => {
      setFocusReq(null)
      setConfirmDeleteId(null)
      onDeleteCard(id)
    },
    [onDeleteCard],
  )

  return (
    <div>
      <StudioTopBar
        icon={<BrandSealIcon size={16} />}
        title={msg.appName}
        trailing={
          <>
            <div className={css.tbS}>
              <Input
                type="search"
                className={css.fw}
                icon={<IconSearchOutlineRegular size={14} />}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={msg.searchPlaceholder}
                aria-label={msg.searchPlaceholder}
              />
            </div>
            {smBtn('ghost', css.tbI, null, onOpenSettings, {
              'aria-label': msg.settingsTitle,
              title: msg.settingsTitle,
              'data-fc-nav': 'settings',
              icon: <IconSettingsOutlineRegular size={16} />,
            })}
            {smBtn('primary', css.headerActionBtn, msg.newCard, onCreateCustom, {
              icon: <IconPlusOutlineRegular size={14} />,
              'data-fc-entry': 'custom',
            })}
          </>
        }
      />

      <ReadOnlyBanner visible={readOnly} />
      <ActionErrorBanner visible={actionError} onDismiss={onDismissActionError} />

      <div className={css.sB}>
        <div className={css.dW}>
          <section>
            <div className={css.tbG}>
              <span>{msg.recentCards}</span>
              {cards.length > 0 ? <Tag tone="neutral">{cards.length}</Tag> : null}
            </div>

            {loading && cards.length === 0 ? (
              <div
                role="status"
                className={css.cG}
                data-fc-home-loading=""
                aria-busy="true"
                aria-label={msg.loadingStudio}
              >
                {SKELETON_CARD_SLOTS.map((slot) => (
                  <div key={slot}>
                    <div />
                    <div>
                      <div />
                      <div />
                    </div>
                  </div>
                ))}
              </div>
            ) : loadError && cards.length === 0 ? (
              <div className={css.eH} role="alert" data-fc-home-error="">
                <div>{msg.loadFailed}</div>
                {onRetryLoad
                  ? smBtn('outline', css.aB, msg.retry, onRetryLoad, {
                      icon: <IconRefreshOutlineRegular size={13} />,
                    })
                  : null}
              </div>
            ) : visibleCards.length > 0 ? (
              <div ref={gridRef} className={css.cG}>
                {visibleCards.map((c) => (
                  <HomeCardTile
                    key={c.id}
                    card={c}
                    customThemes={customThemes}
                    workspaceDir={workspaceDir}
                    readOnly={readOnly}
                    confirming={confirmDeleteId === c.id}
                    onOpen={onOpenCard}
                    onDup={onDuplicateCard}
                    onConfirmReq={onConfirmReq}
                    onDelete={onYes}
                    onCancel={onCancel}
                  />
                ))}
              </div>
            ) : cards.length === 0 ? (
              <div className={css.eH} data-fc-home-empty="">
                <span aria-hidden="true">
                  <BrandSealIcon size={26} />
                </span>
                <div>{msg.recentCardsEmpty}</div>
                {smBtn('primary', css.headerActionBtn, msg.newCard, onCreateCustom, {
                  icon: <IconPlusOutlineRegular size={14} />,
                })}
              </div>
            ) : (
              sectionBox(
                <div className={css.iR}>
                  <div>{msg.noMatchingCards}</div>
                  {smBtn('outline', css.aB, msg.clearSearch, () => setQuery(''), {
                    'data-fc-clear-search': '',
                  })}
                </div>,
              )
            )}
          </section>
        </div>
      </div>
    </div>
  )
}
