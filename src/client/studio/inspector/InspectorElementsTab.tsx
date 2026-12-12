import { Input, Pill } from '@deepseek-ai/dsh-client-ui-primitives'
import { useRef, useState } from 'react'
import {
  appendWorkspaceQuery,
  sliceCodePoints,
  type TimestampFormat,
} from '../../../shared/constants.ts'
import { formatCardTimestamp, resolveCardTimestamp } from '../../../shared/lunar.ts'
import {
  type CardDocument,
  type CardFootnoteOverride,
  localizeBrandDefaults,
} from '../../../shared/schema.ts'
import { useUnmountCleanup } from '../../dom-hooks.ts'
import { useCardMessages, useLocalePicker } from '../../i18n.ts'
import css from '../Studio.module.css'
import { brandDefaultLabels } from '../studio-utils.ts'
import { AvatarControls, fieldBox, sectionBox, switchRow, switchWrap } from '../ui-kit.tsx'
import {
  commitCardSection,
  hdrGhostBtn,
  type InspectorTabContext,
  segRow,
  uploadSingleImage,
} from './inspector-helpers.tsx'

export function InspectorElementsTab({ ctx }: { readonly ctx: InspectorTabContext }) {
  const {
    card,
    settings,
    activeBrand,
    resolvedFootnote,
    pageCount,
    readOnly,
    workspaceDir,
    commit,
    onUpdateSettings,
    onShowToast,
  } = ctx
  const msg = useCardMessages()
  const brandDefaults = brandDefaultLabels(msg)
  const { locale } = useLocalePicker()
  const [qrDraftOpen, setQrDraftOpen] = useState(() => Boolean(card.elements.qrcode))
  const [footnoteSaved, setFootnoteSaved] = useState(false)
  const footnoteSavedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useUnmountCleanup(() => {
    if (footnoteSavedTimerRef.current !== null) {
      clearTimeout(footnoteSavedTimerRef.current)
      footnoteSavedTimerRef.current = null
    }
  })

  const commitElements = (patch: Partial<CardDocument['elements']>, coalesceKey?: string) =>
    commitCardSection(commit, 'elements', patch, coalesceKey)

  const dropTimestampText = (patch?: Partial<CardDocument['elements']>) =>
    commit((prev) => {
      const { timestampText: _drop, ...restEl } = prev.elements
      return { ...prev, elements: { ...restEl, ...patch } }
    })

  const patchFootnote = (patch: Partial<CardFootnoteOverride>, coalesceKey?: string) =>
    commit(
      (prev) => ({
        ...prev,
        elements: {
          ...prev.elements,
          footnote: {
            ...(prev.elements.footnote ?? {}),
            ...patch,
          },
        },
      }),
      coalesceKey ? { coalesceKey } : undefined,
    )

  const saveFootnoteAsDefault = () => {
    const { accentColor: _drop, ...footnoteBrandPatch } = resolvedFootnote
    const nextBrands = settings.brands.map((b) =>
      b.id === activeBrand.id ? { ...b, ...footnoteBrandPatch } : b,
    )
    void onUpdateSettings({ brands: nextBrands, defaultTimestamp: card.elements.timestamp })
    if (footnoteSavedTimerRef.current !== null) {
      clearTimeout(footnoteSavedTimerRef.current)
    }
    setFootnoteSaved(true)
    footnoteSavedTimerRef.current = setTimeout(() => {
      footnoteSavedTimerRef.current = null
      setFootnoteSaved(false)
    }, 2200)
  }

  const handleFootnoteAvatarUpload = (file: File | null) =>
    uploadSingleImage(
      file,
      256,
      readOnly,
      (src) => patchFootnote({ avatarImage: src, avatarMode: 'image' }),
      onShowToast,
      msg.imgInvalidNotice,
      workspaceDir,
    )

  const footnoteInput = (
    attr: `data-${string}`,
    value: string,
    placeholder: string,
    fnKey: keyof CardFootnoteOverride,
    coalesceKey: string,
    label?: string,
    ariaLabel = label,
  ) => {
    const el = (
      <Input
        className={css.fw}
        {...{ [attr]: '' }}
        aria-label={ariaLabel}
        value={value}
        placeholder={placeholder}
        onChange={(e) => patchFootnote({ [fnKey]: e.target.value }, coalesceKey)}
      />
    )
    return label ? fieldBox(label, el) : el
  }

  const qrOpen = qrDraftOpen || Boolean(card.elements.qrcode)
  const qrTrimmed = card.elements.qrcode?.trim() ?? ''
  const qrByteLen = qrTrimmed ? new TextEncoder().encode(qrTrimmed).length : 0

  const saveDefaultBtn = hdrGhostBtn(
    footnoteSaved ? msg.footnoteSavedToast : msg.footnoteSaveDefault,
    saveFootnoteAsDefault,
    { 'data-fc-footnote-save-default': '' },
  )

  return (
    <>
      {sectionBox(
        card.elements.signature ? (
          <>
            {settings.brands.length > 1
              ? fieldBox(
                  msg.settingsBrandTitle,
                  <div className={css.cR}>
                    {settings.brands.map((b) => {
                      const locBrand = localizeBrandDefaults(b, brandDefaults)
                      const brandName = locBrand.name.trim() || msg.defaultBrandName
                      return (
                        <Pill
                          key={b.id}
                          active={b.id === activeBrand.id}
                          data-fc-editor-brand={b.id}
                          title={
                            locBrand.author.trim() ? `${brandName} (${locBrand.author})` : brandName
                          }
                          onClick={() => {
                            if (b.id === activeBrand.id && !card.elements.footnote) return
                            commit((prev) => {
                              const { footnote: _drop, ...restEl } = prev.elements
                              return { ...prev, brand: b.id, elements: restEl }
                            })
                          }}
                        >
                          {brandName}
                        </Pill>
                      )
                    })}
                  </div>,
                )
              : null}
            {fieldBox(
              msg.footnoteAvatarLabel,
              <AvatarControls
                stacked={true}
                mode={resolvedFootnote.avatarMode}
                shape={resolvedFootnote.avatarShape}
                text={resolvedFootnote.avatarText}
                emoji={resolvedFootnote.avatarEmoji}
                imagePreview={
                  resolvedFootnote.avatarImage
                    ? appendWorkspaceQuery(resolvedFootnote.avatarImage, workspaceDir)
                    : null
                }
                onModeChange={(avatarMode) => patchFootnote({ avatarMode })}
                onShapeChange={(avatarShape) => patchFootnote({ avatarShape })}
                onTextChange={(avatarText) => patchFootnote({ avatarText }, 'fn-avatarText')}
                onEmojiChange={(avatarEmoji) => patchFootnote({ avatarEmoji }, 'fn-avatarEmoji')}
                onUpload={(file) => void handleFootnoteAvatarUpload(file)}
                onClearImage={() => patchFootnote({ avatarImage: null })}
              />,
            )}

            <div className={css.iG2}>
              {footnoteInput(
                'data-fc-footnote-author',
                resolvedFootnote.author,
                msg.footnoteAuthorPlaceholder,
                'author',
                'fn-author',
                msg.settingsBrandAuthor,
              )}
              {footnoteInput(
                'data-fc-footnote-handle',
                resolvedFootnote.handle,
                msg.footnoteHandlePlaceholder,
                'handle',
                'fn-handle',
                msg.settingsBrandHandle,
              )}
            </div>

            {footnoteInput(
              'data-fc-footnote-text',
              resolvedFootnote.footnoteText,
              msg.footnoteTextPlaceholder,
              'footnoteText',
              'fn-text',
              msg.footnoteTextLabel,
            )}
          </>
        ) : null,
        msg.footnoteSectionTitle,
        <>
          {card.elements.signature ? saveDefaultBtn : null}
          {switchWrap(
            msg.elSignature,
            card.elements.signature,
            (checked) => commitElements({ signature: checked }),
            'data-fc-signature-switch',
          )}
        </>,
      )}

      {sectionBox(
        <>
          {segRow<TimestampFormat>(
            msg.elTimestamp,
            card.elements.timestamp,
            [
              ['off', msg.tsOffLabel],
              ['time-date', msg.tsTimeDateLabel],
              ['date', msg.tsDateLabel],
              ['locale-date', msg.tsLocaleDateLabel],
              ['lunar', msg.tsLunarLabel],
            ],
            (timestamp) => {
              if (timestamp !== card.elements.timestamp) dropTimestampText({ timestamp })
            },
            true,
            'data-fc-ts',
            false,
            resolveCardTimestamp(card.updatedAt, card.elements, locale) || undefined,
          )}

          {card.elements.timestamp !== 'off' ? (
            <>
              {switchRow(
                msg.tsLockLabel,
                card.elements.timestampText !== undefined,
                (checked) => {
                  if (checked) {
                    commitElements({
                      timestampText: formatCardTimestamp(
                        card.updatedAt,
                        card.elements.timestamp,
                        locale,
                      ),
                    })
                  } else {
                    dropTimestampText()
                  }
                },
                'data-fc-ts-lock',
              )}
              {card.elements.timestampText !== undefined ? (
                <Input
                  className={css.fw}
                  data-fc-ts-custom=""
                  maxLength={64}
                  aria-label={msg.tsLockLabel}
                  value={card.elements.timestampText}
                  placeholder={msg.tsCustomPlaceholder}
                  onChange={(e) =>
                    commitElements(
                      { timestampText: sliceCodePoints(e.target.value, 64) },
                      'el-tsText',
                    )
                  }
                />
              ) : null}
            </>
          ) : null}

          {pageCount > 1 ? (
            <>
              <hr />
              {switchRow(msg.elPageNumber, card.elements.pageNumber !== 'off', (checked) =>
                commitElements({ pageNumber: checked ? 'fraction' : 'off' }),
              )}
            </>
          ) : null}
        </>,
        msg.elElementsSectionTitle,
        !card.elements.signature ? saveDefaultBtn : undefined,
      )}

      {sectionBox(
        qrOpen ? (
          <div className={css.field}>
            <Input
              className={css.fw}
              data-fc-qr-input=""
              aria-label={msg.elQrCode}
              placeholder="https://..."
              value={card.elements.qrcode ?? ''}
              onFocus={() => setQrDraftOpen(true)}
              onChange={(e) => {
                setQrDraftOpen(true)
                commitElements(
                  { qrcode: e.target.value.length > 0 ? e.target.value : null },
                  'qr-url',
                )
              }}
              onBlur={(e) => {
                const trimmed = e.target.value.trim()
                const next = trimmed.length > 0 ? trimmed : null
                if ((card.elements.qrcode ?? null) !== next) {
                  commitElements({ qrcode: next })
                }
              }}
            />
            {qrByteLen > 213 ? <div data-fc-qr-warn="">{msg.qrTooLong}</div> : null}
            {footnoteInput(
              'data-fc-qr-label',
              resolvedFootnote.qrLabel,
              msg.footnoteQrLabelPlaceholder,
              'qrLabel',
              'qr-label',
              undefined,
              msg.footnoteQrLabel,
            )}
          </div>
        ) : null,
        msg.elQrCode,
        switchWrap(
          msg.elQrCode,
          qrOpen,
          (checked) => {
            setQrDraftOpen(checked)
            if (!checked) commitElements({ qrcode: null })
          },
          'data-fc-qr-switch',
        ),
      )}
    </>
  )
}
