import { memo } from 'react'
import { resolveCardPalette, resolveThemeById } from '../../shared/themes.ts'
import { useFontTabPreload } from '../dom-hooks.ts'
import { InspectorBackdropTab } from './inspector/InspectorBackdropTab.tsx'
import { InspectorElementsTab } from './inspector/InspectorElementsTab.tsx'
import { InspectorLayoutTab } from './inspector/InspectorLayoutTab.tsx'
import { InspectorTextTab } from './inspector/InspectorTextTab.tsx'
import type {
  CommitCardFn,
  CommitOptions,
  InspectorTab,
  InspectorTabContext,
} from './inspector/inspector-helpers.tsx'
import css from './Studio.module.css'

export type { CommitCardFn, CommitOptions, InspectorTab }

export type EditorInspectorProps = Omit<
  InspectorTabContext,
  'activeTheme' | 'activePalette' | 'readOnly'
> & {
  readonly id?: string
  readonly labelledBy?: string
  readonly tab: InspectorTab
  readonly activeTheme?: InspectorTabContext['activeTheme']
  readonly activePalette?: InspectorTabContext['activePalette']
  readonly readOnly?: boolean
}

export const EditorInspector = memo(function EditorInspector(props: EditorInspectorProps) {
  const { id, labelledBy, tab, card, customThemes, readOnly = false } = props
  useFontTabPreload(tab === 'text')
  const activeTheme = props.activeTheme ?? resolveThemeById(card.theme, customThemes)
  const activePalette =
    props.activePalette ?? resolveCardPalette(activeTheme, card.surface, card.overrides?.background)
  const ctx: InspectorTabContext = { ...props, readOnly, activeTheme, activePalette }

  return (
    <div id={id} role="tabpanel" aria-labelledby={labelledBy} className={css.inspectorScroll}>
      {tab === 'el' ? <InspectorElementsTab ctx={ctx} /> : null}
      {tab === 'bg' ? <InspectorBackdropTab ctx={ctx} /> : null}
      {tab === 'layout' ? <InspectorLayoutTab ctx={ctx} /> : null}
      {tab === 'text' ? <InspectorTextTab ctx={ctx} /> : null}
    </div>
  )
})
