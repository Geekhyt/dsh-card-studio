import { useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { isBuiltinSizePreset } from '../../shared/constants.ts'
import {
  type CardDocument,
  type CustomFontEntry,
  createDefaultCard,
  DEFAULT_SETTINGS,
  normalizeTimestampFormat,
  pickBrand,
  type ThemeDefinition,
  type UserSettings,
} from '../../shared/schema.ts'
import { MOSE_THEMES, preserveDeletedThemeOnCard, TIANGUANG_THEMES } from '../../shared/themes.ts'
import { cardApi } from '../api-client.ts'
import { useAbortableLoad, useLatestCallback, useLatestRef } from '../dom-hooks.ts'
import { setLocalePreference, useCardMessages } from '../i18n.ts'
import {
  getHostBridge,
  getHostBridgeSnapshot,
  notifySettingsChanged,
  subscribeStudioBus,
  useForeignSettingsVersion,
} from '../studio-bus.ts'
import { useDarkTheme } from '../theme.ts'
import { EditorView } from './EditorView.tsx'
import { HomeView } from './HomeView.tsx'
import { SettingsView } from './SettingsView.tsx'
import css from './Studio.module.css'
import { isAbortError, linkAbortSignal } from './studio-utils.ts'

type StudioView =
  | { readonly kind: 'home' }
  | {
      readonly kind: 'editor'
      readonly card: CardDocument
      readonly workspaceDir: string | undefined
    }
  | { readonly kind: 'settings'; readonly returnTo: 'home' }
  | {
      readonly kind: 'settings'
      readonly returnTo: 'editor'
      readonly card: CardDocument
      readonly workspaceDir: string | undefined
      readonly focusSection?: 'fonts'
    }

interface GlobalResourcesSnapshot {
  readonly settings: UserSettings
  readonly customThemes: readonly ThemeDefinition[]
  readonly customFonts: readonly CustomFontEntry[]
  readonly fontTotalBytes: number
}

interface WorkspaceCardsSnapshot {
  readonly cards: readonly CardDocument[]
  readonly readOnly: boolean
}

let globalResourcesCache: GlobalResourcesSnapshot | null = null
const workspaceCardsCache = new Map<string, WorkspaceCardsSnapshot>()
const cardWriteQueues = new Map<string, Promise<unknown>>()

const currentWs = () => getHostBridge().getWorkspaceDir()

function useWorkspaceDir(): string | undefined {
  const snap = useSyncExternalStore(
    subscribeStudioBus,
    getHostBridgeSnapshot,
    getHostBridgeSnapshot,
  )
  return useMemo(() => snap.bridge.getWorkspaceDir(), [snap])
}

function fetchSettingsBundle(ws: string | undefined, signal?: AbortSignal) {
  return Promise.all([
    cardApi.getSettings(ws, signal),
    cardApi.listCustomThemes(signal),
    cardApi.listFonts(signal),
  ])
}

function workspaceCacheKey(ws: string | undefined): string {
  return ws?.trim() || '__default__'
}

function setGlobalCache(next: GlobalResourcesSnapshot): void {
  if (
    globalResourcesCache &&
    globalResourcesCache.settings.storageMode !== next.settings.storageMode
  ) {
    workspaceCardsCache.clear()
  }
  globalResourcesCache = next
}

function updateGlobalCache(patch: Partial<GlobalResourcesSnapshot>): void {
  if (globalResourcesCache) setGlobalCache({ ...globalResourcesCache, ...patch })
}

function updateWorkspaceCardsCache(
  ws: string | undefined,
  patch:
    | Partial<WorkspaceCardsSnapshot>
    | ((cur: WorkspaceCardsSnapshot) => Partial<WorkspaceCardsSnapshot>),
): void {
  const key = workspaceCacheKey(ws)
  const cur = workspaceCardsCache.get(key)
  if (cur) {
    workspaceCardsCache.set(key, {
      ...cur,
      ...(typeof patch === 'function' ? patch(cur) : patch),
    })
  }
}

function cleanDeletedThemeInWorkspaceCache(doomed: ThemeDefinition): void {
  for (const [key, snap] of workspaceCardsCache.entries()) {
    if (snap.cards.some((c) => c.theme === doomed.id)) {
      workspaceCardsCache.set(key, {
        ...snap,
        cards: snap.cards.map((c) => preserveDeletedThemeOnCard(c, doomed)),
      })
    }
  }
}

function enqueueCardSave(
  ownerWs: string | undefined,
  card: CardDocument,
  onSuccessReadOnly: (readOnly: boolean) => void,
  fallbackReadOnly: () => boolean,
): Promise<{ readonly ok: boolean; readonly readOnly: boolean }> {
  const ownerKey = workspaceCacheKey(ownerWs)
  const queueKey = `${ownerKey}::${card.id}`
  const run = async (): Promise<{ readonly ok: boolean; readonly readOnly: boolean }> => {
    try {
      const res = await cardApi.saveCard(card, ownerWs)
      if (!res.persisted && !res.readOnly) {
        return { ok: false, readOnly: false }
      }
      onSuccessReadOnly(res.readOnly)
      updateWorkspaceCardsCache(ownerWs, { readOnly: res.readOnly })
      return { ok: true, readOnly: res.readOnly }
    } catch {
      return { ok: false, readOnly: fallbackReadOnly() }
    }
  }
  const prev = cardWriteQueues.get(queueKey)
  const next = prev ? prev.catch(() => undefined).then(run) : run()
  cardWriteQueues.set(queueKey, next)
  void next.finally(() => {
    if (cardWriteQueues.get(queueKey) === next) {
      cardWriteQueues.delete(queueKey)
    }
  })
  return next
}

interface SettingsQueueEntry {
  promise: Promise<boolean>
  active: number
}

const settingsWriteQueues = new WeakMap<{ current: number }, SettingsQueueEntry>()

export function runSettingsUpdate(options: {
  readonly reqSeqRef: { current: number }
  readonly committedRef?: { current: UserSettings }
  readonly patch: Partial<UserSettings>
  readonly migrateCards: boolean
  readonly ws: string | undefined
  readonly prevSettings: UserSettings
  readonly setSettings: (next: UserSettings) => void
  readonly setError: (hasError: boolean) => void
  readonly onStorageModeChanged?: () => void
  readonly source?: string
}): Promise<boolean> {
  const {
    reqSeqRef,
    committedRef,
    patch,
    migrateCards,
    ws,
    prevSettings,
    setSettings,
    setError,
    onStorageModeChanged,
    source,
  } = options
  const seq = ++reqSeqRef.current
  const existing = settingsWriteQueues.get(reqSeqRef)
  if (!existing || existing.active === 0) {
    setError(false)
  }
  setSettings({ ...prevSettings, ...patch })
  const entry: SettingsQueueEntry = existing ?? { promise: Promise.resolve(true), active: 0 }
  const queued = entry.active > 0
  entry.active += 1
  settingsWriteQueues.set(reqSeqRef, entry)
  const execute = async (): Promise<boolean> => {
    const prevConfirmed = committedRef ? committedRef.current : prevSettings
    try {
      const res = await cardApi.updateSettings(patch, { migrateCards, workspaceDir: ws })
      if (committedRef) committedRef.current = res.settings
      if (res.settings.storageMode !== prevConfirmed.storageMode) onStorageModeChanged?.()
      const isLatest = seq === reqSeqRef.current
      if (isLatest) {
        setSettings(res.settings)
        setLocalePreference(res.settings.language)
      }
      notifySettingsChanged(source)
      return isLatest
    } catch {
      setError(true)
      if (seq !== reqSeqRef.current) return false
      const rollback = committedRef ? committedRef.current : prevSettings
      setSettings(rollback)
      setLocalePreference(rollback.language)
      return false
    } finally {
      entry.active -= 1
    }
  }
  const resultPromise = queued ? entry.promise.then(execute, execute) : execute()
  entry.promise = resultPromise
  void resultPromise.finally(() => {
    if (entry.active === 0 && entry.promise === resultPromise) {
      settingsWriteQueues.delete(reqSeqRef)
    }
  })
  return resultPromise
}

function useStudioSettingsState(
  source: string,
  initialReadOnly = false,
  onStorageModeChanged?: (migrateCards: boolean) => void,
) {
  const settingsVersion = useForeignSettingsVersion(source)
  const [settings, setSettings] = useState<UserSettings>(
    () => globalResourcesCache?.settings ?? DEFAULT_SETTINGS,
  )
  const [customThemes, setCustomThemes] = useState<readonly ThemeDefinition[]>(
    () => globalResourcesCache?.customThemes ?? [],
  )
  const [customFonts, setCustomFonts] = useState<readonly CustomFontEntry[]>(
    () => globalResourcesCache?.customFonts ?? [],
  )
  const [fontTotalBytes, setFontTotalBytes] = useState(
    () => globalResourcesCache?.fontTotalBytes ?? 0,
  )
  const [readOnly, setReadOnly] = useState(initialReadOnly)
  const [settingsError, setSettingsError] = useState(false)
  const settingsReqSeqRef = useRef(0)
  const settingsWriteGenRef = useRef(0)
  const committedSettingsRef = useRef(globalResourcesCache?.settings ?? DEFAULT_SETTINGS)
  const settingsRef = useLatestRef(settings)
  const customThemesRef = useLatestRef(customThemes)

  const updateSettings = useLatestCallback(
    async (patch: Partial<UserSettings>, migrateCards: boolean = false): Promise<void> => {
      settingsWriteGenRef.current += 1
      const ws = currentWs()
      const prevSettings = settingsRef.current
      await runSettingsUpdate({
        reqSeqRef: settingsReqSeqRef,
        committedRef: committedSettingsRef,
        patch,
        migrateCards,
        ws,
        prevSettings,
        setSettings: (next) => {
          settingsRef.current = next
          setSettings(next)
          updateGlobalCache({ settings: next })
        },
        setError: setSettingsError,
        onStorageModeChanged: () => onStorageModeChanged?.(migrateCards),
        source,
      })
    },
  )

  const hasInFlightWrite = () => (settingsWriteQueues.get(settingsReqSeqRef)?.active ?? 0) > 0
  const captureWriteGuard = () => (hasInFlightWrite() ? -1 : settingsWriteGenRef.current)
  const shouldPreserveSettings = (guard: number) =>
    guard < 0 || hasInFlightWrite() || settingsWriteGenRef.current !== guard

  const commitLoadedBundle = (
    writeGuard: number,
    s: { readonly settings: UserSettings },
    t: { readonly themes: readonly ThemeDefinition[] },
    f: { readonly fonts: readonly CustomFontEntry[]; readonly totalBytes: number },
    isReadOnly: boolean,
  ): UserSettings => {
    const preserveSettings = shouldPreserveSettings(writeGuard)
    const effective = preserveSettings ? committedSettingsRef.current : s.settings
    if (!preserveSettings) {
      setSettingsError(false)
      committedSettingsRef.current = effective
      settingsRef.current = effective
      setSettings(effective)
      setLocalePreference(effective.language)
    }
    setGlobalCache({
      settings: effective,
      customThemes: t.themes,
      customFonts: f.fonts,
      fontTotalBytes: f.totalBytes,
    })
    setReadOnly(isReadOnly)
    setCustomThemes(t.themes)
    setCustomFonts(f.fonts)
    setFontTotalBytes(f.totalBytes)
    return effective
  }

  const runResourceAction = async (fn: () => Promise<void>, clearErr = false): Promise<boolean> => {
    if (clearErr) setSettingsError(false)
    try {
      await fn()
      notifySettingsChanged(source)
      return true
    } catch {
      setSettingsError(true)
      return false
    }
  }

  const applyCustomThemes = (themes: readonly ThemeDefinition[]) => {
    setCustomThemes(themes)
    updateGlobalCache({ customThemes: themes })
  }

  const deleteCustomTheme = async (
    id: string,
    onDeleted?: (doomed: ThemeDefinition) => void,
  ): Promise<boolean> => {
    const doomed = customThemesRef.current.find((t) => t.id === id)
    const ok = await runResourceAction(async () => {
      applyCustomThemes((await cardApi.deleteCustomTheme(id)).themes)
    }, true)
    if (!ok) return false
    const fallbackId = doomed?.tone === 'dark' ? MOSE_THEMES[0]!.id : TIANGUANG_THEMES[0]!.id
    const cur = settingsRef.current
    const hasDanglingDefault = cur.defaultTheme === id
    const hasDanglingBrand = cur.brands.some((b) => b.defaultTheme === id)
    if (hasDanglingDefault || hasDanglingBrand) {
      await updateSettings({
        ...(hasDanglingDefault ? { defaultTheme: fallbackId } : {}),
        ...(hasDanglingBrand
          ? {
              brands: cur.brands.map((b) =>
                b.defaultTheme === id ? { ...b, defaultTheme: fallbackId } : b,
              ),
            }
          : {}),
      })
    }
    if (doomed) {
      cleanDeletedThemeInWorkspaceCache(doomed)
      onDeleted?.(doomed)
    }
    return true
  }

  const onSaveTheme = useLatestCallback(
    async (theme: ThemeDefinition): Promise<ThemeDefinition | null> => {
      let saved: ThemeDefinition | null = null
      await runResourceAction(async () => {
        const res = await cardApi.saveCustomTheme(theme)
        applyCustomThemes(res.themes)
        saved = res.theme
      }, true)
      return saved
    },
  )

  return {
    settingsVersion,
    settings,
    customThemes,
    customFonts,
    readOnly,
    setReadOnly,
    setSettingsError,
    hasInFlightWrite,
    captureWriteGuard,
    commitLoadedBundle,
    updateSettings,
    deleteCustomTheme,
    viewProps: {
      settings,
      customThemes,
      customFonts,
      fontTotalBytes,
      readOnly,
      actionError: settingsError,
      onDismissActionError: () => setSettingsError(false),
      onSaveTheme,
      onDeleteTheme: (id: string) => deleteCustomTheme(id),
      onRefreshFonts: async (): Promise<void> => {
        await runResourceAction(async () => {
          const res = await cardApi.listFonts()
          setCustomFonts(res.fonts)
          setFontTotalBytes(res.totalBytes)
          updateGlobalCache({ customFonts: res.fonts, fontTotalBytes: res.totalBytes })
        })
      },
    },
  }
}

export function StudioApp() {
  const msg = useCardMessages()
  const dark = useDarkTheme()
  const wsDir = useWorkspaceDir()
  const wsDirRef = useLatestRef(wsDir)
  const initialWsKey = workspaceCacheKey(wsDir)
  const initialWsSnap = workspaceCardsCache.get(initialWsKey)

  const [view, setView] = useState<StudioView>({ kind: 'home' })
  const viewRef = useLatestRef(view)
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>(
    initialWsSnap && globalResourcesCache ? 'ready' : 'loading',
  )
  const [cards, setCards] = useState<readonly CardDocument[]>(() => initialWsSnap?.cards ?? [])
  const cardsRef = useLatestRef(cards)
  const loadedStorageModeRef = useRef<UserSettings['storageMode'] | null>(
    globalResourcesCache?.settings.storageMode ?? null,
  )
  const loadedWsKeyRef = useRef<string>(initialWsKey)
  const [homeError, setHomeError] = useState(false)
  const refreshSeqRef = useRef(0)
  const refreshAbortRef = useRef<AbortController | null>(null)
  const editorThemeDeletedRef = useRef<((theme: ThemeDefinition) => void) | null>(null)

  const resetEditorViewIf = (shouldReset: (cardId: string) => boolean) =>
    setView((v) =>
      v.kind === 'editor' && shouldReset(v.card.id)
        ? { kind: 'home' }
        : v.kind === 'settings' && v.returnTo === 'editor' && shouldReset(v.card.id)
          ? { kind: 'settings', returnTo: 'home' }
          : v,
    )

  const {
    settingsVersion,
    settings,
    customThemes,
    customFonts,
    readOnly,
    setReadOnly,
    hasInFlightWrite,
    captureWriteGuard,
    commitLoadedBundle,
    updateSettings,
    deleteCustomTheme,
    viewProps,
  } = useStudioSettingsState('studio', initialWsSnap?.readOnly ?? false, (migrateCards) => {
    if (!migrateCards) resetEditorViewIf(() => true)
    void refreshAll()
  })
  const readOnlyRef = useLatestRef(readOnly)

  const commitCards = (
    ws: string | undefined,
    updater: (prev: readonly CardDocument[]) => readonly CardDocument[],
  ) => {
    if (workspaceCacheKey(ws) === workspaceCacheKey(wsDirRef.current)) {
      const next = updater(cardsRef.current)
      cardsRef.current = next
      setCards(next)
      updateWorkspaceCardsCache(ws, { cards: next })
    } else {
      updateWorkspaceCardsCache(ws, (cur) => ({ cards: updater(cur.cards) }))
    }
  }

  const refreshAll = async (signal?: AbortSignal) => {
    if (signal?.aborted) return
    refreshAbortRef.current?.abort()
    const { controller, cleanup } = linkAbortSignal(signal)
    refreshAbortRef.current = controller
    const seq = ++refreshSeqRef.current
    const writeGuard = captureWriteGuard()
    const ws = currentWs()
    const key = workspaceCacheKey(ws)
    try {
      const [cardsRes, [settingsRes, themesRes, fontsRes]] = await Promise.all([
        cardApi.listCards({ workspaceDir: ws, signal: controller.signal }),
        fetchSettingsBundle(ws, controller.signal),
      ])
      if (controller.signal.aborted || seq !== refreshSeqRef.current) return
      const prevMode = loadedStorageModeRef.current
      const prevWsKey = loadedWsKeyRef.current
      const effectiveSettings = commitLoadedBundle(
        writeGuard,
        settingsRes,
        themesRes,
        fontsRes,
        cardsRes.readOnly,
      )
      loadedStorageModeRef.current = effectiveSettings.storageMode
      loadedWsKeyRef.current = key
      workspaceCardsCache.set(key, { cards: cardsRes.cards, readOnly: cardsRes.readOnly })
      cardsRef.current = cardsRes.cards
      setCards(cardsRes.cards)
      setLoadState('ready')
      if (
        (prevMode !== null && prevMode !== effectiveSettings.storageMode) ||
        (prevWsKey !== key && effectiveSettings.storageMode === 'workspace')
      ) {
        resetEditorViewIf((id) => !cardsRes.cards.some((c) => c.id === id))
      }
    } catch (err) {
      if (seq !== refreshSeqRef.current || isAbortError(err, controller.signal)) {
        return
      }
      if (!workspaceCardsCache.has(key)) {
        cardsRef.current = []
        setCards([])
        setLoadState('error')
      }
    } finally {
      cleanup()
      if (refreshAbortRef.current === controller) {
        refreshAbortRef.current = null
      }
    }
  }

  useAbortableLoad(
    (signal) => {
      signal.addEventListener('abort', () => refreshAbortRef.current?.abort(), { once: true })
      return refreshAll(signal)
    },
    `studio-init:${wsDir ?? ''}:${settingsVersion}`,
  )

  const createBlankCard = (): CardDocument => {
    const brand = pickBrand(settings.brands, settings.activeBrandId)
    const template = settings.defaultTemplate ?? 'article'
    const preset = isBuiltinSizePreset(settings.defaultSize) ? settings.defaultSize : '3:4'
    return createDefaultCard({
      template,
      size: { preset },
      paginate: preset !== 'auto',
      theme: (brand.defaultTheme || settings.defaultTheme) ?? 'tianguang/chenwu',
      typography: {
        fontPair: brand.defaultFontPair || 'wenkai',
        align: template === 'quote' || template === 'cover' ? 'center' : 'left',
      },
      elements: {
        timestamp: normalizeTimestampFormat(settings.defaultTimestamp),
      },
      brand: brand.id ?? 'default',
    })
  }

  const saveCardToQueue = (card: CardDocument, ownerWs: string | undefined) => {
    const ownerKey = workspaceCacheKey(ownerWs)
    return enqueueCardSave(
      ownerWs,
      card,
      (ro) => {
        if (ownerKey === workspaceCacheKey(wsDirRef.current)) setReadOnly(ro)
      },
      () => ownerKey === workspaceCacheKey(wsDirRef.current) && readOnlyRef.current,
    )
  }

  const handlePersistCard = (card: CardDocument, ownerWs: string | undefined) => {
    commitCards(ownerWs, (prev) => [card, ...prev.filter((c) => c.id !== card.id)])
    return saveCardToQueue(card, ownerWs)
  }

  const handleDeleteTheme = useLatestCallback(
    (id: string): Promise<boolean> =>
      deleteCustomTheme(id, (doomed) => {
        const activeView = viewRef.current
        const activeEditorId = activeView.kind === 'editor' ? activeView.card.id : null
        const liveWs = wsDirRef.current
        if (cardsRef.current.some((c) => c.theme === doomed.id)) {
          const nextCards = cardsRef.current.map((c) => preserveDeletedThemeOnCard(c, doomed))
          const changedCards = nextCards.filter(
            (c, idx) => c !== cardsRef.current[idx] && c.id !== activeEditorId,
          )
          cardsRef.current = nextCards
          setCards(nextCards)
          updateWorkspaceCardsCache(liveWs, { cards: nextCards })
          if (!readOnlyRef.current) {
            for (const updatedCard of changedCards) {
              const cardWs =
                activeView.kind === 'settings' &&
                activeView.returnTo === 'editor' &&
                updatedCard.id === activeView.card.id
                  ? activeView.workspaceDir
                  : liveWs
              void saveCardToQueue(updatedCard, cardWs)
            }
          }
        }
        setView((v) =>
          v.kind === 'settings' && v.returnTo === 'editor' && v.card.theme === doomed.id
            ? { ...v, card: preserveDeletedThemeOnCard(v.card, doomed) }
            : v,
        )
        editorThemeDeletedRef.current?.(doomed)
      }),
  )

  const handleOpenCard = (card: CardDocument) => {
    setView({ kind: 'editor', card, workspaceDir: wsDir })
  }

  const editorView =
    view.kind === 'editor' || (view.kind === 'settings' && view.returnTo === 'editor') ? view : null

  return (
    <div className={css.root} data-fc-studio="" data-fc-dark={dark ? 'true' : 'false'}>
      {view.kind === 'home' ? (
        <HomeView
          cards={cards}
          loading={loadState === 'loading'}
          loadError={loadState === 'error'}
          actionError={homeError}
          readOnly={readOnly}
          customThemes={customThemes}
          workspaceDir={wsDir}
          onDismissActionError={() => setHomeError(false)}
          onRetryLoad={() => {
            setHomeError(false)
            setLoadState('loading')
            void refreshAll()
          }}
          onCreateCustom={() => handleOpenCard(createBlankCard())}
          onOpenCard={handleOpenCard}
          onDuplicateCard={async (id) => {
            const ws = wsDir
            setHomeError(false)
            try {
              const res = await cardApi.duplicateCard(id, ws)
              commitCards(ws, (prev) => [res.card, ...prev])
            } catch {
              setHomeError(true)
            }
          }}
          onDeleteCard={async (id) => {
            const ws = wsDir
            const deleted = cardsRef.current.find((c) => c.id === id)
            setHomeError(false)
            commitCards(ws, (prev) => prev.filter((c) => c.id !== id))
            try {
              const res = await cardApi.deleteCard(id, ws)
              if (!res.deleted) throw new Error('not deleted')
            } catch {
              if (deleted) {
                commitCards(ws, (prev) =>
                  prev.some((c) => c.id === id) ? prev : [deleted, ...prev],
                )
              }
              setHomeError(true)
            }
          }}
          onOpenSettings={() => setView({ kind: 'settings', returnTo: 'home' })}
        />
      ) : null}

      {editorView ? (
        <EditorView
          key={editorView.card.id}
          initialCard={editorView.card}
          hidden={view.kind === 'settings'}
          settings={settings}
          customThemes={customThemes}
          customFonts={customFonts}
          readOnly={readOnly}
          dark={dark}
          workspaceDir={editorView.workspaceDir}
          onBackHome={() => {
            const key = workspaceCacheKey(wsDir)
            if (
              loadedWsKeyRef.current !== key ||
              !workspaceCardsCache.has(key) ||
              globalResourcesCache === null ||
              loadState !== 'ready' ||
              homeError ||
              hasInFlightWrite()
            ) {
              void refreshAll()
            }
            setView({ kind: 'home' })
          }}
          onOpenFontSettings={(latestCard) =>
            setView({
              kind: 'settings',
              returnTo: 'editor',
              card: latestCard,
              workspaceDir: editorView.workspaceDir,
              focusSection: 'fonts',
            })
          }
          onPersistCard={(c) => handlePersistCard(c, editorView.workspaceDir)}
          onUpdateSettings={updateSettings}
          onSaveTheme={viewProps.onSaveTheme}
          onDeleteTheme={handleDeleteTheme}
          onThemeDeletedRef={editorThemeDeletedRef}
        />
      ) : null}

      {view.kind === 'settings' ? (
        <SettingsView
          {...viewProps}
          workspaceDir={view.returnTo === 'editor' ? view.workspaceDir : wsDir}
          onDeleteTheme={handleDeleteTheme}
          backLabel={view.returnTo === 'editor' ? msg.backEditor : msg.backHome}
          focusSection={view.returnTo === 'editor' ? view.focusSection : undefined}
          onBack={() =>
            setView(
              view.returnTo === 'editor'
                ? { kind: 'editor', card: view.card, workspaceDir: view.workspaceDir }
                : { kind: 'home' },
            )
          }
          onUpdateSettings={updateSettings}
        />
      ) : null}
    </div>
  )
}

export function EmbeddedSettingsSection() {
  const msg = useCardMessages()
  const dark = useDarkTheme()
  const wsDir = useWorkspaceDir()
  const [loaded, setLoaded] = useState(() => globalResourcesCache !== null)
  const {
    settingsVersion,
    setSettingsError,
    captureWriteGuard,
    commitLoadedBundle,
    updateSettings,
    viewProps,
  } = useStudioSettingsState('embedded')

  useAbortableLoad(
    async (signal) => {
      const ws = currentWs()
      const writeGuard = captureWriteGuard()
      try {
        const [s, t, f] = await fetchSettingsBundle(ws, signal)
        if (signal.aborted) return
        commitLoadedBundle(writeGuard, s, t, f, s.readOnly)
      } catch (err) {
        if (!isAbortError(err, signal)) {
          setSettingsError(true)
        }
      } finally {
        if (!signal.aborted) setLoaded(true)
      }
    },
    `embedded-settings-init:${wsDir ?? ''}:${settingsVersion}`,
  )

  return (
    <div className={css.root} data-fc-settings-section="" data-fc-dark={dark ? 'true' : 'false'}>
      {loaded ? (
        <SettingsView
          embedded={true}
          {...viewProps}
          workspaceDir={wsDir}
          onUpdateSettings={updateSettings}
        />
      ) : (
        <div role="status" aria-live="polite" className={css.iH}>
          {msg.loadingStudio}
        </div>
      )}
    </div>
  )
}
