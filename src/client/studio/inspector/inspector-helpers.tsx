import type { ReactNode } from 'react'
import type { ResolvedCardCanvas } from '../../../shared/constants.ts'
import type {
  BrandProfile,
  CardDocument,
  CustomFontEntry,
  ResolvedCardFootnote,
  ThemeDefinition,
  UserSettings,
} from '../../../shared/schema.ts'
import type { ResolvedCardPalette } from '../../../shared/themes.ts'
import { processAndUploadImage } from '../image-upload.ts'
import css from '../Studio.module.css'
import { fieldBox, type SmBtnExtra, segControl, smBtn } from '../ui-kit.tsx'

export type InspectorTab = 'layout' | 'bg' | 'text' | 'el'

export interface CommitOptions {
  readonly coalesceKey?: string
  readonly keepEditing?: boolean
}

export type CommitCardFn = (
  updater: (prev: CardDocument) => CardDocument,
  options?: CommitOptions,
) => void

export interface InspectorTabContext {
  readonly card: CardDocument
  readonly settings: UserSettings
  readonly activeBrand: BrandProfile
  readonly activeTheme: ThemeDefinition
  readonly activePalette: ResolvedCardPalette
  readonly resolvedFootnote: ResolvedCardFootnote
  readonly customThemes: readonly ThemeDefinition[]
  readonly customFonts: readonly CustomFontEntry[]
  readonly canvas: ResolvedCardCanvas
  readonly exportDims: { readonly width: number; readonly height: number | null }
  readonly pageCount: number
  readonly activePageIndex: number
  readonly activePageOverflow: boolean
  readonly loadingFontPair?: string | null
  readonly readOnly: boolean
  readonly workspaceDir?: string
  readonly commit: CommitCardFn
  readonly onAddImages: (files: readonly File[]) => void
  readonly onSplitOverflowPage: () => void
  readonly onUpdateSettings: (patch: Partial<UserSettings>) => Promise<void>
  readonly onSaveTheme?: (theme: ThemeDefinition) => Promise<ThemeDefinition | null>
  readonly onDeleteTheme?: ((id: string) => Promise<boolean>) | ((id: string) => Promise<void>)
  readonly onOpenFontSettings?: () => void
  readonly onShowToast?: (text: string, ok?: boolean) => void
}

export const SWAP_ICON_D =
  'M2.5 5.25h11M11 2.75l2.5 2.5L11 7.75M13.5 10.75h-11M5 8.25l-2.5 2.5L5 13.25'

export function dropOverrideKey(
  prev: CardDocument,
  key: keyof NonNullable<CardDocument['overrides']>,
): CardDocument {
  if (!prev.overrides) return prev
  const { [key]: _drop, ...restOverrides } = prev.overrides
  if (Object.keys(restOverrides).length === 0) {
    const { overrides: _removed, ...restCard } = prev
    return restCard
  }
  return { ...prev, overrides: restOverrides }
}

export function commitCardSection<K extends 'overrides' | 'typography' | 'elements'>(
  commit: CommitCardFn,
  section: K,
  patch: Partial<NonNullable<CardDocument[K]>>,
  coalesceKey?: string,
  keepEditing?: boolean,
): void {
  commit(
    (prev) => ({ ...prev, [section]: { ...prev[section], ...patch } }),
    coalesceKey || keepEditing ? { coalesceKey, keepEditing } : undefined,
  )
}

export async function uploadSingleImage(
  file: File | null,
  maxEdge: number,
  readOnly: boolean,
  onSuccess: (src: string) => void,
  onShowToast?: (text: string, ok?: boolean) => void,
  invalidMsg?: string,
  workspaceDir?: string,
): Promise<void> {
  if (!file) return
  const src = await processAndUploadImage(file, { maxEdge, readOnly, workspaceDir })
  if (src) onSuccess(src)
  else if (invalidMsg) onShowToast?.(invalidMsg, false)
}

export function segRow<T extends string>(
  label: string,
  value: T,
  items: readonly (readonly [T, string])[],
  onChange: (value: T) => void,
  compact = false,
  itemAttr?: string,
  disabled = false,
  meta?: ReactNode,
) {
  return fieldBox(
    label,
    segControl(label, value, items, onChange, compact ? css.segS : css.seg, itemAttr, disabled),
    meta,
  )
}

export function hdrGhostBtn(label: string, onClick: () => void, extra?: SmBtnExtra) {
  return smBtn('ghost', css.iHa, label, onClick, extra)
}

export function iconOutlineBtn(
  attr: `data-${string}`,
  label: string,
  icon: ReactNode,
  onClick: () => void,
) {
  return smBtn('outline', css.aB, null, onClick, {
    icon,
    'aria-label': label,
    title: label,
    ...({ [attr]: '' } as Partial<Record<`data-${string}`, string>>),
  })
}

export function tileBtn(
  key: string,
  attr: `data-${string}`,
  active: boolean,
  title: string | undefined,
  label: string,
  onClick: () => void,
) {
  return (
    <button
      key={key}
      type="button"
      {...{ [attr]: key }}
      data-active={active ? '' : undefined}
      title={title}
      className={css.iTl}
      onClick={onClick}
    >
      {label}
    </button>
  )
}

export function rangeInput(
  min: number,
  max: number,
  step: number,
  value: number,
  ariaLabel: string,
  resetTitle: string,
  onDoubleClick: () => void,
  onChangeValue: (val: number) => void,
  extra?: Record<string, string | undefined>,
) {
  return (
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      {...extra}
      aria-label={ariaLabel}
      title={resetTitle}
      value={value}
      onDoubleClick={onDoubleClick}
      onChange={(e) => onChangeValue(Number(e.target.value))}
    />
  )
}

export function sliderRow(
  label: string,
  min: number,
  max: number,
  step: number,
  value: number,
  display: string,
  resetTitle: string,
  onReset: () => void,
  onChangeValue: (val: number) => void,
  dataSlider?: string,
) {
  return (
    <div key={label} className={css.slR}>
      <span title={label}>{label}</span>
      {rangeInput(min, max, step, value, label, resetTitle, onReset, onChangeValue, {
        'data-fc-slider': dataSlider,
      })}
      <span title={resetTitle} onDoubleClick={onReset}>
        {display}
      </span>
    </div>
  )
}
