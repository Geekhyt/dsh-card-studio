import { act, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, vi } from 'vitest'
import { setLocalePreference } from '../../src/client/i18n.ts'
import {
  getHostBridge,
  type HostBridgeCallbacks,
  resetHostBridge,
  setHostBridge,
} from '../../src/client/studio-bus.ts'
import { type CardDocument, createDefaultCard } from '../../src/shared/schema.ts'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

export interface MountedRoot {
  readonly container: HTMLDivElement
  readonly root: Root
  readonly render: (element: ReactElement) => void
  readonly unmount: () => void
}

export interface FontSheetStubOptions {
  readonly mode?: 'load' | 'manual'
}

export interface FontSheetStubHandle {
  readonly appendedLinks: HTMLLinkElement[]
  readonly restore: () => void
}

interface HappyDomWindowLike {
  readonly happyDOM?: {
    readonly settings?: {
      handleDisabledFileLoadingAsSuccess?: boolean
    }
  }
}

const activeMounts = new Set<MountedRoot>()
const restoreCallbacks: Array<() => void> = []
let activeFontStub: FontSheetStubHandle | null = null

export function createCard(overrides?: Parameters<typeof createDefaultCard>[0]): CardDocument {
  return createDefaultCard(overrides)
}

export function mount(initialElement?: ReactElement): MountedRoot {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  let unmounted = false
  const handle: MountedRoot = {
    container,
    root,
    render(element: ReactElement) {
      act(() => {
        root.render(element)
      })
    },
    unmount() {
      if (unmounted) return
      unmounted = true
      activeMounts.delete(handle)
      act(() => {
        root.unmount()
      })
      container.remove()
    },
  }
  activeMounts.add(handle)
  if (initialElement) {
    handle.render(initialElement)
  }
  return handle
}

export async function flush(ms?: number): Promise<void> {
  await act(async () => {
    if (typeof ms === 'number' && ms > 0) {
      await new Promise((r) => setTimeout(r, ms))
    } else {
      await Promise.resolve()
      await Promise.resolve()
    }
  })
}

export function mockFetch(handler: typeof globalThis.fetch): () => void {
  const orig = globalThis.fetch
  globalThis.fetch = handler
  let restored = false
  const restore = () => {
    if (restored) return
    restored = true
    globalThis.fetch = orig
  }
  restoreCallbacks.push(restore)
  return restore
}

export function stubHostBridge(bridge: HostBridgeCallbacks): () => void {
  const orig = getHostBridge()
  setHostBridge(bridge)
  let restored = false
  const restore = () => {
    if (restored) return
    restored = true
    setHostBridge(orig)
  }
  restoreCallbacks.push(restore)
  return restore
}

export function stubExternalFontSheets(options: FontSheetStubOptions = {}): FontSheetStubHandle {
  const mode = options.mode ?? 'load'
  if (activeFontStub) {
    activeFontStub.restore()
  }
  const origAppend = document.head.appendChild.bind(document.head)
  const appendedLinks: HTMLLinkElement[] = []
  let restored = false

  document.head.appendChild = (<T extends Node>(node: T): T => {
    if (node instanceof HTMLLinkElement) {
      const isExternalStylesheet = node.rel === 'stylesheet' && /^https?:\/\//i.test(node.href)
      const isTrackedFontLink = Boolean(node.dataset.fcFont) || isExternalStylesheet
      if (isTrackedFontLink) {
        appendedLinks.push(node)
        if (mode === 'manual') {
          return node
        }
        const happySettings = (window as unknown as HappyDomWindowLike).happyDOM?.settings
        const prev = happySettings?.handleDisabledFileLoadingAsSuccess
        if (happySettings) {
          happySettings.handleDisabledFileLoadingAsSuccess = true
        }
        try {
          return origAppend(node)
        } finally {
          if (happySettings) {
            happySettings.handleDisabledFileLoadingAsSuccess = prev
          }
        }
      }
      if (node.rel === 'preconnect') {
        return node
      }
    }
    return origAppend(node)
  }) as typeof document.head.appendChild

  const handle: FontSheetStubHandle = {
    appendedLinks,
    restore() {
      if (restored) return
      restored = true
      document.head.appendChild = origAppend
      if (activeFontStub === handle) {
        activeFontStub = null
      }
    },
  }
  activeFontStub = handle
  return handle
}

export function cleanupDom(): void {
  try {
    for (const m of [...activeMounts]) {
      m.unmount()
    }
    activeMounts.clear()

    while (restoreCallbacks.length > 0) {
      const fn = restoreCallbacks.pop()
      fn?.()
    }

    if (activeFontStub) {
      for (const link of activeFontStub.appendedLinks) {
        link.onerror?.(new Event('error'))
        link.remove()
      }
      activeFontStub.restore()
    }

    for (const link of [
      ...document.head.querySelectorAll<HTMLLinkElement>(
        'link[data-fc-font], link[rel="preconnect"]',
      ),
    ]) {
      link.onerror?.(new Event('error'))
      link.remove()
    }

    document.body.innerHTML = ''
    resetHostBridge()
    Reflect.deleteProperty(globalThis, '__dshCardStudioBus__')
    setLocalePreference('auto')
  } finally {
    vi.useRealTimers()
  }
}

export function setupDomHarness(): void {
  beforeEach(() => {
    stubExternalFontSheets({ mode: 'load' })
  })
  afterEach(() => {
    cleanupDom()
  })
}
