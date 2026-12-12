import type { Context } from '@deepseek-ai/cordis'
import { getShellMessages, PANEL_ID, PLUGIN_ID } from '../shared/shell-meta.ts'
import { setStudioPluginActive } from './chunk-loader.ts'
import { resolveActiveLocale } from './locale.ts'
import { BrandSealIcon } from './shell/BrandIcon.tsx'
import { LazySettingsSection } from './shell/LazySettingsSection.tsx'
import { LazyStudioMain } from './shell/LazyStudioMain.tsx'
import { notifyWorkspaceChanged, resetHostBridge, setHostBridge } from './studio-bus.ts'
import { mountPluginCssSheets, unmountPluginCssSheets } from './style-lifecycle.ts'

export const inject = ['slots', 'sessions']

interface SlotsService {
  inject(
    name: string,
    register: (() => () => void) | (() => Generator<() => void, void, unknown>),
  ): () => void
  register(options: Record<string, unknown>, component: unknown): () => void
}

interface SessionEntryLike {
  readonly id?: string
  readonly cwd?: string
  readonly retainedBy?: { readonly mainView?: number }
}

interface FaceLike<T> {
  getSnapshot?(): T
  subscribe?(listener: () => void): () => void
}

interface SessionsService {
  binding?(sessionId: string): {
    readonly session?: {
      readonly projections?: {
        faceOf?(name: 'workingDirectory'): FaceLike<string | null | undefined> | undefined
      }
    }
  }
  readonly list?: FaceLike<{ readonly byId?: Record<string, SessionEntryLike> } | undefined>
}

interface HostServices {
  readonly slots: SlotsService
  readonly sessions?: SessionsService
}

function activeSessionIdOf(sessions: SessionsService | undefined): string | undefined {
  const byId = sessions?.list?.getSnapshot?.()?.byId
  if (!byId) return undefined
  const active = Object.values(byId).find((s) => (s.retainedBy?.mainView ?? 0) > 0)
  if (active?.id) return active.id
  const keys = Object.keys(byId)
  return keys[0]
}

function resolveWorkspaceDir(sessions: SessionsService | undefined): string | undefined {
  const sid = activeSessionIdOf(sessions)
  if (!sid) return undefined
  const fromProj = sessions
    ?.binding?.(sid)
    ?.session?.projections?.faceOf?.('workingDirectory')
    ?.getSnapshot?.()
  if (fromProj?.trim()) return fromProj
  const fromList = sessions?.list?.getSnapshot?.()?.byId?.[sid]?.cwd
  return fromList?.trim() ? fromList : undefined
}

export function apply(ctx: Context): void {
  const host = ctx as unknown as HostServices
  const { slots } = host

  const sessionsSvc: SessionsService | undefined = host.sessions
  let disposed = false

  let lastWs = resolveWorkspaceDir(sessionsSvc)
  let watchedSid: string | undefined
  let unsubWd: (() => void) | undefined

  setHostBridge({
    getWorkspaceDir: () => resolveWorkspaceDir(sessionsSvc),
  })

  const checkWs = () => {
    if (disposed) return
    const sid = activeSessionIdOf(sessionsSvc)
    if (sid !== watchedSid || (sid && !unsubWd)) {
      unsubWd?.()
      unsubWd = undefined
      watchedSid = sid
      if (sid) {
        unsubWd = sessionsSvc
          ?.binding?.(sid)
          ?.session?.projections?.faceOf?.('workingDirectory')
          ?.subscribe?.(checkWs)
      }
    }
    const nextWs = resolveWorkspaceDir(sessionsSvc)
    if (nextWs !== lastWs) {
      lastWs = nextWs
      notifyWorkspaceChanged()
    }
  }

  ctx.effect(() => {
    const unsubList = sessionsSvc?.list?.subscribe?.(checkWs)
    checkWs()
    if (typeof window !== 'undefined') {
      window.addEventListener('focus', checkWs)
    }
    return () => {
      disposed = true
      unsubList?.()
      unsubWd?.()
      unsubWd = undefined
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', checkWs)
      }
      resetHostBridge()
    }
  }, `${PLUGIN_ID}: bridge`)

  ctx.effect(() => {
    setStudioPluginActive(true)
    mountPluginCssSheets(PLUGIN_ID)
    return () => {
      setStudioPluginActive(false)
      unmountPluginCssSheets(PLUGIN_ID)
    }
  }, `${PLUGIN_ID}: styles`)

  ctx.effect(
    () =>
      slots.inject('sidebar.panellist', () =>
        slots.register(
          {
            name: 'sidebar.panellist',
            id: PANEL_ID,
            order: 45,
            label: () => getShellMessages(resolveActiveLocale()).panelLabel,
          },
          BrandSealIcon,
        ),
      ),
    `${PLUGIN_ID}: sidebar panel`,
  )

  ctx.effect(
    () =>
      slots.inject('main', () =>
        slots.register(
          {
            name: 'main',
            key: PANEL_ID,
          },
          LazyStudioMain,
        ),
      ),
    `${PLUGIN_ID}: main view`,
  )

  ctx.effect(
    () =>
      slots.inject('settings.section', () =>
        slots.register(
          {
            name: 'settings.section',
            id: PANEL_ID,
            order: 45,
            label: () => getShellMessages(resolveActiveLocale()).panelLabel,
          },
          LazySettingsSection,
        ),
      ),
    `${PLUGIN_ID}: settings section`,
  )
}
