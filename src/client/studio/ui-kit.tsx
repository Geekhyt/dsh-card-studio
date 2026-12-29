import {
  Button,
  IconChevronDownOutlineRegular,
  IconChevronLeftOutlineRegular,
  IconCloseOutlineRegular,
  IconUploadOutlineRegular,
  Input,
  SegmentedControl,
  Switch,
  Tag,
} from '@deepseek-ai/dsh-client-ui-primitives'
import {
  type ChangeEvent,
  type ComponentProps,
  type CSSProperties,
  type DragEvent,
  type ReactNode,
  useId,
  useRef,
  useState,
} from 'react'
import type { ExportFormat } from '../../shared/constants.ts'
import type { CardStudioMessages } from '../../shared/i18n.ts'
import { resolveDragIndex } from '../../shared/image-layout.ts'
import { type AvatarMode, type AvatarShape, normalizeHexColor } from '../../shared/schema.ts'
import { useCardMessages } from '../i18n.ts'
import css from './Studio.module.css'

export function dshSvg(size: number, body: ReactNode, flipX = false): ReactNode {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1}
      strokeLinecap="round"
      strokeLinejoin="round"
      style={flipX ? { transform: 'scaleX(-1)' } : undefined}
      aria-hidden="true"
    >
      {body}
    </svg>
  )
}

export const dshPath = (size: number, d: string, flipX = false): ReactNode =>
  dshSvg(size, <path d={d} />, flipX)

export const EXPORT_FORMAT_ITEMS: readonly (readonly [ExportFormat, string])[] = [
  ['png', 'PNG'],
  ['jpg', 'JPG'],
  ['webp', 'WEBP'],
]

export const exportScaleItems = (msg: CardStudioMessages) =>
  ([1, 2, 3] as const).map((sc) => [String(sc), msg.exportScaleUnit(sc)] as const)

export const ICON_CLOSE_11 = <IconCloseOutlineRegular size={11} />
export const ICON_CHEVRON_DOWN_12 = <IconChevronDownOutlineRegular size={12} />
const QUOTE_ICON_D =
  'M6.75 8v3.5a1 1 0 0 1-1 1h-2.5a1 1 0 0 1-1-1V7.5C2.25 5.2 3.5 3.9 5.75 3.5M2.25 8h4.5m7 0v3.5a1 1 0 0 1-1 1h-2.5a1 1 0 0 1-1-1V7.5C9.25 5.2 10.5 3.9 12.75 3.5M9.25 8h4.5'
export const quoteIcon = (size: number): ReactNode => dshPath(size, QUOTE_ICON_D)

export interface StudioTopBarProps {
  readonly onBack?: () => void
  readonly backLabel?: string
  readonly icon?: ReactNode
  readonly title: string
  readonly status?: ReactNode
  readonly badge?: ReactNode
  readonly trailing?: ReactNode
}

export function StudioTopBar({
  onBack,
  backLabel,
  icon,
  title,
  status,
  badge,
  trailing,
}: StudioTopBarProps) {
  return (
    <header className={css.topBar} data-window-drag="true">
      <div>
        {onBack ? (
          <Button
            variant="ghost"
            size="sm"
            className={css.tbI}
            aria-label={backLabel}
            title={backLabel}
            icon={<IconChevronLeftOutlineRegular size={16} />}
            onClick={onBack}
          />
        ) : null}
        {icon}
        <span title={title}>{title}</span>
        {status}
        {badge}
      </div>
      {trailing ? <div className={css.tbG}>{trailing}</div> : null}
    </header>
  )
}

export function sectionBox(
  children: ReactNode,
  title?: string,
  action?: ReactNode,
  meta?: ReactNode,
) {
  return (
    <section className={css.sC}>
      {title || meta || action ? (
        <div className={css.sCh}>
          {title ? <span>{title}</span> : null}
          {meta || action ? (
            <div className={css.sCr}>
              {meta ? <span className={css.sCm}>{meta}</span> : null}
              {action}
            </div>
          ) : null}
        </div>
      ) : null}
      {children}
    </section>
  )
}

export function fieldBox(label: string, children: ReactNode, meta?: ReactNode) {
  return (
    <div key={label} className={css.field}>
      {label ? (
        <span className={css.fLb}>
          <span>{label}</span>
          {meta ? <span className={css.sCm}>{meta}</span> : null}
        </span>
      ) : null}
      {children}
    </div>
  )
}

export function switchWrap(
  label: string,
  checked: boolean,
  onChange: (checked: boolean) => void,
  switchAttr: `data-${string}`,
) {
  return (
    <span
      {...{ [switchAttr]: '' }}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          e.currentTarget.querySelector<HTMLButtonElement>('[role="switch"]')?.click()
        }
      }}
    >
      <Switch checked={checked} label={label} onChange={onChange} />
    </span>
  )
}

export function switchRow(
  label: string,
  checked: boolean,
  onChange: (checked: boolean) => void,
  switchAttr?: `data-${string}`,
) {
  return (
    <div className={css.swR}>
      <span>{label}</span>
      {switchAttr ? (
        switchWrap(label, checked, onChange, switchAttr)
      ) : (
        <Switch checked={checked} label={label} onChange={onChange} />
      )}
    </div>
  )
}

function segIdSlug(raw: string): string {
  const ascii = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  let hash = 2166136261
  for (let i = 0; i < raw.length; i += 1) {
    hash ^= raw.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  const suffix = (hash >>> 0).toString(36)
  return ascii ? `fc-seg-${ascii}-${suffix}` : `fc-seg-${suffix}`
}

function ScopedSegmentedControl<T extends string>({
  baseId,
  label,
  value,
  items,
  onChange,
  className,
  itemAttr,
  disabled,
}: {
  readonly baseId: string
  readonly label: string
  readonly value: T
  readonly items: readonly (readonly [T, string])[]
  readonly onChange: (value: T) => void
  readonly className?: string
  readonly itemAttr?: string
  readonly disabled: boolean
}) {
  const reactId = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  return (
    <SegmentedControl<T>
      id={`${baseId}-${reactId}`}
      className={className}
      label={label}
      disabled={disabled}
      value={value}
      onChange={onChange}
      options={items.map(([v, t]) => ({
        value: v,
        label: itemAttr ? <span {...{ [itemAttr]: v }}>{t}</span> : t,
        disabled,
      }))}
    />
  )
}

export function segControl<T extends string>(
  label: string,
  value: T,
  items: readonly (readonly [T, string])[],
  onChange: (value: T) => void,
  className?: string,
  itemAttr?: string,
  disabled = false,
) {
  return (
    <ScopedSegmentedControl<T>
      baseId={segIdSlug(itemAttr ?? label)}
      label={label}
      value={value}
      items={items}
      onChange={onChange}
      className={className}
      itemAttr={itemAttr}
      disabled={disabled}
    />
  )
}

export function optList<T>(
  items: readonly T[],
  getValue: (item: T) => string,
  getLabel: (item: T) => string,
) {
  return items.map((item) => {
    const val = getValue(item)
    return (
      <option key={val} value={val}>
        {getLabel(item)}
      </option>
    )
  })
}

export type SmBtnExtra = Omit<
  ComponentProps<typeof Button>,
  'variant' | 'size' | 'className' | 'children' | 'onClick'
> &
  Partial<Readonly<Record<`data-${string}`, string | number | boolean | undefined>>>

export function smBtn(
  variant: 'primary' | 'outline' | 'ghost',
  className: string,
  children: ReactNode,
  onClick: () => void,
  extra?: SmBtnExtra,
) {
  return (
    <Button variant={variant} size="sm" className={className} onClick={onClick} {...extra}>
      {children}
    </Button>
  )
}

export function useReorderDrag(
  mime: string,
  enabled: boolean,
  onReorder: (from: number, to: number) => void,
) {
  const [dragIdx, setDragIdx] = useState<number | null>(null)
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null)
  const dragIdxRef = useRef<number | null>(null)
  const clear = () => {
    dragIdxRef.current = null
    setDragIdx(null)
    setDragOverIdx(null)
  }
  return (idx: number) => ({
    draggable: enabled,
    'data-dragging': dragIdx === idx ? '' : undefined,
    'data-drag-over': dragOverIdx === idx && dragIdx !== null && dragIdx !== idx ? '' : undefined,
    onDragStart: (e: DragEvent) => {
      e.dataTransfer.effectAllowed = 'move'
      e.dataTransfer.setData(mime, String(idx))
      dragIdxRef.current = idx
      setDragIdx(idx)
    },
    onDragOver: (e: DragEvent) => {
      if (dragIdxRef.current === null && dragIdx === null) return
      e.preventDefault()
      e.stopPropagation()
      if (dragOverIdx !== idx) setDragOverIdx(idx)
    },
    onDrop: (e: DragEvent) => {
      const from = resolveDragIndex(e.dataTransfer.getData(mime), dragIdxRef.current, dragIdx)
      if (from === null) return
      e.preventDefault()
      e.stopPropagation()
      if (from !== idx) onReorder(from, idx)
      clear()
    },
    onDragEnd: clear,
  })
}

const cx = (a: string, b?: string | false): string => (b ? `${a} ${b}` : a)

export function bgCssProps(st: {
  readonly backgroundColor?: string
  readonly backgroundImage?: string
  readonly backgroundSize?: string
}): CSSProperties {
  return {
    backgroundColor: st.backgroundColor,
    backgroundImage: st.backgroundImage,
    backgroundSize: st.backgroundSize,
  }
}

export function selectBox(
  label: string,
  value: string,
  onChange: (e: ChangeEvent<HTMLSelectElement>) => void,
  children: ReactNode,
  fullWidth = false,
  roleField?: string,
) {
  return (
    <select
      className={cx(css.nativeSelect, fullWidth && css.fw)}
      aria-label={label}
      data-fc-role-font={roleField}
      value={value}
      onChange={onChange}
    >
      {children}
    </select>
  )
}

export function uploadBtn(
  label: string,
  accept: string,
  onFiles: (files: readonly File[]) => void,
  size: 'sm' | 'md' = 'md',
  fullWidth = false,
  multiple = false,
  disabled = false,
) {
  return (
    <label
      className={cx(css.upB, fullWidth && css.fw)}
      data-size={size}
      aria-disabled={disabled || undefined}
    >
      <span aria-hidden="true">
        <IconUploadOutlineRegular size={13} />
      </span>
      <span>{label}</span>
      <input
        type="file"
        accept={accept}
        multiple={multiple}
        disabled={disabled}
        onChange={(e) => {
          if (disabled) return
          const files = [...(e.target.files ?? [])]
          e.currentTarget.value = ''
          if (files.length > 0) onFiles(files)
        }}
      />
    </label>
  )
}

export function removableChip(
  key: string,
  label: string,
  removeLabel: string,
  onRemove: () => void,
  labelStyle?: CSSProperties,
  active = false,
  disabled = false,
  dataAttr?: string,
  onSelect?: () => void,
) {
  return (
    <Tag key={key} tone="neutral" className={css.rCh} data-active={active ? 'true' : undefined}>
      {onSelect ? (
        <button
          type="button"
          className={css.chipLabelBtn}
          style={labelStyle}
          data-fc-saved-size={dataAttr}
          onClick={onSelect}
        >
          {label}
        </button>
      ) : (
        <span style={labelStyle}>{label}</span>
      )}
      <button
        type="button"
        className={css.cD}
        data-fc-saved-size-del={dataAttr}
        aria-label={removeLabel}
        title={removeLabel}
        disabled={disabled}
        onClick={onRemove}
      >
        {ICON_CLOSE_11}
      </button>
    </Tag>
  )
}

export function ReadOnlyBanner({ visible }: { readonly visible?: boolean }) {
  const msg = useCardMessages()
  if (!visible) return null
  return (
    <div className={css.bW} data-fc-readonly-banner="">
      {msg.readOnlyBanner}
    </div>
  )
}

export function ActionErrorBanner({
  visible,
  onDismiss,
}: {
  readonly visible: boolean
  readonly onDismiss?: () => void
}) {
  const msg = useCardMessages()
  if (!visible) return null
  return (
    <div role="alert" className={css.bW} data-fc-action-error="">
      <span>{msg.actionFailed}</span>
      {onDismiss ? (
        <button type="button" className={css.cD} aria-label={msg.cancel} onClick={onDismiss}>
          {ICON_CLOSE_11}
        </button>
      ) : null}
    </div>
  )
}

export function ConfirmPair({
  confirmAttrs,
  cancelAttrs,
  stretch = false,
  onConfirm,
  onCancel,
}: {
  readonly confirmAttrs: Readonly<Record<string, string>>
  readonly cancelAttrs?: Readonly<Record<string, string>>
  readonly stretch?: boolean
  readonly onConfirm: () => void
  readonly onCancel: () => void
}) {
  const msg = useCardMessages()
  const flexCls = stretch ? ` ${css.f1}` : ''
  return (
    <>
      {smBtn('primary', `${css.aB} ${css.bD}${flexCls}`, msg.confirm, onConfirm, confirmAttrs)}
      {smBtn('outline', `${css.aB}${flexCls}`, msg.cancel, onCancel, cancelAttrs)}
    </>
  )
}

export interface AvatarControlsProps {
  readonly mode: AvatarMode
  readonly shape: AvatarShape
  readonly text: string
  readonly emoji: string
  readonly stacked?: boolean
  readonly imagePreview?: string | null
  readonly accentColor?: string
  readonly onModeChange: (mode: AvatarMode) => void
  readonly onShapeChange: (shape: AvatarShape) => void
  readonly onTextChange: (text: string) => void
  readonly onTextBlur?: () => void
  readonly onEmojiChange: (emoji: string) => void
  readonly onUpload: (file: File | null) => void
  readonly onClearImage?: () => void
  readonly onAccentChange?: (color: string) => void
}

export function AvatarControls({
  mode,
  shape,
  text,
  emoji,
  stacked = false,
  imagePreview,
  accentColor,
  onModeChange,
  onShapeChange,
  onTextChange,
  onTextBlur,
  onEmojiChange,
  onUpload,
  onClearImage,
  onAccentChange,
}: AvatarControlsProps) {
  const msg = useCardMessages()
  const segCls = stacked ? css.seg : undefined
  const inputCls = stacked ? css.cIn : css.sIn
  const modeControl = segControl<AvatarMode>(
    msg.footnoteAvatarLabel,
    mode,
    [
      ['image', msg.footnoteAvatarPhoto],
      ['text', msg.footnoteAvatarText],
      ['emoji', msg.footnoteAvatarEmoji],
      ['none', msg.footnoteAvatarNone],
    ],
    onModeChange,
    segCls,
    stacked ? 'data-fc-avatar-mode' : undefined,
  )
  const shapeControl = segControl<AvatarShape>(
    msg.footnoteShapeLabel,
    shape,
    [
      ['circle', msg.footnoteShapeCircle],
      ['rounded', msg.footnoteShapeRounded],
      ['square', msg.footnoteShapeSquare],
    ],
    onShapeChange,
    stacked ? css.segS : undefined,
    stacked ? 'data-fc-avatar-shape' : undefined,
  )
  const detail =
    mode === 'none' ? null : (
      <>
        {shapeControl}
        {mode === 'text' ? (
          <>
            <Input
              maxLength={2}
              className={inputCls}
              aria-label={msg.settingsBrandSeal}
              value={text}
              onChange={(e) => onTextChange(e.target.value)}
              onBlur={onTextBlur}
            />
            {onAccentChange && accentColor !== undefined ? (
              <ColorWell
                color={accentColor}
                fallback="#17191E"
                label={msg.settingsBrandAccent}
                title={msg.settingsBrandAccent}
                onChange={onAccentChange}
              />
            ) : null}
          </>
        ) : mode === 'emoji' ? (
          <Input
            maxLength={4}
            className={inputCls}
            {...(stacked ? { 'data-fc-footnote-emoji': '' } : undefined)}
            aria-label={msg.footnoteAvatarEmoji}
            value={emoji}
            onChange={(e) => onEmojiChange(e.target.value)}
            onBlur={onTextBlur}
          />
        ) : (
          <>
            {imagePreview && onClearImage ? (
              <div className={css.iRt}>
                <img
                  src={imagePreview}
                  alt=""
                  data-fc-brand-avatar-preview=""
                  style={{
                    borderRadius: shape === 'circle' ? '50%' : shape === 'square' ? '2px' : '6px',
                  }}
                />
                <button
                  type="button"
                  className={css.cD}
                  data-fc-brand-avatar-clear=""
                  aria-label={msg.deleteCard}
                  title={msg.deleteCard}
                  onClick={onClearImage}
                >
                  {ICON_CLOSE_11}
                </button>
              </div>
            ) : null}
            {uploadBtn(
              msg.footnoteUploadAvatar,
              'image/*',
              (files) => onUpload(files[0] ?? null),
              'md',
              stacked,
            )}
          </>
        )}
      </>
    )
  if (stacked) {
    return (
      <>
        {modeControl}
        {detail ? <div className={mode === 'image' ? css.fL : undefined}>{detail}</div> : null}
      </>
    )
  }
  return (
    <div className={css.iR}>
      {modeControl}
      {detail}
    </div>
  )
}

export function ColorWell({
  color,
  fallback,
  label,
  title,
  inputAttrs,
  onChange,
  onBlur,
}: {
  readonly color: string
  readonly fallback: string
  readonly label: string
  readonly title?: string
  readonly inputAttrs?: Readonly<Record<string, string | number>>
  readonly onChange: (value: string) => void
  readonly onBlur?: (value: string) => void
}) {
  const safe = normalizeHexColor(color) ?? fallback
  return (
    <div className={css.colorWell} style={{ backgroundColor: safe }} title={title}>
      <input
        type="color"
        aria-label={label}
        {...inputAttrs}
        value={safe}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onBlur ? (e) => onBlur(e.target.value) : undefined}
      />
    </div>
  )
}
