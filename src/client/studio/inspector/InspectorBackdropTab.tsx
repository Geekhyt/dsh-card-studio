import { Button, IconPlusOutlineRegular, Input, Tag } from '@deepseek-ai/dsh-client-ui-primitives'
import { useRef, useState } from 'react'
import { appendWorkspaceQuery } from '../../../shared/constants.ts'
import {
  type CardDocument,
  normalizeHexColor,
  pushRecentColor,
  sanitizeRecentColors,
  type ThemeBackground,
  type ThemeDefinition,
} from '../../../shared/schema.ts'
import {
  buildCustomGradientTheme,
  GUOSE_THEMES,
  MOSE_THEMES,
  midpointHex,
  NIHONG_THEMES,
  normalizeAngle,
  preserveDeletedThemeOnCard,
  resolveBackgroundStyle,
  TIANGUANG_THEMES,
  ZHIGAN_THEMES,
} from '../../../shared/themes.ts'
import { useLatestRef, useUnmountCleanup } from '../../dom-hooks.ts'
import { useCardMessages, useLocalePicker } from '../../i18n.ts'
import css from '../Studio.module.css'
import { useBusyIds } from '../studio-utils.ts'
import {
  bgCssProps,
  ColorWell,
  dshPath,
  fieldBox,
  ICON_CLOSE_11,
  sectionBox,
  segControl,
  smBtn,
  uploadBtn,
} from '../ui-kit.tsx'
import {
  commitCardSection,
  dropOverrideKey,
  type InspectorTabContext,
  iconOutlineBtn,
  SWAP_ICON_D,
  sliderRow,
  tileBtn,
  uploadSingleImage,
} from './inspector-helpers.tsx'

type BgMode = 'grad' | 'solid' | 'paper' | 'image'

const GRAD_ANGLES = [45, 90, 135, 180] as const

const gradSignature = (a: number, stops: readonly string[]): string =>
  `${normalizeAngle(a)}:${stops.map((c) => c.toUpperCase()).join(',')}`

function cornerDelBtn(
  attr: `data-${string}`,
  attrVal: string,
  label: string,
  onClick: () => void,
  disabled = false,
) {
  return (
    <button
      type="button"
      {...{ [attr]: attrVal }}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation()
        onClick()
      }}
    >
      {ICON_CLOSE_11}
    </button>
  )
}

function deriveInitialBgMode(card: CardDocument, activeTheme: ThemeDefinition): BgMode {
  const t = (card.overrides?.background ?? activeTheme.background).type
  return t === 'image' || t === 'solid' || t === 'paper' ? t : 'grad'
}

export function InspectorBackdropTab({ ctx }: { readonly ctx: InspectorTabContext }) {
  const {
    card,
    settings,
    activeTheme,
    customThemes,
    readOnly,
    workspaceDir,
    commit,
    onUpdateSettings,
    onSaveTheme,
    onDeleteTheme,
    onShowToast,
  } = ctx
  const msg = useCardMessages()
  const { pickTheme } = useLocalePicker()
  const cardRef = useLatestRef(card)
  const [savingGrad, setSavingGrad] = useState(false)
  const savingGradRef = useRef(false)
  const { isBusy: isDeletingTheme, runWithBusyId: runThemeDelete } = useBusyIds()

  const cardBgKey = `${card.theme}:${card.overrides?.background?.type ?? 'theme'}`
  const derivedBgMode = deriveInitialBgMode(card, activeTheme)
  const [bgModeOverride, setBgModeOverride] = useState<{
    readonly key: string
    readonly mode: BgMode
  } | null>(null)
  const bgMode = bgModeOverride?.key === cardBgKey ? bgModeOverride.mode : derivedBgMode
  const setBgMode = (mode: BgMode) => setBgModeOverride({ key: cardBgKey, mode })

  const currentSolidHex =
    card.overrides?.background?.type === 'solid'
      ? card.overrides.background.color
      : activeTheme.background.type === 'solid'
        ? activeTheme.background.color
        : '#E8DEC8'
  const [hexDraft, setHexDraft] = useState<{
    readonly base: string
    readonly value: string
  } | null>(null)
  const hexInput = hexDraft?.base === currentSolidHex ? hexDraft.value : currentSolidHex
  const setHexInput = (value: string) => setHexDraft({ base: currentSolidHex, value })
  const recentColorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const recentColors = sanitizeRecentColors(settings.recentColors)

  useUnmountCleanup(() => {
    if (recentColorTimerRef.current !== null) {
      clearTimeout(recentColorTimerRef.current)
      recentColorTimerRef.current = null
    }
  })

  const commitOverrides = (
    patch: Partial<NonNullable<CardDocument['overrides']>>,
    coalesceKey?: string,
  ) => commitCardSection(commit, 'overrides', patch, coalesceKey)

  const recordRecentColor = (rawHex: string, immediate = false) => {
    const normalized = normalizeHexColor(rawHex)
    if (!normalized) return
    if (recentColorTimerRef.current !== null) {
      clearTimeout(recentColorTimerRef.current)
      recentColorTimerRef.current = null
    }
    const persist = () => {
      const next = pushRecentColor(recentColors, normalized)
      if (next.length === recentColors.length && next.every((c, idx) => c === recentColors[idx])) {
        return
      }
      void onUpdateSettings({ recentColors: next })
    }
    if (immediate) {
      persist()
    } else {
      recentColorTimerRef.current = setTimeout(() => {
        recentColorTimerRef.current = null
        persist()
      }, 320)
    }
  }

  const applyThemeId = (id: string) => {
    setBgModeOverride(null)
    commit((prev) => ({ ...dropOverrideKey(prev, 'background'), theme: id }))
  }

  const applySolidColor = (rawHex: string, immediateRecord = false) => {
    const normalized = normalizeHexColor(rawHex)
    if (!normalized) return
    setHexInput(normalized)
    setBgModeOverride(null)
    commitOverrides({ background: { type: 'solid', color: normalized } }, 'bg-hex')
    recordRecentColor(normalized, immediateRecord)
  }

  const commitBgImage = (
    patch: Partial<Extract<ThemeBackground, { type: 'image' }>>,
    coalesceKey?: string,
  ) =>
    commit(
      (prev) => {
        const bg = prev.overrides?.background
        if (
          bg?.type !== 'image' ||
          ((patch.blur === undefined || patch.blur === bg.blur) &&
            (patch.dim === undefined || patch.dim === bg.dim))
        ) {
          return prev
        }
        return { ...prev, overrides: { ...prev.overrides, background: { ...bg, ...patch } } }
      },
      coalesceKey ? { coalesceKey } : undefined,
    )

  const handleUploadBgImage = (file: File | null) =>
    uploadSingleImage(
      file,
      1800,
      readOnly,
      (dataUrl) => {
        setBgModeOverride(null)
        commitOverrides({ background: { type: 'image', dataUrl, blur: 10, dim: 0.42 } })
      },
      onShowToast,
      msg.imgInvalidNotice,
      workspaceDir,
    )

  const overrideBg = card.overrides?.background
  const effectiveBg = overrideBg ?? activeTheme.background
  const activeBgPreviewStyle = resolveBackgroundStyle(effectiveBg)
  const rawGrad = effectiveBg.type === 'linear' ? effectiveBg : null
  const canSaveCustomGrad = rawGrad !== null
  const gradAngle = normalizeAngle(rawGrad?.angle ?? 135)
  const gradStops =
    rawGrad && rawGrad.stops.length >= 2
      ? rawGrad.stops.slice(0, 3)
      : (TIANGUANG_THEMES[0]!.background as Extract<ThemeBackground, { type: 'linear' }>).stops
  const isGradSaved = customThemes.some(
    (t) =>
      t.background.type === 'linear' &&
      gradSignature(t.background.angle, t.background.stops) === gradSignature(gradAngle, gradStops),
  )

  const applyCustomGrad = (angle: number, stops: readonly string[], coalesceKey?: string) => {
    setBgModeOverride(null)
    commitOverrides(
      { background: { type: 'linear', angle: normalizeAngle(angle), stops } },
      coalesceKey,
    )
  }

  const handleSaveCustomGrad = async () => {
    if (readOnly || !onSaveTheme || isGradSaved || !canSaveCustomGrad || savingGradRef.current) {
      return
    }
    savingGradRef.current = true
    setSavingGrad(true)
    try {
      const saved = await onSaveTheme(buildCustomGradientTheme(gradAngle, gradStops, customThemes))
      if (!saved) {
        onShowToast?.(msg.actionFailed, false)
        return
      }
      applyThemeId(saved.id)
      onShowToast?.(`${msg.gradSavedBadge} · ${msg.seriesCustom}`, true)
    } finally {
      savingGradRef.current = false
      setSavingGrad(false)
    }
  }

  const handleDeleteCustomTheme = async (theme: ThemeDefinition) => {
    if (readOnly || !onDeleteTheme) return
    await runThemeDelete(theme.id, async () => {
      const res = await onDeleteTheme(theme.id)
      if (res === false) {
        onShowToast?.(msg.actionFailed, false)
        return
      }
      if (cardRef.current.theme === theme.id) {
        commit((prev) => preserveDeletedThemeOnCard(prev, theme))
      }
    })
  }

  const customSolidLabel =
    overrideBg?.type === 'solid' &&
    (activeTheme.background.type !== 'solid' ||
      overrideBg.color.toUpperCase() !== activeTheme.background.color.toUpperCase())
      ? overrideBg.color.toUpperCase()
      : null
  const themeNameLabel =
    customSolidLabel ??
    (overrideBg?.type === 'linear'
      ? `${msg.customGradLabel} · ${gradAngle}°`
      : overrideBg?.type === 'image'
        ? msg.bgImage
        : pickTheme(activeTheme))

  const scopedThemeCount =
    bgMode === 'grad'
      ? TIANGUANG_THEMES.length + NIHONG_THEMES.length + MOSE_THEMES.length + customThemes.length
      : bgMode === 'solid'
        ? GUOSE_THEMES.length
        : bgMode === 'paper'
          ? ZHIGAN_THEMES.length
          : null

  const renderSwatchSection = (
    label: string,
    items: readonly ThemeDefinition[],
    removable = false,
  ) =>
    fieldBox(
      label,
      <div className={css.swG}>
        {items.map((t) => {
          const st = resolveBackgroundStyle(t.background)
          const active = !card.overrides?.background && card.theme === t.id
          const localizedName = pickTheme(t)
          const canRemove = removable && !readOnly && Boolean(onDeleteTheme)
          const swatchBtn = (
            <button
              key={canRemove ? undefined : t.id}
              type="button"
              data-fc-theme-swatch={t.id}
              data-active={active ? '' : undefined}
              className={active ? css.swatchActive : undefined}
              aria-label={localizedName}
              title={localizedName}
              style={bgCssProps(st)}
              onClick={() => applyThemeId(t.id)}
            />
          )
          if (!canRemove) return swatchBtn
          return (
            <div key={t.id} className={css.swW}>
              {swatchBtn}
              {cornerDelBtn(
                'data-fc-custom-theme-del',
                t.id,
                msg.deleteCard,
                () => {
                  void handleDeleteCustomTheme(t)
                },
                isDeletingTheme(t.id),
              )}
            </div>
          )
        })}
      </div>,
    )

  return (
    <>
      {sectionBox(
        <>
          {segControl<BgMode>(
            msg.bgStyleSectionTitle,
            bgMode,
            [
              ['grad', msg.bgGrad],
              ['solid', msg.bgSolid],
              ['paper', msg.bgPaper],
              ['image', msg.bgImage],
            ],
            (mode) => setBgMode(mode),
            css.segS,
            'data-fc-bgmode',
          )}

          <div className={css.iTb}>
            <div>
              <span
                aria-hidden="true"
                style={
                  activeBgPreviewStyle.imageUrl
                    ? {
                        ...bgCssProps(activeBgPreviewStyle),
                        backgroundImage: `url("${appendWorkspaceQuery(activeBgPreviewStyle.imageUrl, workspaceDir).replace(/["\\]/g, '\\$&')}")`,
                        backgroundSize: 'cover',
                        backgroundPosition: 'center',
                      }
                    : bgCssProps(activeBgPreviewStyle)
                }
              />
              <span title={themeNameLabel}>{themeNameLabel}</span>
            </div>
            {scopedThemeCount !== null ? <Tag tone="neutral">{scopedThemeCount}</Tag> : null}
          </div>
        </>,
        msg.bgStyleSectionTitle,
      )}

      {sectionBox(
        bgMode === 'grad' ? (
          <>
            {renderSwatchSection(msg.seriesTianguang, TIANGUANG_THEMES)}
            <hr />
            {renderSwatchSection(msg.seriesNihong, NIHONG_THEMES)}
            <hr />
            {renderSwatchSection(msg.seriesMose, MOSE_THEMES)}
            {customThemes.length > 0 ? (
              <>
                <hr />
                {renderSwatchSection(msg.seriesCustom, customThemes, true)}
              </>
            ) : null}
            <hr />
            {fieldBox(
              msg.customGradLabel,
              <div className={css.fL}>
                <div className={css.iR}>
                  {gradStops.map((stop, idx) => {
                    const well = (
                      <ColorWell
                        key={idx === 1 && gradStops.length >= 3 ? undefined : idx}
                        color={stop}
                        fallback="#E8DEC8"
                        label={`${msg.customGradLabel} ${idx + 1}`}
                        title={stop.toUpperCase()}
                        inputAttrs={{ 'data-fc-grad-stop': idx }}
                        onChange={(v) => {
                          const hex = normalizeHexColor(v)
                          if (!hex) return
                          applyCustomGrad(
                            gradAngle,
                            gradStops.map((c, i) => (i === idx ? hex : c)),
                            `bg-grad-${idx}`,
                          )
                        }}
                      />
                    )
                    if (idx !== 1 || gradStops.length < 3) return well
                    return (
                      <div key={idx} className={css.swW}>
                        {well}
                        {cornerDelBtn('data-fc-grad-del-stop', '', msg.gradDelMidStop, () =>
                          applyCustomGrad(gradAngle, [gradStops[0]!, gradStops[2]!]),
                        )}
                      </div>
                    )
                  })}
                  {gradStops.length < 3
                    ? iconOutlineBtn(
                        'data-fc-grad-add-stop',
                        msg.gradAddMidStop,
                        <IconPlusOutlineRegular size={13} />,
                        () =>
                          applyCustomGrad(gradAngle, [
                            gradStops[0]!,
                            midpointHex(gradStops[0]!, gradStops[1]!),
                            gradStops[1]!,
                          ]),
                      )
                    : null}
                  {iconOutlineBtn(
                    'data-fc-grad-reverse',
                    msg.gradReverse,
                    dshPath(13, SWAP_ICON_D),
                    () => applyCustomGrad(gradAngle, [...gradStops].reverse()),
                  )}
                  {smBtn(
                    'outline',
                    `${css.aB} ${css.f1}`,
                    isGradSaved ? msg.gradSavedBadge : msg.gradSaveBtn,
                    () => void handleSaveCustomGrad(),
                    {
                      'data-fc-grad-save': '',
                      disabled:
                        readOnly || !onSaveTheme || isGradSaved || !canSaveCustomGrad || savingGrad,
                    },
                  )}
                </div>
                {sliderRow(
                  msg.gradAngleLabel,
                  0,
                  355,
                  5,
                  gradAngle,
                  `${gradAngle}°`,
                  msg.sliderDblClickReset,
                  () => applyCustomGrad(135, gradStops),
                  (a) => applyCustomGrad(a, gradStops, 'slider-gradAngle'),
                  'gradAngle',
                )}
                <div>
                  {GRAD_ANGLES.map((deg) =>
                    tileBtn(
                      String(deg),
                      'data-fc-grad-angle',
                      gradAngle === deg,
                      `${deg}°`,
                      `${deg}°`,
                      () => applyCustomGrad(deg, gradStops),
                    ),
                  )}
                </div>
              </div>,
            )}
          </>
        ) : bgMode === 'solid' ? (
          <>
            {renderSwatchSection(msg.seriesGuose, GUOSE_THEMES)}
            <hr />
            {fieldBox(
              msg.customHexLabel,
              <div className={css.iR}>
                <ColorWell
                  color={hexInput}
                  fallback="#E8DEC8"
                  label={msg.customHexLabel}
                  onChange={(v) => applySolidColor(v, false)}
                  onBlur={(v) => recordRecentColor(v, true)}
                />
                <Input
                  className={css.f1}
                  data-fc-hex-input=""
                  aria-label={msg.customHexLabel}
                  value={hexInput}
                  onChange={(e) => {
                    const nextVal = e.target.value
                    setHexInput(nextVal)
                    if (/^#[0-9a-fA-F]{6}$/.test(nextVal)) {
                      applySolidColor(nextVal, true)
                    }
                  }}
                  onBlur={() => {
                    const normalized = normalizeHexColor(hexInput)
                    if (normalized) {
                      if (normalized !== currentSolidHex) applySolidColor(normalized, true)
                    } else {
                      setHexDraft(null)
                    }
                  }}
                />
              </div>,
            )}
            {recentColors.length > 0
              ? fieldBox(
                  msg.recentColorsLabel,
                  <div className={css.swG} data-fc-recent-colors="">
                    {recentColors.map((hex) => {
                      const active =
                        card.overrides?.background?.type === 'solid' &&
                        card.overrides.background.color.toUpperCase() === hex.toUpperCase()
                      return (
                        <button
                          key={hex}
                          type="button"
                          className={active ? css.swatchActive : undefined}
                          data-fc-recent-color={hex}
                          data-active={active ? '' : undefined}
                          aria-label={hex}
                          title={hex}
                          style={{ backgroundColor: hex }}
                          onClick={() => applySolidColor(hex, true)}
                        />
                      )
                    })}
                  </div>,
                )
              : null}
          </>
        ) : bgMode === 'paper' ? (
          renderSwatchSection(msg.seriesZhigan, ZHIGAN_THEMES)
        ) : (
          <>
            {uploadBtn(
              msg.imageBgUpload,
              'image/*',
              (files) => void handleUploadBgImage(files[0] ?? null),
              'md',
              true,
            )}
            {card.overrides?.background?.type === 'image' ? (
              <>
                <Button
                  variant="outline"
                  size="md"
                  className={`${css.headerActionBtn} ${css.fw}`}
                  data-fc-clear-bg=""
                  onClick={() => {
                    setBgModeOverride({ key: `${card.theme}:theme`, mode: 'image' })
                    commit((prev) => dropOverrideKey(prev, 'background'))
                  }}
                >
                  {msg.clearBgImage}
                </Button>
                <hr />
                {sliderRow(
                  msg.imageBlur,
                  0,
                  28,
                  1,
                  card.overrides.background.blur,
                  `${card.overrides.background.blur}px`,
                  msg.sliderDblClickReset,
                  () => commitBgImage({ blur: 10 }),
                  (blur) => commitBgImage({ blur }, 'slider-imgBlur'),
                )}
                {sliderRow(
                  msg.imageDim,
                  20,
                  75,
                  1,
                  Math.round(card.overrides.background.dim * 100),
                  `${Math.round(card.overrides.background.dim * 100)}%`,
                  msg.sliderDblClickReset,
                  () => commitBgImage({ dim: 0.42 }),
                  (pct) => commitBgImage({ dim: pct / 100 }, 'slider-imgDim'),
                )}
              </>
            ) : null}
          </>
        ),
      )}
    </>
  )
}
