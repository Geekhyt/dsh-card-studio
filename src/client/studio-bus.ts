import { useSyncExternalStore } from 'react'
import { notifySubscribers } from './notify.ts'

export interface HostBridgeCallbacks {
  readonly getWorkspaceDir: () => string | undefined
}

export interface SettingsVersionEvent {
  readonly version: number
  readonly source: string
}

const DEFAULT_SETTINGS_EVENT: SettingsVersionEvent = { version: 0, source: '' }

interface StudioBusState {
  settingsEvent: SettingsVersionEvent
  settingsCountsBySource?: Map<string, number>
  bridge: HostBridgeCallbacks
  bridgeSnap: { readonly bridge: HostBridgeCallbacks }
  readonly listeners: Set<() => void>
}

const DEFAULT_BRIDGE: HostBridgeCallbacks = {
  getWorkspaceDir: () => undefined,
}

function getBusState(): StudioBusState {
  const key = '__dshCardStudioBus__'
  const bag = globalThis as unknown as Record<string, StudioBusState | undefined>
  let state = bag[key]
  if (!state) {
    state = {
      settingsEvent: DEFAULT_SETTINGS_EVENT,
      settingsCountsBySource: new Map(),
      bridge: DEFAULT_BRIDGE,
      bridgeSnap: { bridge: DEFAULT_BRIDGE },
      listeners: new Set(),
    }
    bag[key] = state
  } else if (!state.settingsCountsBySource) {
    state.settingsCountsBySource = new Map()
  }
  return state
}

export function setHostBridge(bridge: HostBridgeCallbacks): void {
  const state = getBusState()
  state.bridge = bridge
  state.bridgeSnap = { bridge }
  notifySubscribers(state.listeners, 'StudioBus')
}

export function notifyWorkspaceChanged(): void {
  const state = getBusState()
  state.bridgeSnap = { bridge: state.bridge }
  notifySubscribers(state.listeners, 'StudioBus')
}

export function resetHostBridge(): void {
  setHostBridge(DEFAULT_BRIDGE)
}

export function getHostBridge(): HostBridgeCallbacks {
  return getBusState().bridge
}

export function getHostBridgeSnapshot(): { readonly bridge: HostBridgeCallbacks } {
  return getBusState().bridgeSnap
}

export function subscribeStudioBus(listener: () => void): () => void {
  const state = getBusState()
  state.listeners.add(listener)
  return () => {
    state.listeners.delete(listener)
  }
}

export function notifySettingsChanged(source = ''): void {
  const state = getBusState()
  const counts = state.settingsCountsBySource ?? (state.settingsCountsBySource = new Map())
  counts.set(source, (counts.get(source) ?? 0) + 1)
  state.settingsEvent = {
    version: state.settingsEvent.version + 1,
    source,
  }
  notifySubscribers(state.listeners, 'StudioBus')
}

export function getSettingsVersionSnapshot(): number {
  return getBusState().settingsEvent.version
}

function getForeignSettingsVersionSnapshot(mySource: string): number {
  const state = getBusState()
  return state.settingsEvent.version - (state.settingsCountsBySource?.get(mySource) ?? 0)
}

export function useForeignSettingsVersion(mySource: string): number {
  return useSyncExternalStore(
    subscribeStudioBus,
    () => getForeignSettingsVersionSnapshot(mySource),
    () => 0,
  )
}
