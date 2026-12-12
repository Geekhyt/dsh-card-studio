import { IconSettingsOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import { useState } from 'react'
import type { TextAlignMode, TextDirectionMode } from '../../../shared/constants.ts'
import { FONT_PAIRINGS, LEGACY_ROLE_FONT_ALIAS, ROLE_FONT_CHOICES } from '../../../shared/fonts.ts'
import { type CardDocument, DEFAULT_TYPOGRAPHY, normalizeHexColor } from '../../../shared/schema.ts'
import { HIGHLIGHT_PRESETS, resolveHighlightStyle } from '../../../shared/themes.ts'
import { useCardMessages, useLocalePicker } from '../../i18n.ts'
import { preloadFontPair } from '../font-loader.ts'
import css from '../Studio.module.css'
import { fieldBox, ICON_CHEVRON_DOWN_12, optList, sectionBox, selectBox } from '../ui-kit.tsx'
import {
  commitCardSection,
  dropOverrideKey,
  hdrGhostBtn,
  type InspectorTabContext,
  segRow,
  sliderRow,
} from './inspector-helpers.tsx'

export function InspectorTextTab({ ctx }: { readonly ctx: InspectorTabContext }) {
  const {
    card,
    activePalette,
    customFonts,
    activePageIndex,
    loadingFontPair,
    commit,
    onOpenFontSettings,
  } = ctx
  const msg = useCardMessages()
  const { pick: pickLoc, pickLabel } = useLocalePicker()
  const [showRoleOverrides, setShowRoleOverrides] = useState(false)

  const activePage = card.content.pages[activePageIndex]
  const isVerticalDir = card.typography.direction === 'vertical'
  const activeHighlightColor = card.overrides?.highlightColor
  const activeHighlightResolved = resolveHighlightStyle(
    activeHighlightColor,
    activePalette.accent,
    activePalette.tone === 'dark',
  )
  const isYellowHighlight =
    !activeHighlightColor || activeHighlightColor.toUpperCase() === '#FACC15'
  const isCustomHighlightColor =
    !isYellowHighlight &&
    activeHighlightColor !== 'accent' &&
    !HIGHLIGHT_PRESETS.some(
      (p) => p.value !== null && p.value.toUpperCase() === activeHighlightColor.toUpperCase(),
    )

  const commitTypo = (patch: Partial<CardDocument['typography']>, coalesceKey?: string) =>
    commitCardSection(commit, 'typography', patch, coalesceKey)

  const setHighlightColor = (nextColor: string | null, coalesceKey?: string) => {
    if (nextColor === null) {
      commit((prev) => dropOverrideKey(prev, 'highlightColor'), {
        coalesceKey,
        keepEditing: true,
      })
    } else {
      commitCardSection(commit, 'overrides', { highlightColor: nextColor }, coalesceKey, true)
    }
  }

  const typoSlider = (
    label: string,
    min: number,
    max: number,
    step: number,
    key: 'fontSize' | 'letterSpacing' | 'lineHeight' | 'paragraphSpacing',
    display: string,
    scale = 100,
  ) =>
    sliderRow(
      label,
      min,
      max,
      step,
      Math.round(card.typography[key] * scale),
      display,
      msg.sliderDblClickReset,
      () => {
        if (card.typography[key] !== DEFAULT_TYPOGRAPHY[key]) {
          commitTypo({ [key]: DEFAULT_TYPOGRAPHY[key] })
        }
      },
      (v) => commitTypo({ [key]: v / scale }, `slider-${key}`),
      key,
    )

  return (
    <>
      {sectionBox(
        <>
          <div>
            {FONT_PAIRINGS.map((f) => {
              const active = card.typography.fontPair === f.id
              const warm = () =>
                void preloadFontPair(
                  f.id,
                  `${activePage?.title ?? ''}${activePage?.markdown.slice(0, 180) ?? ''}`,
                )
              return (
                <button
                  key={f.id}
                  type="button"
                  data-fc-font={f.id}
                  data-active={active ? '' : undefined}
                  data-loading={loadingFontPair === f.id ? '' : undefined}
                  onPointerEnter={warm}
                  onFocus={warm}
                  onClick={() => commitTypo({ fontPair: f.id })}
                >
                  <span style={{ fontFamily: f.titleFamily }}>
                    {pickLoc(f.nameZh, f.nameTw, f.nameEn)}
                  </span>
                  <span>{pickLoc(f.moodZh, f.moodTw, f.moodEn)}</span>
                </button>
              )
            })}
          </div>

          <div className={css.iH}>{msg.fontLicenseNote}</div>

          <hr />

          <button
            type="button"
            className={css.dB}
            aria-expanded={showRoleOverrides}
            onClick={() => setShowRoleOverrides((v) => !v)}
          >
            <span>{msg.roleOverrideToggle}</span>
            <span>{ICON_CHEVRON_DOWN_12}</span>
          </button>

          {showRoleOverrides ? (
            <div className={css.fL}>
              {(
                [
                  ['titleFontOverride', msg.roleFontTitle],
                  ['bodyFontOverride', msg.roleFontBody],
                ] as const
              ).map(([field, label]) => {
                const rawVal = card.typography[field] ?? ''
                const matchedCustom = rawVal
                  ? customFonts.find((cf) => cf.id === rawVal || cf.family === rawVal)
                  : undefined
                const selectVal = matchedCustom
                  ? matchedCustom.id
                  : (LEGACY_ROLE_FONT_ALIAS[rawVal] ?? rawVal)
                return (
                  <div key={field}>
                    <span className={css.fLb}>{label}</span>
                    {selectBox(
                      label,
                      selectVal,
                      (e) => commitTypo({ [field]: e.target.value || null }),
                      <>
                        <option value="">{msg.roleFontFollow}</option>
                        {optList(
                          ROLE_FONT_CHOICES,
                          (c) => c.id,
                          (c) => pickLoc(c.label, c.labelTw, c.labelEn ?? c.label),
                        )}
                        {optList(
                          customFonts,
                          (cf) => cf.id,
                          (cf) => `${cf.family} (${msg.localFontBadge})`,
                        )}
                      </>,
                      true,
                      field,
                    )}
                  </div>
                )
              })}
            </div>
          ) : null}
        </>,
        msg.fontPairLabel,
        onOpenFontSettings
          ? hdrGhostBtn(msg.manageFonts, onOpenFontSettings, {
              icon: <IconSettingsOutlineRegular size={12} />,
              'data-fc-open-font-settings': '',
            })
          : null,
      )}

      {sectionBox(
        <>
          <div className={css.field}>
            {typoSlider(
              msg.fontSizeLabel,
              12,
              40,
              1,
              'fontSize',
              `${card.typography.fontSize}px`,
              1,
            )}
            {typoSlider(
              msg.letterSpacingLabel,
              -5,
              20,
              1,
              'letterSpacing',
              `${Math.round(card.typography.letterSpacing * 100)}%`,
            )}
            {typoSlider(
              msg.lineHeightLabel,
              130,
              220,
              5,
              'lineHeight',
              card.typography.lineHeight.toFixed(2),
            )}
            {typoSlider(
              msg.paragraphSpacingLabel,
              40,
              160,
              10,
              'paragraphSpacing',
              `${Math.round(card.typography.paragraphSpacing * 100)}%`,
            )}
          </div>

          <hr />

          {segRow<TextAlignMode>(
            msg.alignLabel,
            card.typography.align,
            [
              ['left', msg.alignLeft],
              ['center', msg.alignCenter],
              ['right', msg.alignRight],
              ['justify', msg.alignJustify],
            ],
            (align) => commitTypo({ align }),
            false,
            undefined,
            isVerticalDir,
          )}

          {segRow<TextDirectionMode>(
            msg.directionLabel,
            card.typography.direction === 'vertical' ? 'vertical' : 'horizontal',
            [
              ['horizontal', msg.dirHorizontal],
              ['vertical', msg.dirVertical],
            ],
            (direction) => commitTypo({ direction }),
            false,
            'data-fc-dir',
          )}

          {fieldBox(
            msg.highlightColorLabel,
            <div data-fc-highlight-colors="">
              {HIGHLIGHT_PRESETS.map((preset) => {
                const active =
                  preset.value === null
                    ? isYellowHighlight
                    : activeHighlightColor?.toUpperCase() === preset.value.toUpperCase()
                const label = pickLabel(preset)
                const bgColor = preset.previewHex ?? activePalette.accent
                return (
                  <button
                    key={preset.id}
                    type="button"
                    data-fc-hl-color={preset.id}
                    aria-label={label}
                    aria-pressed={active}
                    title={label}
                    className={active ? css.swatchActive : undefined}
                    style={{ backgroundColor: bgColor }}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setHighlightColor(preset.value)}
                  />
                )
              })}
              <div
                className={`${css.hlSwatchCustom} ${isCustomHighlightColor ? css.swatchActive : ''}`}
                style={
                  isCustomHighlightColor
                    ? { background: activeHighlightResolved.resolvedHex }
                    : undefined
                }
                title={msg.highlightCustomLabel}
              >
                <input
                  type="color"
                  data-fc-hl-custom=""
                  aria-label={msg.highlightCustomLabel}
                  value={activeHighlightResolved.resolvedHex}
                  onChange={(e) => {
                    const normalized = normalizeHexColor(e.target.value)
                    if (normalized) setHighlightColor(normalized, 'hl-custom-color')
                  }}
                />
              </div>
            </div>,
          )}
        </>,
        msg.typographySectionTitle,
        hdrGhostBtn(msg.resetTextBtn, () =>
          commit((prev) => ({
            ...prev,
            typography: {
              ...DEFAULT_TYPOGRAPHY,
              fontPair: prev.typography.fontPair,
            },
          })),
        ),
      )}
    </>
  )
}
