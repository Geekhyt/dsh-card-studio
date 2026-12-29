declare module '@deepseek-ai/dsh-client-ui-primitives' {
  import type {
    ButtonHTMLAttributes,
    ForwardRefExoticComponent,
    InputHTMLAttributes,
    JSX,
    ReactNode,
    RefAttributes,
  } from 'react'

  export type ButtonVariant = 'primary' | 'ghost' | 'outline' | 'toolbar'

  export const Button: ForwardRefExoticComponent<
    {
      variant?: ButtonVariant
      size?: 'md' | 'sm'
      icon?: ReactNode
      className?: string | undefined
      children?: ReactNode
    } & ButtonHTMLAttributes<HTMLButtonElement> &
      RefAttributes<HTMLButtonElement>
  >

  export const Input: ForwardRefExoticComponent<
    { icon?: ReactNode } & InputHTMLAttributes<HTMLInputElement> & RefAttributes<HTMLInputElement>
  >

  export interface SwitchProps {
    checked: boolean
    onChange: (checked: boolean) => void
    label?: string | undefined
    disabled?: boolean | undefined
    className?: string | undefined
    title?: string | undefined
  }

  export const Switch: (props: SwitchProps) => JSX.Element

  export interface SegmentedOption<T extends string = string> {
    readonly value: T
    readonly label: ReactNode
    readonly title?: string | undefined
    readonly disabled?: boolean | undefined
  }

  export interface SegmentedControlProps<T extends string = string> {
    id?: string | undefined
    label?: string | undefined
    value: T
    options: readonly SegmentedOption<T>[]
    onChange: (value: T) => void
    disabled?: boolean | undefined
    className?: string | undefined
  }

  export const SegmentedControl: <T extends string = string>(
    props: SegmentedControlProps<T>,
  ) => JSX.Element

  export interface SegmentedTabItem<T extends string = string> {
    readonly value: T
    readonly label: ReactNode
    readonly id?: string | undefined
    readonly panelId?: string | undefined
  }

  export interface SegmentedTabsProps<T extends string = string> {
    size?: 'sm' | 'md' | undefined
    label: string
    value: T
    items: readonly SegmentedTabItem<T>[]
    onChange: (value: T) => void
    className?: string | undefined
  }

  export const SegmentedTabs: <T extends string = string>(
    props: SegmentedTabsProps<T>,
  ) => JSX.Element

  export interface TagProps {
    tone?:
      | 'neutral'
      | 'solid'
      | 'outline'
      | 'quiet'
      | 'info'
      | 'warning'
      | 'danger'
      | 'success'
      | undefined
    className?: string | undefined
    children?: ReactNode
  }

  export const Tag: (props: TagProps) => JSX.Element

  export interface PillProps extends ButtonHTMLAttributes<HTMLButtonElement> {
    active?: boolean | undefined
    className?: string | undefined
    children?: ReactNode
  }

  export const Pill: (props: PillProps) => JSX.Element

  export interface ModalProps {
    open: boolean
    onClose: () => void
    title?: string | undefined
    closeLabel?: string | undefined
    tone?: 'warning' | undefined
    headless?: boolean | undefined
    className?: string | undefined
    contentClassName?: string | undefined
    footer?: ReactNode
    children?: ReactNode
  }

  export const Modal: (props: ModalProps) => JSX.Element | null

  export interface DshIconProps {
    size?: number | undefined
    className?: string | undefined
  }

  export const IconBrowseOutlineRegular: (props: DshIconProps) => JSX.Element
  export const IconLayersOutlineRegular: (props: DshIconProps) => JSX.Element
  export const IconChevronDownOutlineRegular: (props: DshIconProps) => JSX.Element
  export const IconChevronLeftOutlineRegular: (props: DshIconProps) => JSX.Element
  export const IconChevronRightOutlineRegular: (props: DshIconProps) => JSX.Element
  export const IconChevronUpOutlineRegular: (props: DshIconProps) => JSX.Element
  export const IconChecklistOutlineRegular: (props: DshIconProps) => JSX.Element
  export const IconCopyOutlineRegular: (props: DshIconProps) => JSX.Element
  export const IconDownloadOutlineRegular: (props: DshIconProps) => JSX.Element
  export const IconDragHandleOutlineRegular: (props: DshIconProps) => JSX.Element
  export const IconFlatListOutlineRegular: (props: DshIconProps) => JSX.Element
  export const IconPanelLeftOutlineRegular: (props: DshIconProps) => JSX.Element
  export const IconQuestionOutlineRegular: (props: DshIconProps) => JSX.Element
  export const IconSettingsOutlineRegular: (props: DshIconProps) => JSX.Element
  export const IconPlusOutlineRegular: (props: DshIconProps) => JSX.Element
  export const IconSearchOutlineRegular: (props: DshIconProps) => JSX.Element
  export const IconTrashOutlineRegular: (props: DshIconProps) => JSX.Element
  export const IconRefreshOutlineRegular: (props: DshIconProps) => JSX.Element
  export const IconUploadOutlineRegular: (props: DshIconProps) => JSX.Element
  export const IconCloseOutlineRegular: (props: DshIconProps) => JSX.Element
  export const IconCheckOutlineRegular: (props: DshIconProps) => JSX.Element
  export const IconEditOutlineRegular: (props: DshIconProps) => JSX.Element
  export const IconSaveOutlineRegular: (props: DshIconProps) => JSX.Element
}
