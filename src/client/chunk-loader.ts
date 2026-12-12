import type * as StudioChunk from './chunks/studio-chunk.ts'
import { notifySubscribers } from './notify.ts'
import { mountPluginCssSheets } from './style-lifecycle.ts'

declare const __DSH_BUNDLED_CLIENT__: boolean | undefined
declare const require: ((id: string) => unknown) & {
  async: (chunk: string) => Promise<unknown>
}

export type StudioChunkModule = typeof StudioChunk

export interface StudioChunkSnapshot {
  readonly chunk: StudioChunkModule | null
  readonly error: string | null
}

const PENDING_SNAPSHOT: StudioChunkSnapshot = Object.freeze({ chunk: null, error: null })

let moduleSync: StudioChunkModule | null = null
let inflight: Promise<StudioChunkModule> | null = null
let snapshot: StudioChunkSnapshot = PENDING_SNAPSHOT
let pluginActive = true
const listeners = new Set<() => void>()

export function setStudioPluginActive(active: boolean): void {
  pluginActive = active
}

export function loadStudioChunk(): Promise<StudioChunkModule> {
  if (moduleSync !== null) {
    if (pluginActive) mountPluginCssSheets()
    return Promise.resolve(moduleSync)
  }
  if (inflight === null) {
    if (snapshot.error !== null) {
      snapshot = PENDING_SNAPSHOT
      notifySubscribers(listeners, 'StudioChunk')
    }
    const raw = Promise.resolve().then(() =>
      typeof __DSH_BUNDLED_CLIENT__ !== 'undefined' && __DSH_BUNDLED_CLIENT__
        ? (require.async('./client.studio.js') as Promise<StudioChunkModule>)
        : import('./chunks/studio-chunk.ts'),
    )
    inflight = raw.then(
      (mod) => {
        moduleSync = mod
        snapshot = Object.freeze({ chunk: mod, error: null })
        if (pluginActive) mountPluginCssSheets()
        notifySubscribers(listeners, 'StudioChunk')
        return mod
      },
      (err: unknown) => {
        inflight = null
        snapshot = Object.freeze({
          chunk: null,
          error: err instanceof Error ? err.message : String(err),
        })
        notifySubscribers(listeners, 'StudioChunk')
        throw err
      },
    )
  }
  return inflight
}

export function retryStudioChunk(): void {
  if (moduleSync !== null || inflight !== null) return
  void loadStudioChunk().catch(() => {})
}

export function getStudioChunkSnapshot(): StudioChunkSnapshot {
  return snapshot
}

export function getStudioChunkServerSnapshot(): StudioChunkSnapshot {
  return moduleSync !== null ? snapshot : PENDING_SNAPSHOT
}

export function subscribeStudioChunk(listener: () => void): () => void {
  listeners.add(listener)
  if (moduleSync === null && inflight === null && snapshot.error === null) {
    void loadStudioChunk().catch(() => {})
  }
  return () => {
    listeners.delete(listener)
  }
}
