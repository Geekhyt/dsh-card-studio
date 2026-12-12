import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  FONT_PAIR_MAP,
  FONT_PAIRINGS,
  LEGACY_ROLE_FONT_ALIAS,
  ROLE_FONT_MAP,
} from '../shared/fonts.ts'
import type { CardDocument, CustomFontEntry } from '../shared/schema.ts'
import {
  ensureCustomFontFaces,
  ensurePreconnect,
  isFontPairWarm,
  loadSpecSheets,
  pairFontSpecs,
  preloadFontPair,
  uniqueFontSample,
  warmPairSheets,
} from './studio/font-loader.ts'

const useIsoLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect

export function useLatestRef<T>(value: T) {
  const ref = useRef(value)
  useIsoLayoutEffect(() => {
    ref.current = value
  })
  return ref
}

export function useLatestCallback<A extends readonly unknown[], R>(
  fn: (...args: A) => R,
): (...args: A) => R {
  const ref = useLatestRef(fn)
  return useCallback((...args: A) => ref.current(...args), [ref])
}

export function useSyncRef<T>(targetRef: { current: T | null } | undefined, value: T | null): void {
  useIsoLayoutEffect(() => {
    if (!targetRef) return
    targetRef.current = value
    return () => {
      if (targetRef.current === value) {
        targetRef.current = null
      }
    }
  }, [targetRef, value])
}

export function useCommitFocus(
  containerRef: RefObject<HTMLElement | null>,
  selector: string | null,
  activeKey: string | number,
): void {
  useIsoLayoutEffect(() => {
    if (!selector) return
    containerRef.current?.querySelector<HTMLElement>(selector)?.focus()
  }, [containerRef, selector, activeKey])
}

export function useAbortableLoad(
  loader: (signal: AbortSignal) => Promise<void>,
  depsKey: string,
): void {
  const loaderRef = useLatestRef(loader)
  useEffect(() => {
    const controller = new AbortController()
    void loaderRef.current(controller.signal).catch(() => {})
    return () => controller.abort()
  }, [depsKey])
}

function useWindowEvent<K extends keyof WindowEventMap>(
  type: K,
  handler: (event: WindowEventMap[K]) => void,
  enabled = true,
  capture = false,
): void {
  const handlerRef = useLatestRef(handler)
  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return
    const listener = (ev: WindowEventMap[K]) => handlerRef.current(ev)
    window.addEventListener(type, listener, capture)
    return () => window.removeEventListener(type, listener, capture)
  }, [type, enabled, capture])
}

export function useWindowKeydown(
  handler: (event: KeyboardEvent) => void,
  enabled = true,
  capture = false,
): void {
  useWindowEvent('keydown', handler, enabled, capture)
}

export function useWindowPaste(handler: (event: ClipboardEvent) => void, enabled = true): void {
  useWindowEvent('paste', handler, enabled)
}

function observeElResize(el: HTMLElement, onMeasure: () => void): (() => void) | undefined {
  onMeasure()
  if (typeof ResizeObserver === 'undefined') return undefined
  const ro = new ResizeObserver(onMeasure)
  ro.observe(el)
  return () => ro.disconnect()
}

export function useElementWidth(ref: RefObject<HTMLElement | null>, fallback = 960): number {
  return useElementSize(ref, fallback, 1, true).width
}

export function useElementSize(
  ref: RefObject<HTMLElement | null>,
  fallbackWidth = 760,
  fallbackHeight = 620,
  widthOnly = false,
): { readonly width: number; readonly height: number } {
  const [size, setSize] = useState<{ readonly width: number; readonly height: number }>({
    width: fallbackWidth,
    height: fallbackHeight,
  })
  useIsoLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    return observeElResize(el, () => {
      const rect = el.getBoundingClientRect()
      const nextW = Math.round(rect.width)
      const nextH = widthOnly ? fallbackHeight : Math.round(rect.height)
      if (nextW <= 0 || (!widthOnly && nextH <= 0)) return
      setSize((prev) =>
        prev.width === nextW && prev.height === nextH ? prev : { width: nextW, height: nextH },
      )
    })
  }, [ref, widthOnly, fallbackHeight])
  return size
}

export function useElementLayoutHeight(
  source: RefObject<HTMLElement | null> | (() => HTMLElement | null),
  activeKey: string,
): number {
  const [height, setHeight] = useState(0)
  const sourceRef = useLatestRef(source)
  useIsoLayoutEffect(() => {
    if (activeKey === '') {
      setHeight((prev) => (prev === 0 ? prev : 0))
      return
    }
    const cur = sourceRef.current
    const el = typeof cur === 'function' ? cur() : cur.current
    if (!el) return
    return observeElResize(el, () => {
      const next = Math.ceil(el.offsetHeight)
      if (next > 0) setHeight((prev) => (prev === next ? prev : next))
    })
  }, [activeKey])
  return activeKey === '' ? 0 : height
}

export function useDebouncedCallback(
  triggerKey: string,
  delayMs: number,
  callback: () => void,
  enabled = true,
  flushOnUnmount = false,
): { readonly cancel: () => boolean } {
  const cbRef = useLatestRef(callback)
  const lastKeyRef = useRef<string | null>(null)
  const pendingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const flushOnUnmountRef = useLatestRef(flushOnUnmount)

  useEffect(
    () => () => {
      if (flushOnUnmountRef.current && pendingTimerRef.current !== null) {
        clearTimeout(pendingTimerRef.current)
        pendingTimerRef.current = null
        cbRef.current()
      }
    },
    [],
  )

  useEffect(() => {
    const prevKey = lastKeyRef.current
    lastKeyRef.current = triggerKey
    if (!enabled || prevKey === null || prevKey === triggerKey) return
    const timer = setTimeout(() => {
      pendingTimerRef.current = null
      cbRef.current()
    }, delayMs)
    pendingTimerRef.current = timer
    return () => {
      if (pendingTimerRef.current === timer) {
        pendingTimerRef.current = null
      }
      clearTimeout(timer)
    }
  }, [triggerKey, delayMs, enabled])

  return {
    cancel: () => {
      if (pendingTimerRef.current !== null) {
        clearTimeout(pendingTimerRef.current)
        pendingTimerRef.current = null
        return true
      }
      return false
    },
  }
}

export function useCustomFontsLoader(customFonts: readonly CustomFontEntry[]): void {
  useEffect(() => {
    ensureCustomFontFaces(customFonts)
  }, [customFonts])
}

export function useScrollIntoViewOnce(ref: RefObject<HTMLElement | null>, active: boolean): void {
  const doneRef = useRef(false)
  useEffect(() => {
    if (!active) {
      doneRef.current = false
      return
    }
    if (doneRef.current) return
    const el = ref.current
    if (!el) return
    doneRef.current = true
    el.scrollIntoView?.({ block: 'nearest' })
  }, [ref, active])
}

export function useFontPairLoader(
  fontPairId: string,
  roleOverrides: readonly (string | null | undefined)[],
  customFonts: readonly CustomFontEntry[],
): void {
  const overridesKey = roleOverrides.filter(Boolean).join('|')

  useEffect(() => {
    ensurePreconnect()
    const pair = FONT_PAIR_MAP.get(fontPairId)
    if (pair) void warmPairSheets(fontPairId, pair)
    if (overridesKey) {
      for (const rawId of overridesKey.split('|')) {
        const id = LEGACY_ROLE_FONT_ALIAS[rawId] ?? rawId
        loadSpecSheets(ROLE_FONT_MAP.get(id) ?? FONT_PAIR_MAP.get(id))
      }
    }
    ensureCustomFontFaces(customFonts)
  }, [fontPairId, overridesKey, customFonts])
}

export function useFontTabPreload(active: boolean): void {
  useEffect(() => {
    if (!active) return
    ensurePreconnect()
    for (const pair of FONT_PAIRINGS) loadSpecSheets(pair)
  }, [active])
}

export function useCardsFontPreload(cards: readonly CardDocument[]): void {
  const key = cards
    .slice(0, 12)
    .map((c) => c.typography.fontPair)
    .join(',')
  const cardsRef = useLatestRef(cards)
  useEffect(() => {
    if (!key) return
    ensurePreconnect()
    const seen = new Set<string>()
    for (const c of cardsRef.current.slice(0, 12)) {
      const pairId = c.typography.fontPair
      const sample =
        c.content.pages.length > 0
          ? c.content.pages.map((p) => `${p.title}${p.markdown.slice(0, 80)}`).join('')
          : `${c.title}${c.content.markdown.slice(0, 140)}`
      if (!seen.has(pairId)) {
        seen.add(pairId)
        void preloadFontPair(pairId, sample)
      }
    }
    loadSpecSheets(ROLE_FONT_MAP.get('noto-sans'))
  }, [key])
}

export function useSmoothFontPair(
  targetPairId: string,
  sampleText: string,
): readonly [string, string | null] {
  const [shownPairId, setShownPairId] = useState(targetPairId)
  const sampleRef = useLatestRef(sampleText)

  useEffect(() => {
    if (shownPairId === targetPairId) return
    let cancelled = false
    const commit = () => {
      if (!cancelled) setShownPairId(targetPairId)
    }
    const pair = FONT_PAIR_MAP.get(targetPairId)
    const hasFontApi = typeof document.fonts?.load === 'function'
    const sample = pair && hasFontApi ? uniqueFontSample(sampleRef.current) : ''
    if (
      !pair ||
      !hasFontApi ||
      (isFontPairWarm(targetPairId) &&
        (!sample || pairFontSpecs(pair).every((font) => document.fonts.check?.(font, sample))))
    ) {
      commit()
      return
    }
    const timer = setTimeout(commit, 900)
    void preloadFontPair(targetPairId, sample).then(() => {
      clearTimeout(timer)
      commit()
    })
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [targetPairId, shownPairId])

  return [shownPairId, shownPairId === targetPairId ? null : targetPairId] as const
}

export function useTitleContentSync(
  ref: RefObject<HTMLElement | null>,
  text: string,
  isEditing: boolean,
  syncVersion: string | number = 0,
): void {
  const prevRef = useRef<{ el: HTMLElement | null; v: string | number }>({
    el: null,
    v: syncVersion,
  })
  useIsoLayoutEffect(() => {
    const el = ref.current
    const prev = prevRef.current
    const force = el !== prev.el || syncVersion !== prev.v
    prev.el = el
    prev.v = syncVersion
    if (el && (force || !isEditing) && (el.textContent ?? '') !== text) {
      el.textContent = text
    }
  })
}

export function useRichContentSync(
  ref: RefObject<HTMLElement | null>,
  syncKey: string,
  paused: boolean,
  renderDom: (el: HTMLElement) => void,
): void {
  const renderRef = useLatestRef(renderDom)
  const lastAppliedKeyRef = useRef<string | null>(null)
  useIsoLayoutEffect(() => {
    const el = ref.current
    if (!el || paused) return
    if (el.dataset.fcRichKey === syncKey && el.childNodes.length > 0) {
      lastAppliedKeyRef.current = syncKey
      return
    }
    if (lastAppliedKeyRef.current === syncKey && el.childNodes.length > 0) return
    lastAppliedKeyRef.current = syncKey
    renderRef.current(el)
  }, [ref, syncKey, paused])
}

export function useDocumentSelectionChange(enabled: boolean, onChange: () => void): void {
  const cbRef = useLatestRef(onChange)
  useEffect(() => {
    if (!enabled || typeof document === 'undefined') return
    const listener = () => cbRef.current()
    document.addEventListener('selectionchange', listener)
    return () => document.removeEventListener('selectionchange', listener)
  }, [enabled])
}

export function useIsMountedRef(): { readonly current: boolean } {
  const ref = useRef(true)
  useEffect(() => {
    ref.current = true
    return () => {
      ref.current = false
    }
  }, [])
  return ref
}

export function useUnmountCleanup(cleanup: () => void): void {
  const cleanupRef = useLatestRef(cleanup)
  useEffect(() => {
    return () => cleanupRef.current()
  }, [])
}
