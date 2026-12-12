import {
  IconPlusOutlineRegular,
  IconTrashOutlineRegular,
  Input,
  Pill,
} from '@deepseek-ai/dsh-client-ui-primitives'
import { useRef, useState } from 'react'
import {
  appendWorkspaceQuery,
  type BuiltinSizePresetId,
  type ExportFormat,
  type ExportScale,
  SIZE_PRESETS,
} from '../../shared/constants.ts'
import { FONT_PAIRINGS, formatCustomFontFamily } from '../../shared/fonts.ts'
import type { CardStudioMessages } from '../../shared/i18n.ts'
import {
  type AvatarMode,
  type AvatarShape,
  type BrandProfile,
  type CustomFontEntry,
  localizeBrandDefaults,
  pickBrand,
  type TemplateId,
  type ThemeDefinition,
  type UserSettings,
} from '../../shared/schema.ts'
import { TEMPLATES } from '../../shared/templates.ts'
import {
  GUOSE_THEMES,
  MOSE_THEMES,
  NIHONG_THEMES,
  TIANGUANG_THEMES,
  ZHIGAN_THEMES,
} from '../../shared/themes.ts'
import { cardApi } from '../api-client.ts'
import {
  useCustomFontsLoader,
  useDebouncedCallback,
  useLatestRef,
  useScrollIntoViewOnce,
  useWindowKeydown,
} from '../dom-hooks.ts'
import { setLocalePreference, useCardMessages, useLocalePicker } from '../i18n.ts'
import { getHostBridge } from '../studio-bus.ts'
import { processAndUploadImage } from './image-upload.ts'
import css from './Studio.module.css'
import {
  arrayBufferToBase64,
  brandDefaultLabels,
  localizeExportError,
  useBusyIds,
} from './studio-utils.ts'
import {
  ActionErrorBanner,
  AvatarControls,
  ConfirmPair,
  EXPORT_FORMAT_ITEMS,
  exportScaleItems,
  fieldBox,
  optList,
  ReadOnlyBanner,
  removableChip,
  StudioTopBar,
  sectionBox,
  segControl,
  selectBox,
  smBtn,
  uploadBtn,
} from './ui-kit.tsx'

const MAX_FONT_BYTES = 24 * 1024 * 1024
const ALLOWED_FONT_EXT_RE = /\.(?:ttf|otf|woff2)$/i
const BRAND_DEBOUNCE_MS = 150
const invalidFontBytes = (bytes: number): boolean => bytes <= 0 || bytes > MAX_FONT_BYTES

function fontErrMsg(err: unknown, msg: CardStudioMessages): string {
  const raw = err instanceof Error ? err.message : String(err)
  const mapped = (
    {
      INVALID_FONT_SIZE: msg.errInvalidFontSize,
      INVALID_FONT_DATA: msg.errInvalidFontData,
      UNSUPPORTED_FONT_FORMAT: msg.errUnsupportedFontFormat,
      READ_ONLY_WORKSPACE: msg.errReadOnlyWorkspace,
    } as Record<string, string>
  )[raw]
  return mapped ?? localizeExportError(raw, msg)
}

export interface SettingsViewProps {
  readonly embedded?: boolean
  readonly settings: UserSettings
  readonly customThemes: readonly ThemeDefinition[]
  readonly customFonts: readonly CustomFontEntry[]
  readonly fontTotalBytes: number
  readonly readOnly?: boolean
  readonly actionError?: boolean
  readonly workspaceDir?: string
  readonly backLabel?: string
  readonly focusSection?: 'fonts'
  readonly onDismissActionError?: () => void
  readonly onBack?: () => void
  readonly onUpdateSettings: (patch: Partial<UserSettings>, migrateCards?: boolean) => Promise<void>
  readonly onDeleteTheme: ((id: string) => Promise<boolean>) | ((id: string) => Promise<void>)
  readonly onRefreshFonts: () => Promise<void>
}

export function SettingsView({
  embedded = false,
  settings,
  customThemes,
  customFonts,
  fontTotalBytes,
  readOnly = false,
  actionError = false,
  workspaceDir,
  backLabel,
  focusSection,
  onDismissActionError,
  onBack,
  onUpdateSettings,
  onDeleteTheme,
  onRefreshFonts,
}: SettingsViewProps) {
  const msg = useCardMessages()
  const { pick: pickLoc, pickLabel, pickTheme: themeName } = useLocalePicker()
  const settingsRef = useLatestRef(settings)
  const [brandDraft, setBrandDraft] = useState<{
    readonly id: string
    readonly patch: Partial<BrandProfile>
    readonly tick: number
  } | null>(null)
  const brandDraftRef = useLatestRef(brandDraft)
  const brandDefaults = brandDefaultLabels(msg)
  const rawEffectiveBrands = brandDraft
    ? settings.brands.map((b) => (b.id === brandDraft.id ? { ...b, ...brandDraft.patch } : b))
    : settings.brands
  const effectiveBrands = rawEffectiveBrands.map((b) => localizeBrandDefaults(b, brandDefaults))
  const activeBrand = pickBrand(effectiveBrands, settings.activeBrandId)
  const [pendingStorageMode, setPendingStorageMode] = useState<'workspace' | 'global' | null>(null)
  const [confirmAction, setConfirmAction] = useState<'brand' | 'fonts' | null>(null)
  const [avatarFeedback, setAvatarFeedback] = useState<string | null>(null)
  const [fontFeedback, setFontFeedback] = useState<{
    readonly text: string
    readonly ok: boolean
  } | null>(null)
  const fontsSectionRef = useRef<HTMLDivElement | null>(null)
  const { isBusy: isDeletingTheme, runWithBusyId: runThemeDelete } = useBusyIds()

  const handleDeleteTheme = async (id: string) => {
    if (readOnly) return
    await runThemeDelete(id, () => Promise.resolve(onDeleteTheme(id)))
  }

  useCustomFontsLoader(customFonts)
  useScrollIntoViewOnce(fontsSectionRef, focusSection === 'fonts')

  useWindowKeydown(
    (e) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        setConfirmAction(null)
        setPendingStorageMode(null)
      }
    },
    confirmAction !== null || pendingStorageMode !== null,
    true,
  )

  const applyDraftBrands = (
    brands: readonly BrandProfile[],
    extraId?: string,
    extraPatch?: Partial<BrandProfile>,
  ): BrandProfile[] | null => {
    const cur = brandDraftRef.current
    if (!cur && !extraId) return null
    return brands.map((b) => {
      let next = cur && b.id === cur.id ? { ...b, ...cur.patch } : b
      if (extraId && b.id === extraId && extraPatch) next = { ...next, ...extraPatch }
      return next
    })
  }

  const commitBrands = (
    extra?: Partial<UserSettings>,
    targetId?: string,
    targetPatch?: Partial<BrandProfile>,
  ) => {
    brandDebounce.cancel()
    const nextBrands =
      extra?.brands !== undefined
        ? null
        : applyDraftBrands(settingsRef.current.brands, targetId, targetPatch)
    brandDraftRef.current = null
    setBrandDraft(null)
    if (!nextBrands && !extra) return
    void onUpdateSettings({ ...(nextBrands ? { brands: nextBrands } : {}), ...(extra ?? {}) })
  }

  const brandDebounce = useDebouncedCallback(
    brandDraft ? `${brandDraft.id}:${brandDraft.tick}` : 'idle',
    BRAND_DEBOUNCE_MS,
    () => commitBrands(),
    brandDraft !== null,
    true,
  )

  const patchBrandText = (patch: Partial<BrandProfile>) => {
    const cur = brandDraftRef.current
    const nextPatch = cur && cur.id === activeBrand.id ? { ...cur.patch, ...patch } : { ...patch }
    const next = { id: activeBrand.id, patch: nextPatch, tick: (cur?.tick ?? 0) + 1 }
    brandDraftRef.current = next
    setBrandDraft(next)
  }

  const patchBrand = (patch: Partial<BrandProfile>) =>
    commitBrands(undefined, activeBrand.id, patch)

  const currentMergedBrands = () =>
    applyDraftBrands(settingsRef.current.brands) ?? settingsRef.current.brands

  const addBrand = () => {
    setAvatarFeedback(null)
    const merged = currentMergedBrands()
    const base = localizeBrandDefaults(
      pickBrand(merged, settingsRef.current.activeBrandId),
      brandDefaults,
    )
    const id = `brand_${Date.now().toString(36)}`
    commitBrands({
      brands: [...merged, { ...base, id, name: msg.settingsBrandDefaultName(merged.length + 1) }],
      activeBrandId: id,
    })
  }

  const deleteActiveBrand = () => {
    const merged = currentMergedBrands()
    if (merged.length <= 1) return
    setAvatarFeedback(null)
    const remaining = merged.filter((b) => b.id !== activeBrand.id)
    commitBrands({ brands: remaining, activeBrandId: remaining[0]!.id })
  }

  const handleAvatarUpload = async (file: File | null) => {
    if (!file) return
    const targetBrandId = activeBrand.id
    setAvatarFeedback(null)
    const src = await processAndUploadImage(file, { maxEdge: 256, readOnly, workspaceDir })
    if (src) {
      commitBrands(undefined, targetBrandId, { avatarImage: src, avatarMode: 'image' })
    } else {
      setAvatarFeedback(msg.imgInvalidNotice)
    }
  }

  const failFont = (text: string) => setFontFeedback({ text, ok: false })

  const runFontAction = async (fn: () => Promise<unknown>) => {
    if (readOnly) return
    setFontFeedback(null)
    try {
      await fn()
      await onRefreshFonts()
    } catch (err) {
      failFont(fontErrMsg(err, msg))
    }
  }

  const handleFontFileUpload = async (file: File | null) => {
    if (readOnly || !file) return
    setFontFeedback(null)
    if (!ALLOWED_FONT_EXT_RE.test(file.name)) return failFont(msg.errUnsupportedFontFormat)
    if (invalidFontBytes(file.size)) return failFont(msg.errInvalidFontSize)
    const buf = await file.arrayBuffer()
    if (invalidFontBytes(buf.byteLength)) return failFont(msg.errInvalidFontSize)
    const family = file.name.replace(ALLOWED_FONT_EXT_RE, '').trim() || msg.customFontFallback
    await runFontAction(async () => {
      await cardApi.importFont({
        family,
        fileName: file.name,
        base64Data: arrayBufferToBase64(buf),
      })
      setFontFeedback({ text: msg.settingsFontImported(family), ok: true })
    })
  }

  const deleteFonts = (id: string) => runFontAction(() => cardApi.deleteFont(id))

  const avatarMode: AvatarMode =
    activeBrand.avatarMode ?? (activeBrand.avatarImage ? 'image' : 'text')
  const avatarShape: AvatarShape = activeBrand.avatarShape ?? 'circle'

  const applyStorageMode = (migrate?: boolean) => {
    const target = pendingStorageMode
    setPendingStorageMode(null)
    if (migrate !== undefined && target) void onUpdateSettings({ storageMode: target }, migrate)
  }

  const brandTextField = (
    label: string,
    value: string,
    placeholder: string,
    fieldKey: 'name' | 'author' | 'handle' | 'footnoteText' | 'qrLabel',
    attr?: string,
  ) =>
    fieldBox(
      label,
      <Input
        className={css.fw}
        aria-label={label}
        value={value}
        placeholder={placeholder}
        {...(attr ? { [attr]: '' } : undefined)}
        onChange={(e) => patchBrandText({ [fieldKey]: e.target.value })}
        onBlur={() => commitBrands()}
      />,
    )

  const content = (
    <div className={css.dW}>
      <ReadOnlyBanner visible={readOnly} />
      <ActionErrorBanner visible={actionError} onDismiss={onDismissActionError} />
      <div className={embedded ? css.dW : undefined}>
        {sectionBox(
          segControl(
            msg.settingsLanguage,
            settings.language,
            [
              ['auto', msg.settingsLanguageAuto],
              ['zh-CN', '简体'],
              ['zh-TW', '繁體'],
              ['en', 'EN'],
            ],
            (id) => {
              setLocalePreference(id)
              void onUpdateSettings({ language: id })
            },
          ),
          msg.settingsLanguage,
        )}

        {sectionBox(
          <>
            {segControl(
              msg.settingsStorageTitle,
              settings.storageMode,
              [
                ['workspace', msg.settingsStorageWorkspace],
                ['global', msg.settingsStorageGlobal],
              ],
              (next) => {
                if (next !== settings.storageMode) setPendingStorageMode(next)
              },
            )}
            {pendingStorageMode ? (
              <div className={css.mgP}>
                <span>{msg.settingsStorageMigratePrompt}</span>
                {smBtn('primary', css.aB, msg.settingsStorageMigrateBtn, () =>
                  applyStorageMode(true),
                )}
                {smBtn('outline', css.aB, msg.settingsStorageSwitchOnlyBtn, () =>
                  applyStorageMode(false),
                )}
                {smBtn('ghost', css.aB, msg.cancel, () => applyStorageMode())}
              </div>
            ) : null}
          </>,
          msg.settingsStorageTitle,
          undefined,
          settings.storageMode === 'workspace'
            ? msg.settingsStorageWorkspace
            : msg.settingsStorageGlobal,
        )}
      </div>

      {sectionBox(
        <>
          <div className={css.cR}>
            {effectiveBrands.map((b) => {
              const brandName = b.name.trim() || msg.defaultBrandName
              return (
                <Pill
                  key={b.id}
                  active={b.id === activeBrand.id}
                  onClick={() => {
                    setConfirmAction(null)
                    setAvatarFeedback(null)
                    commitBrands({ activeBrandId: b.id })
                  }}
                >
                  {b.author.trim() ? `${brandName} (${b.author})` : brandName}
                </Pill>
              )
            })}
          </div>

          {brandTextField(
            msg.settingsBrandName,
            activeBrand.name,
            msg.settingsBrandName,
            'name',
            'data-fc-brand-name',
          )}

          <div className={css.iG2}>
            {brandTextField(
              msg.settingsBrandAuthor,
              activeBrand.author,
              msg.footnoteAuthorPlaceholder,
              'author',
              'data-fc-brand-author',
            )}
            {brandTextField(
              msg.settingsBrandHandle,
              activeBrand.handle,
              msg.footnoteHandlePlaceholder,
              'handle',
              'data-fc-brand-handle',
            )}
            {brandTextField(
              msg.footnoteTextLabel,
              activeBrand.footnoteText ?? '',
              msg.footnoteTextPlaceholder,
              'footnoteText',
              'data-fc-brand-footnote',
            )}
            {brandTextField(
              msg.footnoteQrLabel,
              activeBrand.qrLabel ?? '',
              msg.footnoteQrLabelPlaceholder,
              'qrLabel',
            )}
          </div>

          <AvatarControls
            mode={avatarMode}
            shape={avatarShape}
            text={activeBrand.avatarText}
            emoji={activeBrand.avatarEmoji ?? '✦'}
            imagePreview={
              activeBrand.avatarImage
                ? appendWorkspaceQuery(
                    activeBrand.avatarImage,
                    workspaceDir ?? getHostBridge().getWorkspaceDir(),
                  )
                : null
            }
            accentColor={activeBrand.accentColor}
            onModeChange={(m) => {
              setAvatarFeedback(null)
              patchBrand({ avatarMode: m })
            }}
            onShapeChange={(s) => patchBrand({ avatarShape: s })}
            onTextChange={(avatarText) => patchBrandText({ avatarText })}
            onTextBlur={() => commitBrands()}
            onEmojiChange={(avatarEmoji) => patchBrandText({ avatarEmoji })}
            onAccentChange={(accentColor) => patchBrand({ accentColor })}
            onClearImage={() => {
              setAvatarFeedback(null)
              patchBrand({ avatarImage: null, avatarMode: 'image' })
            }}
            onUpload={(file) => void handleAvatarUpload(file)}
          />
          {avatarFeedback ? (
            <div role="alert" data-fc-avatar-feedback="" data-tone="error">
              {avatarFeedback}
            </div>
          ) : null}
          <div className={css.iG2}>
            {fieldBox(
              msg.fontPairLabel,
              selectBox(
                msg.fontPairLabel,
                activeBrand.defaultFontPair,
                (e) => patchBrand({ defaultFontPair: e.target.value }),
                optList(
                  FONT_PAIRINGS,
                  (f) => f.id,
                  (f) =>
                    `${pickLoc(f.nameZh, f.nameTw, f.nameEn)} · ${pickLoc(f.moodZh, f.moodTw, f.moodEn)}`,
                ),
                true,
              ),
            )}
            {fieldBox(
              msg.tabBg,
              selectBox(
                msg.tabBg,
                activeBrand.defaultTheme,
                (e) => patchBrand({ defaultTheme: e.target.value }),
                (
                  [
                    [msg.seriesTianguang, TIANGUANG_THEMES],
                    [msg.seriesNihong, NIHONG_THEMES],
                    [msg.seriesMose, MOSE_THEMES],
                    [msg.seriesGuose, GUOSE_THEMES],
                    [msg.seriesZhigan, ZHIGAN_THEMES],
                    ...(customThemes.length > 0
                      ? ([[msg.seriesCustom, customThemes]] as const)
                      : []),
                  ] as const
                ).map(([label, list]) => (
                  <optgroup key={label} label={label}>
                    {optList(list, (t) => t.id, themeName)}
                  </optgroup>
                )),
                true,
              ),
            )}
          </div>
        </>,
        msg.settingsBrandTitle,
        <div className={css.iRt}>
          {settings.brands.length > 1 ? (
            confirmAction === 'brand' ? (
              <ConfirmPair
                confirmAttrs={{ 'data-fc-brand-delete-confirm': '' }}
                onConfirm={() => {
                  setConfirmAction(null)
                  deleteActiveBrand()
                }}
                onCancel={() => setConfirmAction(null)}
              />
            ) : (
              smBtn('ghost', css.aB, msg.settingsBrandDelete, () => setConfirmAction('brand'), {
                icon: <IconTrashOutlineRegular size={13} />,
                'data-fc-brand-delete': '',
              })
            )
          ) : null}
          {smBtn(
            'outline',
            css.aB,
            msg.settingsBrandAdd,
            () => {
              setConfirmAction(null)
              addBrand()
            },
            { icon: <IconPlusOutlineRegular size={13} /> },
          )}
        </div>,
      )}

      {sectionBox(
        <div className={css.iG2}>
          {fieldBox(
            msg.sizeLabel,
            selectBox(
              msg.sizeLabel,
              settings.defaultSize,
              (e) => void onUpdateSettings({ defaultSize: e.target.value as BuiltinSizePresetId }),
              optList(SIZE_PRESETS, (s) => s.id, pickLabel),
              true,
            ),
          )}
          {fieldBox(
            msg.templateLabel,
            selectBox(
              msg.templateLabel,
              settings.defaultTemplate,
              (e) => void onUpdateSettings({ defaultTemplate: e.target.value as TemplateId }),
              optList(TEMPLATES, (t) => t.id, pickLabel),
              true,
            ),
          )}
          {fieldBox(
            msg.exportFormatLabel,
            segControl(
              msg.exportFormatLabel,
              settings.defaultExportFormat,
              EXPORT_FORMAT_ITEMS,
              (fmt) => void onUpdateSettings({ defaultExportFormat: fmt as ExportFormat }),
            ),
          )}
          {fieldBox(
            msg.exportScaleLabel,
            segControl(
              msg.exportScaleLabel,
              String(settings.defaultExportScale),
              exportScaleItems(msg),
              (sc) => void onUpdateSettings({ defaultExportScale: Number(sc) as ExportScale }),
            ),
          )}
        </div>,
        msg.settingsDefaults,
      )}

      <div ref={fontsSectionRef} data-fc-settings-fonts="">
        {sectionBox(
          <>
            <div className={css.iR}>
              {uploadBtn(
                msg.settingsFontImport,
                '.ttf,.otf,.woff2',
                (files) => void handleFontFileUpload(files[0] ?? null),
                'sm',
                false,
                false,
                readOnly,
              )}
              {customFonts.length > 0 ? (
                confirmAction === 'fonts' ? (
                  <ConfirmPair
                    confirmAttrs={{ 'data-fc-font-clear-confirm': '' }}
                    onConfirm={() => {
                      setConfirmAction(null)
                      void deleteFonts('__all__')
                    }}
                    onCancel={() => setConfirmAction(null)}
                  />
                ) : (
                  smBtn(
                    'outline',
                    `${css.aB} ${css.bO}`,
                    msg.settingsFontClear,
                    () => setConfirmAction('fonts'),
                    {
                      icon: <IconTrashOutlineRegular size={13} />,
                      'data-fc-font-clear': '',
                      disabled: readOnly,
                    },
                  )
                )
              ) : null}
            </div>
            {fontFeedback ? (
              <div role="status" data-tone={fontFeedback.ok ? 'ok' : 'error'}>
                {fontFeedback.text}
              </div>
            ) : null}
            {customFonts.length > 0 ? (
              <div className={css.cR}>
                {customFonts.map((f) => {
                  const fam = formatCustomFontFamily(f.family)
                  return removableChip(
                    f.id,
                    `${f.family} (${(f.sizeBytes / 1024).toFixed(0)} KB)`,
                    msg.deleteCard,
                    () => void deleteFonts(f.id),
                    fam ? { fontFamily: fam } : undefined,
                    false,
                    readOnly,
                  )
                })}
              </div>
            ) : null}
          </>,
          msg.settingsFontsTitle,
          undefined,
          `${customFonts.length} · ${(fontTotalBytes / 1024).toFixed(1)} KB`,
        )}
      </div>

      {customThemes.length > 0
        ? sectionBox(
            <div className={css.cR}>
              {customThemes.map((t) =>
                removableChip(
                  t.id,
                  themeName(t),
                  msg.deleteCard,
                  () => void handleDeleteTheme(t.id),
                  undefined,
                  false,
                  readOnly || isDeletingTheme(t.id),
                ),
              )}
            </div>,
            msg.settingsCustomThemesTitle,
            undefined,
            customThemes.length,
          )
        : null}
    </div>
  )

  if (embedded) {
    return <div>{content}</div>
  }

  return (
    <div>
      <StudioTopBar
        onBack={
          onBack
            ? () => {
                commitBrands()
                onBack()
              }
            : undefined
        }
        backLabel={backLabel ?? msg.backHome}
        title={msg.settingsTitle}
      />
      <div className={css.sB}>{content}</div>
    </div>
  )
}
