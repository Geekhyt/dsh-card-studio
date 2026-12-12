import {
  IconBrowseOutlineRegular,
  IconChecklistOutlineRegular,
  IconEditOutlineRegular,
  IconLayersOutlineRegular,
  IconQuestionOutlineRegular,
  Input,
} from '@deepseek-ai/dsh-client-ui-primitives'
import { type ReactNode, useState } from 'react'
import {
  appendWorkspaceQuery,
  CUSTOM_SIZE_MAX_PX,
  CUSTOM_SIZE_MIN_PX,
  CUSTOM_SIZE_SUGGESTIONS,
  clampCustomPx,
  DEFAULT_CUSTOM_HEIGHT,
  DEFAULT_CUSTOM_WIDTH,
  type DensityLevel,
  MAX_SAVED_CUSTOM_SIZES,
  resolveCardCanvas,
  type SavedCustomSize,
  SIZE_PRESETS,
  type SizePresetId,
  type SurfaceMode,
} from '../../../shared/constants.ts'
import { reorderItems } from '../../../shared/image-layout.ts'
import {
  type CardDocument,
  type CardImageItem,
  type ImageAspectMode,
  type ImageColsMode,
  type ImageFitMode,
  type TemplateId,
  updateCardPage,
} from '../../../shared/schema.ts'
import { TEMPLATES } from '../../../shared/templates.ts'
import { useCardMessages, useLocalePicker } from '../../i18n.ts'
import { filterImageFiles } from '../image-upload.ts'
import css from '../Studio.module.css'
import {
  dshPath,
  dshSvg,
  fieldBox,
  ICON_CHEVRON_DOWN_12,
  ICON_CLOSE_11,
  quoteIcon,
  removableChip,
  sectionBox,
  smBtn,
  switchRow,
  uploadBtn,
  useReorderDrag,
} from '../ui-kit.tsx'
import {
  commitCardSection,
  type InspectorTabContext,
  iconOutlineBtn,
  rangeInput,
  SWAP_ICON_D,
  segRow,
  tileBtn,
} from './inspector-helpers.tsx'

function fullOutlineBtn(
  attr: `data-${string}`,
  label: ReactNode,
  onClick: () => void,
  active = false,
  pressed?: boolean,
) {
  return smBtn(
    'outline',
    `${css.aB} ${css.fw}${active ? ` ${css.toggleBtnActive}` : ''}`,
    label,
    onClick,
    { [attr]: '', ...(pressed !== undefined ? { 'aria-pressed': pressed } : undefined) },
  )
}

const TEMPLATE_ICONS: Readonly<Record<TemplateId, ReactNode>> = {
  note: <IconEditOutlineRegular size={16} />,
  quote: quoteIcon(16),
  article: <IconBrowseOutlineRegular size={16} />,
  qa: <IconQuestionOutlineRegular size={16} />,
  list: <IconChecklistOutlineRegular size={16} />,
  cover: <IconLayersOutlineRegular size={16} />,
  post: dshSvg(
    16,
    <>
      <rect x="1.75" y="2.25" width="12.5" height="11.5" rx="1.5" />
      <circle cx="4.75" cy="5.5" r="1.35" />
      <path d="M7.5 5.5h4.25M3.75 9.25h8.5M3.75 11.5h5.5" />
    </>,
  ),
}

function clampAspectPair(primary: number, factor: number): readonly [number, number] {
  const derived = Math.round(primary * factor)
  const limit =
    derived < CUSTOM_SIZE_MIN_PX
      ? CUSTOM_SIZE_MIN_PX
      : derived > CUSTOM_SIZE_MAX_PX
        ? CUSTOM_SIZE_MAX_PX
        : 0
  return limit ? [clampCustomPx(limit / factor, primary), limit] : [primary, derived]
}

function resolveCustomPair(
  axis: 'w' | 'h',
  rawW: unknown,
  rawH: unknown,
  fallbackW: number,
  fallbackH: number,
  ratio: number | null,
): { readonly width: number; readonly height: number } {
  const width = clampCustomPx(rawW, fallbackW)
  const height = clampCustomPx(rawH, fallbackH)
  if (ratio !== null && Number.isFinite(ratio) && ratio > 0) {
    if (axis === 'w') {
      const [w, h] = clampAspectPair(width, 1 / ratio)
      return { width: w, height: h }
    }
    const [h, w] = clampAspectPair(height, ratio)
    return { width: w, height: h }
  }
  return { width, height }
}

export function InspectorLayoutTab({ ctx }: { readonly ctx: InspectorTabContext }) {
  const {
    card,
    settings,
    canvas,
    exportDims,
    pageCount,
    activePageIndex,
    activePageOverflow,
    workspaceDir,
    commit,
    onAddImages,
    onSplitOverflowPage,
    onUpdateSettings,
  } = ctx
  const msg = useCardMessages()
  const { pick: pickLoc, pickLabel } = useLocalePicker()

  const activePage = card.content.pages[activePageIndex]
  const activePageImages = activePage?.images ?? card.content.images
  const updateActiveImages = (fn: (imgs: readonly CardImageItem[]) => readonly CardImageItem[]) =>
    commit((prev) =>
      updateCardPage(prev, activePageIndex, (pg) => ({ ...pg, images: fn(pg.images) })),
    )
  const hasInlineImages = activePageImages.length > 0
  const [inlineImagesState, setInlineImagesState] = useState<{
    readonly hasImages: boolean
    readonly open: boolean
  } | null>(null)
  const showInlineImages =
    inlineImagesState?.hasImages === hasInlineImages ? inlineImagesState.open : hasInlineImages
  const setShowInlineImages = (next: boolean) =>
    setInlineImagesState({ hasImages: hasInlineImages, open: next })

  const [imgDropActive, setImgDropActive] = useState(false)
  const thumbDragProps = useReorderDrag(
    'application/x-fc-img-idx',
    activePageImages.length > 1,
    (from, to) => updateActiveImages((imgs) => reorderItems(imgs, from, to)),
  )

  const [customDraft, setCustomDraft] = useState<{
    readonly baseKey: string
    readonly w: string
    readonly h: string
  } | null>(null)
  const [lockedRatio, setLockedRatio] = useState<number | null>(null)

  const curW = canvas.targetWidth
  const curH = canvas.targetHeight ?? DEFAULT_CUSTOM_HEIGHT
  const currentDimKey = `${canvas.targetWidth}x${canvas.targetHeight ?? ''}`
  const activeDraft = customDraft?.baseKey === currentDimKey ? customDraft : null
  const savedCustomSizes = settings.savedCustomSizes ?? []
  const customWidthInputValue = activeDraft?.w ?? String(curW)
  const customHeightInputValue = activeDraft?.h ?? String(curH)
  const densities: readonly (readonly [DensityLevel, string])[] = [
    ['compact', msg.densityCompact],
    ['medium', msg.densityMedium],
    ['spacious', msg.densitySpacious],
  ]

  const commitOverrides = (patch: Partial<NonNullable<CardDocument['overrides']>>) =>
    commitCardSection(commit, 'overrides', patch)
  const commitElements = (patch: Partial<CardDocument['elements']>, coalesceKey?: string) =>
    commitCardSection(commit, 'elements', patch, coalesceKey)

  const applyTemplate = (tpl: TemplateId) => {
    const center = tpl === 'quote' || tpl === 'cover'
    commit((prev) => ({
      ...prev,
      template: tpl,
      typography:
        center || prev.template === 'quote' || prev.template === 'cover'
          ? { ...prev.typography, align: center ? 'center' : 'left' }
          : prev.typography,
    }))
  }

  const applySize = (s: SizePresetId) => {
    setCustomDraft(null)
    commit((prev) => {
      if (s === 'custom') {
        const current = resolveCardCanvas(prev.size)
        return {
          ...prev,
          size: {
            preset: 'custom',
            customWidth: current.targetWidth,
            customHeight: current.targetHeight ?? DEFAULT_CUSTOM_HEIGHT,
          },
        }
      }
      return {
        ...prev,
        size: { preset: s },
      }
    })
  }

  const commitCustomSize = (customWidth: number, customHeight: number) =>
    commit((prev) => ({
      ...prev,
      size: { preset: 'custom', customWidth, customHeight },
    }))

  const applyCustomDimensions = (width: number, height: number) => {
    const nextW = clampCustomPx(width, DEFAULT_CUSTOM_WIDTH)
    const nextH = clampCustomPx(height, DEFAULT_CUSTOM_HEIGHT)
    setCustomDraft(null)
    if (lockedRatio !== null) setLockedRatio(nextW / nextH)
    commitCustomSize(nextW, nextH)
  }

  const handleCustomDimChange = (axis: 'w' | 'h', raw: string) => {
    const baseW = activeDraft?.w ?? String(curW)
    const baseH = activeDraft?.h ?? String(curH)
    setCustomDraft(
      axis === 'w'
        ? { baseKey: currentDimKey, w: raw, h: baseH }
        : { baseKey: currentDimKey, w: baseW, h: raw },
    )
  }

  const resolveActiveDraftDimensions = (
    explicitAxis?: 'w' | 'h',
  ): { readonly width: number; readonly height: number } => {
    if (!activeDraft) return { width: curW, height: curH }
    const axis: 'w' | 'h' =
      explicitAxis ?? (activeDraft.h !== String(curH) && activeDraft.w === String(curW) ? 'h' : 'w')
    return resolveCustomPair(axis, activeDraft.w, activeDraft.h, curW, curH, lockedRatio)
  }

  const handleCustomDimCommit = (axis: 'w' | 'h') => {
    if (!activeDraft) return
    const { width, height } = resolveActiveDraftDimensions(axis)
    setCustomDraft(null)
    commitCustomSize(width, height)
  }

  const handleCustomSwap = () => {
    const { width, height } = resolveActiveDraftDimensions()
    setCustomDraft(null)
    if (lockedRatio !== null) setLockedRatio(height / width)
    commitCustomSize(height, width)
  }

  const handleToggleLockRatio = () => {
    if (lockedRatio !== null) {
      setLockedRatio(null)
      return
    }
    const { width, height } = resolveActiveDraftDimensions()
    setLockedRatio(width / height)
  }

  const handleSaveCustomSize = () => {
    const { width, height } = resolveActiveDraftDimensions()
    setCustomDraft(null)
    if (
      card.size.preset !== 'custom' ||
      width !== canvas.targetWidth ||
      height !== canvas.targetHeight
    ) {
      commitCustomSize(width, height)
    }
    const entry: SavedCustomSize = {
      id: `cs_${width}x${height}`,
      label: `${width}×${height}`,
      width,
      height,
    }
    const next = [
      entry,
      ...savedCustomSizes.filter((item) => !(item.width === width && item.height === height)),
    ].slice(0, MAX_SAVED_CUSTOM_SIZES)
    void onUpdateSettings({ savedCustomSizes: next })
  }

  const handleDeleteSavedCustomSize = (id: string) => {
    void onUpdateSettings({
      savedCustomSizes: savedCustomSizes.filter((item) => item.id !== id),
    })
  }

  const sizeHint = (s: (typeof SIZE_PRESETS)[number]) =>
    pickLoc(s.platformHintZh, s.platformHintTw, s.platformHintEn)

  const renderSizeTile = (id: SizePresetId, label: string, hint?: string) =>
    tileBtn(id, 'data-fc-size', card.size.preset === id, hint, label, () => applySize(id))

  const renderDimInput = (axis: 'w' | 'h', label: string, value: string) => (
    <Input
      className={css.fw}
      type="number"
      min={CUSTOM_SIZE_MIN_PX}
      max={CUSTOM_SIZE_MAX_PX}
      {...(axis === 'w' ? { 'data-fc-custom-w': '' } : { 'data-fc-custom-h': '' })}
      aria-label={label}
      value={value}
      onChange={(e) => handleCustomDimChange(axis, e.target.value)}
      onBlur={() => handleCustomDimCommit(axis)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') handleCustomDimCommit(axis)
      }}
    />
  )

  return (
    <>
      {sectionBox(
        <>
          {fieldBox(
            msg.sizeCoreGroup,
            <div>
              {SIZE_PRESETS.filter((s) => s.tier === 'core').map((s) =>
                renderSizeTile(
                  s.id,
                  pickLoc(s.shortLabel, s.shortLabelTw, s.shortLabelEn ?? s.shortLabel),
                  sizeHint(s),
                ),
              )}
            </div>,
          )}

          {fieldBox(
            msg.sizeSocialGroup,
            <div className={css.iG2}>
              {SIZE_PRESETS.filter((s) => s.tier === 'social').map((s) =>
                renderSizeTile(s.id, pickLabel(s), sizeHint(s)),
              )}
              {renderSizeTile('custom', msg.sizeCustomLabel)}
            </div>,
          )}

          {card.size.preset === 'custom' ? (
            <div data-fc-custom-panel="">
              {fieldBox(
                `${msg.customWidthLabel} × ${msg.customHeightLabel}`,
                <div>
                  {renderDimInput('w', msg.customWidthLabel, customWidthInputValue)}
                  <span aria-hidden="true">×</span>
                  {renderDimInput('h', msg.customHeightLabel, customHeightInputValue)}
                </div>,
                msg.customRangeHint,
              )}

              <div>
                {iconOutlineBtn(
                  'data-fc-custom-swap',
                  msg.customSwap,
                  dshPath(13, SWAP_ICON_D),
                  handleCustomSwap,
                )}
                {fullOutlineBtn(
                  'data-fc-custom-lock',
                  lockedRatio !== null ? msg.customRatioLocked : msg.customRatioLock,
                  handleToggleLockRatio,
                  lockedRatio !== null,
                  lockedRatio !== null,
                )}
                {fullOutlineBtn('data-fc-custom-save', msg.customSaveBtn, handleSaveCustomSize)}
              </div>

              {fieldBox(
                msg.customSuggestionsLabel,
                <div className={css.iG2}>
                  {CUSTOM_SIZE_SUGGESTIONS.map((sug) =>
                    tileBtn(
                      sug.id,
                      'data-fc-custom-suggestion',
                      canvas.targetWidth === sug.width && canvas.targetHeight === sug.height,
                      `${sug.width}×${sug.height}`,
                      pickLabel(sug),
                      () => applyCustomDimensions(sug.width, sug.height),
                    ),
                  )}
                </div>,
              )}

              {savedCustomSizes.length > 0
                ? fieldBox(
                    msg.customSavedLabel,
                    <div className={css.cR}>
                      {savedCustomSizes.map((item) =>
                        removableChip(
                          item.id,
                          item.label,
                          msg.deleteCard,
                          () => handleDeleteSavedCustomSize(item.id),
                          undefined,
                          canvas.targetWidth === item.width && canvas.targetHeight === item.height,
                          false,
                          item.id,
                          () => applyCustomDimensions(item.width, item.height),
                        ),
                      )}
                    </div>,
                  )
                : null}
            </div>
          ) : null}
        </>,
        msg.sizeLabel,
        undefined,
        `${exportDims.width}×${exportDims.height ?? msg.autoHeight}`,
      )}

      {sectionBox(
        <div>
          {TEMPLATES.map((t) => {
            const active = card.template === t.id
            const label = pickLabel(t)
            return (
              <button
                key={t.id}
                type="button"
                data-fc-template={t.id}
                data-active={active ? '' : undefined}
                onClick={() => applyTemplate(t.id as TemplateId)}
              >
                <span aria-hidden="true">{TEMPLATE_ICONS[t.id]}</span>
                <span>{label}</span>
              </button>
            )
          })}
        </div>,
        msg.templateLabel,
      )}

      {sectionBox(
        <>
          {segRow<SurfaceMode>(
            msg.surfaceLabel,
            card.surface,
            [
              ['frosted', msg.surfaceFrosted],
              ['solid', msg.surfaceSolid],
              ['none', msg.surfaceNone],
            ],
            (surface) => commit((prev) => ({ ...prev, surface })),
          )}

          {(['padding', 'radius'] as const).map((k) =>
            segRow<DensityLevel>(
              k === 'padding' ? msg.paddingLabel : msg.radiusLabel,
              card.overrides?.[k] ?? 'medium',
              densities,
              (d) => commitOverrides({ [k]: d }),
              false,
              undefined,
              k === 'radius' && card.surface === 'none',
            ),
          )}

          <hr />

          {switchRow(msg.elTitle, card.elements.showTitle, (checked) =>
            commitElements({ showTitle: checked }),
          )}

          {activePageOverflow
            ? fullOutlineBtn('data-fc-split-overflow', msg.overflowSplitBtn, onSplitOverflowPage)
            : null}

          <hr />

          <button
            type="button"
            className={css.dB}
            data-fc-inline-images-toggle=""
            aria-expanded={showInlineImages}
            onClick={() => setShowInlineImages(!showInlineImages)}
          >
            <span>{pageCount > 1 ? msg.pageImagesLabel(activePageIndex + 1) : msg.elImages}</span>
            <span>
              <span className={css.sCm}>{activePageImages.length} / 9</span>
              {ICON_CHEVRON_DOWN_12}
            </span>
          </button>

          {showInlineImages ? (
            <div className={css.fL}>
              <div
                data-fc-img-dropzone=""
                data-active={imgDropActive ? '' : undefined}
                onDragOver={(e) => {
                  if (!Array.from(e.dataTransfer.types).includes('Files')) return
                  e.preventDefault()
                  e.dataTransfer.dropEffect = 'copy'
                  if (!imgDropActive) setImgDropActive(true)
                }}
                onDragLeave={() => setImgDropActive(false)}
                onDrop={(e) => {
                  setImgDropActive(false)
                  const dropped = filterImageFiles(e.dataTransfer.files)
                  if (dropped.length === 0) return
                  e.preventDefault()
                  e.stopPropagation()
                  onAddImages(dropped)
                }}
              >
                {uploadBtn(
                  msg.elImagesAdd,
                  'image/*',
                  (files) => onAddImages(files),
                  'md',
                  true,
                  true,
                  activePageImages.length >= 9,
                )}
              </div>

              {activePageImages.length > 0 ? (
                <>
                  <div>
                    {activePageImages.map((img, idx) => (
                      <div key={img.id} data-fc-img-thumb={img.id} {...thumbDragProps(idx)}>
                        <img
                          src={appendWorkspaceQuery(img.src, workspaceDir)}
                          alt={img.alt ?? ''}
                          draggable={false}
                        />
                        {activePageImages.length > 1 ? <span>{idx + 1}</span> : null}
                        <button
                          type="button"
                          aria-label={msg.deleteCard}
                          onClick={() =>
                            updateActiveImages((imgs) => imgs.filter((it) => it.id !== img.id))
                          }
                        >
                          {ICON_CLOSE_11}
                        </button>
                      </div>
                    ))}
                  </div>

                  {segRow<'top' | 'bottom'>(
                    msg.imgPosLabel,
                    card.elements.imagePosition,
                    [
                      ['top', msg.imgPosTop],
                      ['bottom', msg.imgPosBottom],
                    ],
                    (imagePosition) => commitElements({ imagePosition }),
                    false,
                    'data-fc-img-pos',
                  )}

                  {segRow<ImageAspectMode>(
                    msg.imgAspectLabel,
                    card.elements.imageAspect ?? 'auto',
                    [
                      ['auto', msg.imgAspectAuto],
                      ['16:9', '16:9'],
                      ['4:3', '4:3'],
                      ['1:1', '1:1'],
                      ['3:4', '3:4'],
                    ],
                    (imageAspect) => commitElements({ imageAspect, imageHeight: null }),
                    true,
                    'data-fc-img-aspect',
                  )}

                  {segRow<ImageFitMode>(
                    msg.imgFitLabel,
                    card.elements.imageFit ?? 'cover',
                    [
                      ['cover', msg.imgFitCover],
                      ['contain', msg.imgFitContain],
                    ],
                    (imageFit) => commitElements({ imageFit }),
                    false,
                    'data-fc-img-fit',
                  )}

                  {activePageImages.length >= 2
                    ? segRow<string>(
                        msg.imgColsLabel,
                        String(card.elements.imageCols ?? 'auto'),
                        [
                          ['auto', msg.imgColsAuto],
                          ['1', '1'],
                          ['2', '2'],
                          ['3', '3'],
                        ],
                        (val) =>
                          commitElements({
                            imageCols: val === 'auto' ? 'auto' : (Number(val) as ImageColsMode),
                          }),
                        true,
                        'data-fc-img-cols',
                      )
                    : null}

                  {fieldBox(
                    msg.imgScaleLabel,
                    rangeInput(
                      40,
                      100,
                      5,
                      card.elements.imageScale ?? 100,
                      msg.imgScaleLabel,
                      msg.sliderDblClickReset,
                      () => {
                        if ((card.elements.imageScale ?? 100) !== 100) {
                          commitElements({ imageScale: 100 })
                        }
                      },
                      (v) => commitElements({ imageScale: v }, 'slider-imgScale'),
                      { 'data-fc-img-scale': '' },
                    ),
                    `${card.elements.imageScale ?? 100}%`,
                  )}

                  {card.elements.imageHeight != null
                    ? fullOutlineBtn(
                        'data-fc-insp-img-reset-h',
                        `${msg.imgResetSize} (${card.elements.imageHeight}px)`,
                        () => commitElements({ imageHeight: null }),
                      )
                    : null}

                  {(['imageGap', 'imageRadius'] as const).map((k) =>
                    segRow<DensityLevel>(
                      k === 'imageGap' ? msg.imgGapLabel : msg.imgRadiusLabel,
                      card.elements[k],
                      densities,
                      (d) => commitElements({ [k]: d }),
                    ),
                  )}
                </>
              ) : null}
            </div>
          ) : null}
        </>,
        msg.surfaceSpacingSectionTitle,
      )}
    </>
  )
}
