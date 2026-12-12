import { useSyncExternalStore } from 'react'
import {
  getShellMessages,
  normalizeLocale,
  type ShellMessages,
  type UiLocale,
} from '../shared/shell-meta.ts'
import { notifySubscribers } from './notify.ts'

interface SharedLocaleState {
  override: 'auto' | UiLocale
  readonly listeners: Set<() => void>
  observer: MutationObserver | null
}

function getLocaleState(): SharedLocaleState {
  const key = '__dshCardStudioLocale__'
  const bag = globalThis as unknown as Record<string, SharedLocaleState | undefined>
  let state = bag[key]
  if (!state) {
    state = { override: 'auto', listeners: new Set(), observer: null }
    bag[key] = state
  }
  return state
}

export function setLocalePreference(pref: 'auto' | UiLocale): void {
  const state = getLocaleState()
  if (state.override === pref) return
  state.override = pref
  notifySubscribers(state.listeners, 'Locale')
}

export function getLocalePreference(): 'auto' | UiLocale {
  return getLocaleState().override
}

export function resolveActiveLocale(): UiLocale {
  const state = getLocaleState()
  if (state.override !== 'auto') return state.override
  if (typeof document !== 'undefined' && document.documentElement?.lang) {
    return normalizeLocale(document.documentElement.lang)
  }
  if (typeof navigator !== 'undefined' && navigator.language) {
    return normalizeLocale(navigator.language)
  }
  return 'zh-CN'
}

function subscribeActiveLocale(listener: () => void): () => void {
  const state = getLocaleState()
  state.listeners.add(listener)
  if (
    state.observer === null &&
    typeof document !== 'undefined' &&
    typeof MutationObserver !== 'undefined' &&
    document.documentElement
  ) {
    state.observer = new MutationObserver(() => notifySubscribers(state.listeners, 'Locale'))
    state.observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['lang'],
    })
  }
  return () => {
    state.listeners.delete(listener)
    if (state.listeners.size === 0 && state.observer) {
      state.observer.disconnect()
      state.observer = null
    }
  }
}

export function useCardLocale(): UiLocale {
  return useSyncExternalStore(subscribeActiveLocale, resolveActiveLocale, () => 'zh-CN')
}

export function useShellMessages(): ShellMessages {
  return getShellMessages(useCardLocale())
}
