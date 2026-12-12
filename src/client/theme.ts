import { useSyncExternalStore } from 'react'
import { notifySubscribers } from './notify.ts'

const DARK_ATTR = 'data-ds-dark-theme'

function isDarkTheme(): boolean {
  if (typeof document === 'undefined') return false
  if (document.body?.hasAttribute(DARK_ATTR)) return true
  if (document.documentElement?.dataset.theme === 'dark') return true
  if (document.documentElement?.classList.contains('dark')) return true
  return false
}

interface SharedThemeState {
  readonly listeners: Set<() => void>
  observer: MutationObserver | null
}

function getThemeState(): SharedThemeState {
  const key = '__dshCardStudioTheme__'
  const bag = globalThis as unknown as Record<string, SharedThemeState | undefined>
  let state = bag[key]
  if (!state) {
    state = { listeners: new Set(), observer: null }
    bag[key] = state
  }
  return state
}

function subscribeDarkTheme(listener: () => void): () => void {
  if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') {
    return () => {}
  }
  const state = getThemeState()
  state.listeners.add(listener)
  if (state.observer === null) {
    state.observer = new MutationObserver(() => notifySubscribers(state.listeners, 'Theme'))
    if (document.body) {
      state.observer.observe(document.body, {
        attributes: true,
        attributeFilter: [DARK_ATTR, 'class'],
      })
    }
    if (document.documentElement) {
      state.observer.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['data-theme', 'class'],
      })
    }
  }
  return () => {
    state.listeners.delete(listener)
    if (state.listeners.size === 0 && state.observer) {
      state.observer.disconnect()
      state.observer = null
    }
  }
}

export function useDarkTheme(): boolean {
  return useSyncExternalStore(subscribeDarkTheme, isDarkTheme, () => false)
}
