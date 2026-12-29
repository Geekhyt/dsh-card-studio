import { SegmentedTabs, Tag } from '@deepseek-ai/dsh-client-ui-primitives'
import { useCallback, useDeferredValue, useMemo, useRef, useState } from 'react'
import {
  computeStageFitScale,
  localizeCanvasShortLabel,
  MAX_UNDO_STEPS,
  resolveCardCanvas,
  resolveExportDimensions,
} from '../../shared/constants.ts'
import { reorderItems } from '../../shared/image-layout.ts'
import { paginateCard } from '../../shared/paginator.ts'
import {
  type CardDocument,
  type CardElements,
  type CardImageItem,
  type CardPageContent,
  type CustomFontEntry,
  clampPageIdx,
  localizeBrandDefaults,
  MAX_CARD_PAGES,
  pickBrand,
  resolveCardFootnote,
  type ThemeDefinition,
  type UserSettings,
  updateCardPage,
} from '../../shared/schema.ts'
import { resolveCardPalette, resolveHighlightStyle, resolveThemeById } from '../../shared/themes.ts'
import {
  useDebouncedCallback,
  useDocumentSelectionChange,
  useElementLayoutHeight,
  useElementSize,
  useElementWidth,
  useFontPairLoader,
  useIsMountedRef,
  useLatestCallback,
  useSmoothFontPair,
  useSyncRef,
  useUnmountCleanup,
  useWindowKeydown,
  useWindowPaste,
} from '../dom-hooks.ts'
import { useCardLocale, useCardMessages } from '../i18n.ts'
import { getHostBridge } from '../studio-bus.ts'
import { CardRenderer } from './CardRenderer.tsx'
import { EditorExportModal } from './EditorExportModal.tsx'
import {
  type CommitCardFn,
  type CommitOptions,
  EditorInspector,
  type InspectorTab,
} from './EditorInspector.tsx'
import {
  applyHistoryTransition,
  commitUploadedImagesToCard,
  dispatchEditorKeydown,
  dispatchEditorWindowPaste,
  type EditorHistoryState,
  planHistoryStep,
  scrubHistoryForDeletedTheme,
  syncRichCaretAndFormat,
  uploadEditorImageFiles,
  useEditorPageActions,
  useInspectorLayout,
  useStageFileTransfer,
  useStageToast,
} from './editor/editor-helpers.ts'
import { useEditorExport } from './editor/export-runner.ts'
import {
  EditorTopBarTrailing,
  ExportActionButtons,
  StageCarouselArrows,
  StageDropOverlay,
  StageToast,
} from './editor/StageChrome.tsx'
import { StageFormatBar } from './editor/StageFormatBar.tsx'
import { computeGalleryLayout, StageGallery } from './editor/StageGallery.tsx'
import { StagePageDock } from './editor/StagePageDock.tsx'
import {
  applyRichFormatCommand,
  DEFAULT_RICH_FORMAT_STATE,
  isMacPlatform,
  queryRichFormatState,
  type RichFormatAction,
  type RichFormatState,
  serializeRichBodyToMarkdown,
} from './rich-editor.ts'
import css from './Studio.module.css'
import { brandDefaultLabels } from './studio-utils.ts'
import { ReadOnlyBanner, StudioTopBar } from './ui-kit.tsx'

const COALESCE_WINDOW_MS = 700

export interface EditorViewProps {
  readonly initialCard: CardDocument
  readonly hidden?: boolean
  readonly settings: UserSettings
  readonly customThemes: readonly ThemeDefinition[]
  readonly customFonts: readonly CustomFontEntry[]
  readonly readOnly: boolean
  readonly dark: boolean
  readonly workspaceDir?: string
  readonly onBackHome: () => void
  readonly onOpenFontSettings?: (latestCard: CardDocument) => void
  readonly onPersistCard: (
    card: CardDocument,
  ) => Promise<{ readonly ok: boolean; readonly readOnly: boolean }>
  readonly onUpdateSettings: (patch: Partial<UserSettings>) => Promise<void>
  readonly onSaveTheme?: (theme: ThemeDefinition) => Promise<ThemeDefinition | null>
  readonly onDeleteTheme?: ((id: string) => Promise<boolean>) | ((id: string) => Promise<void>)
  readonly onThemeDeletedRef?: { current: ((theme: ThemeDefinition) => void) | null }
}

export function EditorView({
  initialCard,
  hidden = false,
  settings,
  customThemes,
  customFonts,
  readOnly,
  dark,
  workspaceDir,
  onBackHome,
  onOpenFontSettings,
  onPersistCard,
  onUpdateSettings,
  onSaveTheme,
  onDeleteTheme,
  onThemeDeletedRef,
}: EditorViewProps) {
  const msg = useCardMessages()
  const locale = useCardLocale()
  const rootRef = useRef<HTMLDivElement | null>(null)
  const stageCanvasRef = useRef<HTMLDivElement | null>(null)
  const stageCardRef = useRef<HTMLDivElement | null>(null)
  const richBodyRef = useRef<HTMLDivElement | null>(null)
  const setRichBodyEl = useCallback((el: HTMLDivElement | null) => {
    richBodyRef.current = el
  }, [])
  const panelWidth = useElementWidth(rootRef, 1120)
  const stageSize = useElementSize(stageCanvasRef, 760, 620)
  const isNarrow = panelWidth < 720

  const [history, setHistory] = useState<EditorHistoryState>({
    past: [],
    present: initialCard,
    future: [],
    saveTick: 0,
  })
  const historyRef = useRef(history)
  const updateHistory = (fn: (h: EditorHistoryState) => EditorHistoryState) => {
    const next = fn(historyRef.current)
    if (next !== historyRef.current) {
      historyRef.current = next
      setHistory(next)
    }
    return next
  }

  const card = history.present
  const [tab, setTab] = useState<InspectorTab>('bg')
  const { inspLayout, toggleInspectorCollapsed, toggleInspectorSide } = useInspectorLayout()

  const [pageIdx, setPageIdx] = useState(0)
  const pageIdxRef = useRef(pageIdx)
  const lastCommitRef = useRef<{ readonly key: string; readonly at: number } | null>(null)
  const updatePageIdx = (nextOrFn: number | ((prev: number) => number)) => {
    const next = typeof nextOrFn === 'function' ? nextOrFn(pageIdxRef.current) : nextOrFn
    if (next !== pageIdxRef.current) lastCommitRef.current = null
    pageIdxRef.current = next
    setPageIdx(next)
    return next
  }

  const [zoomPct, setZoomPct] = useState(100)
  const [galleryMode, setGalleryMode] = useState(false)
  const [bodyEditing, setBodyEditingState] = useState(false)
  const bodyEditingRef = useRef(false)
  const setBodyEditing = (next: boolean) => {
    bodyEditingRef.current = next
    setBodyEditingState(next)
  }
  const ensureBodyEditing = useLatestCallback(() => {
    if (!bodyEditingRef.current) setBodyEditing(true)
  })
  const [richSyncVersion, setRichSyncVersion] = useState(0)
  const richSyncVersionRef = useRef(0)
  const bumpRichSyncVersion = () => {
    richSyncVersionRef.current += 1
    setRichSyncVersion(richSyncVersionRef.current)
    return richSyncVersionRef.current
  }
  const [richFormatState, setRichFormatState] = useState<RichFormatState>(DEFAULT_RICH_FORMAT_STATE)
  const updateRichFormatState = useCallback((next: RichFormatState) => {
    setRichFormatState((prev) =>
      prev.bold === next.bold &&
      prev.italic === next.italic &&
      prev.highlight === next.highlight &&
      prev.block === next.block
        ? prev
        : next,
    )
  }, [])
  useDocumentSelectionChange(bodyEditing, () => {
    const el = richBodyRef.current
    if (el) updateRichFormatState(queryRichFormatState(el))
  })

  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'error'>('saved')
  const {
    toast: copyFeedback,
    showToast: showStageToast,
    clearToast: clearUndoToast,
    clearTimer: clearCopyTimer,
  } = useStageToast()
  const restoreFocusRafRef = useRef<number | null>(null)
  const pendingBodyFocusRef = useRef(false)
  const lastSavedCardRef = useRef<CardDocument>(initialCard)
  const leavingRef = useRef(false)
  const mountedRef = useIsMountedRef()
  const autosaveSeqRef = useRef(0)
  const [backSaving, setBackSaving] = useState(false)
  const pageRefs = useRef<Map<number, HTMLDivElement>>(new Map())
  const saveTick = history.saveTick

  const cancelRestoreRaf = () => {
    if (restoreFocusRafRef.current !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(restoreFocusRafRef.current)
      restoreFocusRafRef.current = null
    }
  }
  const clearPendingBodyFocus = () => {
    pendingBodyFocusRef.current = false
    cancelRestoreRaf()
  }
  const activeStudioEl = (): HTMLElement | null => {
    const el = document.activeElement
    return el instanceof HTMLElement && rootRef.current?.contains(el) ? el : null
  }
  const readActiveTitleEl = (active = activeStudioEl()): HTMLElement | null =>
    active?.hasAttribute('data-fc-card-title') ? active : null

  const autosave = useDebouncedCallback(
    `${card.id}:${saveTick}`,
    500,
    () => {
      const savingCard = historyRef.current.present
      if (leavingRef.current || savingCard === lastSavedCardRef.current) return
      const seq = ++autosaveSeqRef.current
      if (mountedRef.current) setSaveState('saving')
      void onPersistCard(savingCard)
        .catch(() => ({ ok: false }))
        .then((res) => {
          if (!mountedRef.current || seq !== autosaveSeqRef.current) return
          if (res.ok) lastSavedCardRef.current = savingCard
          setSaveState(res.ok ? 'saved' : 'error')
        })
    },
    saveTick > 0 && !backSaving,
    true,
  )

  const commit: CommitCardFn = (updater, options) => {
    const now = Date.now()
    const key = options?.coalesceKey
    const canCoalesce =
      Boolean(key) &&
      lastCommitRef.current !== null &&
      lastCommitRef.current.key === key &&
      now - lastCommitRef.current.at < COALESCE_WINDOW_MS
    let changed = false
    updateHistory((h) => {
      const updated = updater(h.present)
      if (updated === h.present) return h
      changed = true
      const next = { ...updated, updatedAt: new Date().toISOString() }
      const replaceHead = canCoalesce && h.past.length > 0
      return {
        past: replaceHead ? h.past : [...h.past.slice(-(MAX_UNDO_STEPS - 1)), h.present],
        present: next,
        future: [],
        saveTick: h.saveTick + 1,
      }
    })
    if (!changed) return
    lastCommitRef.current = key ? { key, at: now } : null
    if (copyFeedback?.undo) clearUndoToast()
  }

  const flushActiveTitle = (blurAny = false): CardDocument => {
    const active = activeStudioEl()
    const titleEl = readActiveTitleEl(active)
    if (titleEl) {
      const pendingTitle = titleEl.textContent ?? ''
      const cur = historyRef.current.present
      const activeIdx = clampPageIdx(pageIdxRef.current, cur.content.pages.length)
      const curTitle = cur.content.pages[activeIdx]?.title ?? cur.title
      if (pendingTitle !== curTitle) {
        commit((prev) => updateCardPage(prev, activeIdx, (pg) => ({ ...pg, title: pendingTitle })))
      }
    }
    if (active && (blurAny || active.isContentEditable)) active.blur()
    return historyRef.current.present
  }

  const rawActiveBrand = pickBrand(settings.brands, card.brand, settings.activeBrandId)
  const activeBrand = useMemo(
    () => localizeBrandDefaults(rawActiveBrand, brandDefaultLabels(msg)),
    [rawActiveBrand, msg],
  )
  const resolvedFootnote = useMemo(
    () => resolveCardFootnote(card, activeBrand, msg.qrScanDefault, msg.defaultBrandAvatarText),
    [card, activeBrand, msg.qrScanDefault, msg.defaultBrandAvatarText],
  )
  const activeTheme = resolveThemeById(card.theme, customThemes)
  const activePalette = useMemo(
    () => resolveCardPalette(activeTheme, card.surface, card.overrides?.background),
    [activeTheme, card.surface, card.overrides?.background],
  )
  const pagination = useMemo(() => paginateCard(card), [card])
  const pageCount = pagination.pages.length
  const safePageIdx = clampPageIdx(pageIdx, pageCount)
  const activePage = pagination.pages[safePageIdx]
  const canvas = useMemo(() => resolveCardCanvas(card.size), [card.size])
  const activeWorkspaceDir = workspaceDir ?? getHostBridge().getWorkspaceDir()

  const exp = useEditorExport({
    readOnly,
    settings,
    customFonts,
    workspaceDir: activeWorkspaceDir,
    canvas,
    pageCount,
    safePageIdx,
    pageNodesRef: pageRefs,
    getLiveCard: () => historyRef.current.present,
    flushActiveTitle: () => flushActiveTitle(false),
    onUpdateSettings,
    onShowStageToast: showStageToast,
    locale,
    msg,
  })

  useUnmountCleanup(() => {
    exp.abortExport()
    cancelRestoreRaf()
    clearCopyTimer()
  })

  const flushAndLeave = async (onDone: (latestCard: CardDocument) => void) => {
    if (leavingRef.current) return
    leavingRef.current = true
    exp.abortExport()
    try {
      const latestCard = flushActiveTitle(true)
      autosave.cancel()
      if (latestCard !== lastSavedCardRef.current || saveState === 'error') {
        const seq = ++autosaveSeqRef.current
        setBackSaving(true)
        setSaveState('saving')
        const saveOk = await onPersistCard(latestCard).then(
          (r) => r.ok,
          () => false,
        )
        if (!mountedRef.current || seq !== autosaveSeqRef.current) return
        setBackSaving(false)
        if (!saveOk) {
          setSaveState('error')
          return
        }
        lastSavedCardRef.current = latestCard
        updateHistory((h) => (h.saveTick === 0 ? h : { ...h, saveTick: 0 }))
        setSaveState('saved')
      }
      onDone(latestCard)
    } finally {
      leavingRef.current = false
    }
  }

  const onThemeDeleted = useLatestCallback((deleted: ThemeDefinition) => {
    let presentChanged = false
    updateHistory((h) => {
      const res = scrubHistoryForDeletedTheme(h, deleted)
      presentChanged = res.presentChanged
      return res.next
    })
    if (presentChanged) lastCommitRef.current = null
  })
  useSyncRef(onThemeDeletedRef, onThemeDeleted)

  const clearRichEditState = (preservePendingFocus = false) => {
    if (!preservePendingFocus) clearPendingBodyFocus()
    setBodyEditing(false)
    setRichFormatState(DEFAULT_RICH_FORMAT_STATE)
  }
  const exitBodyEditing = (preservePendingFocus = false) => {
    if (!preservePendingFocus) pendingBodyFocusRef.current = false
    cancelRestoreRaf()
    if (document.activeElement === richBodyRef.current) richBodyRef.current?.blur()
    if (bodyEditingRef.current) clearRichEditState(preservePendingFocus)
  }
  const commitFromInspector: CommitCardFn = useLatestCallback((updater, options) => {
    if (!options?.keepEditing && bodyEditingRef.current) exitBodyEditing()
    commit(updater, options)
  })

  const addImageFiles = async (
    files: readonly File[],
    targetPosition?: 'top' | 'bottom',
  ): Promise<void> => {
    if (files.length === 0) return
    const liveCard = historyRef.current.present
    const targetPageIdx = clampPageIdx(pageIdxRef.current, liveCard.content.pages.length)
    const targetPage = liveCard.content.pages[targetPageIdx]
    const currentImages = targetPage?.images ?? liveCard.content.images
    const { added, skipped } = await uploadEditorImageFiles(
      files,
      currentImages.length,
      readOnly,
      activeWorkspaceDir,
    )
    if (!mountedRef.current) return
    let droppedOnCommit = false
    if (added.length > 0) {
      commit((prev) => {
        const res = commitUploadedImagesToCard(
          prev,
          targetPage?.id,
          targetPageIdx,
          added,
          targetPosition,
        )
        if (res.dropped) droppedOnCommit = true
        return res.card
      })
    }
    if (skipped || droppedOnCommit) showStageToast({ ok: false, text: msg.imgSkippedToast })
  }

  const applyHistoryStep = (direction: 'undo' | 'redo') => {
    const activeTitleEl = readActiveTitleEl()
    if (activeTitleEl) flushActiveTitle(true)
    const cur = historyRef.current
    const target = direction === 'undo' ? cur.past[cur.past.length - 1] : cur.future[0]
    if (!target) return
    lastCommitRef.current = null
    if (copyFeedback?.undo) clearUndoToast()
    const { clampedIdx, targetPageIdx, shouldRestoreBodyFocus } = planHistoryStep(
      cur.present,
      target,
      pageIdxRef.current,
      bodyEditingRef.current || pendingBodyFocusRef.current,
    )
    if (activeTitleEl) {
      const restoredTitle = target.content.pages[targetPageIdx]?.title ?? target.title
      if (activeTitleEl.textContent !== restoredTitle) activeTitleEl.textContent = restoredTitle
    }
    pendingBodyFocusRef.current = shouldRestoreBodyFocus
    if (shouldRestoreBodyFocus && typeof requestAnimationFrame === 'function') {
      cancelRestoreRaf()
      ensureBodyEditing()
    } else {
      exitBodyEditing(true)
    }
    if (target.content.pages.length <= 1) setGalleryMode(false)
    if (targetPageIdx !== clampedIdx) updatePageIdx(targetPageIdx)
    updateHistory((h) => applyHistoryTransition(h, direction))
    const nextSyncVersion = bumpRichSyncVersion()
    if (shouldRestoreBodyFocus && typeof requestAnimationFrame === 'function') {
      syncRichCaretAndFormat(
        richBodyRef.current,
        target,
        targetPageIdx,
        nextSyncVersion,
        msg.fmtPageBreakMarker,
        updateRichFormatState,
      )
      restoreFocusRafRef.current = requestAnimationFrame(() => {
        restoreFocusRafRef.current = null
        if (!pendingBodyFocusRef.current || nextSyncVersion !== richSyncVersionRef.current) return
        pendingBodyFocusRef.current = false
        const latestCard = historyRef.current.present
        const latestIdx = clampPageIdx(pageIdxRef.current, latestCard.content.pages.length)
        syncRichCaretAndFormat(
          richBodyRef.current,
          latestCard,
          latestIdx,
          richSyncVersionRef.current,
          msg.fmtPageBreakMarker,
          updateRichFormatState,
          () => setBodyEditing(true),
        )
      })
    }
  }
  const undo = () => applyHistoryStep('undo')
  const redo = () => applyHistoryStep('redo')

  const deferredCard = useDeferredValue(card)
  const deferredPagination = useDeferredValue(pagination)
  const offscreenCard = exp.exporting || exp.exportOpen ? card : deferredCard
  const offscreenPages =
    exp.exporting || exp.exportOpen ? pagination.pages : deferredPagination.pages
  const offscreenActiveIdx = clampPageIdx(pageIdx, offscreenPages.length)
  const offscreenRefCbs = useMemo(
    () =>
      Array.from({ length: MAX_CARD_PAGES }, (_, idx) => (el: HTMLDivElement | null) => {
        if (el) pageRefs.current.set(idx, el)
        else pageRefs.current.delete(idx)
      }),
    [],
  )
  const fontPairId = card.typography.fontPair
  useFontPairLoader(
    fontPairId,
    [
      card.typography.titleFontOverride,
      card.typography.bodyFontOverride,
      card.elements.showFooter || card.template === 'post' || card.template === 'note'
        ? 'noto-sans'
        : null,
      card.elements.showFooter && card.elements.signature && resolvedFootnote.avatarMode === 'text'
        ? 'noto-serif'
        : null,
    ],
    customFonts,
  )
  const fontSample = `${activePage?.title ?? ''}${activePage?.markdown.slice(0, 180) ?? ''}`
  const [displayFontPair, loadingFontPair] = useSmoothFontPair(fontPairId, fontSample)
  const stageCard =
    displayFontPair === fontPairId
      ? card
      : { ...card, typography: { ...card.typography, fontPair: displayFontPair } }
  const activeOverflow = activePage?.overflowDetected ?? false
  const isGalleryOpen = galleryMode && pageCount > 1
  const exportDims = useMemo(
    () => resolveExportDimensions(canvas, exp.exportScale),
    [canvas, exp.exportScale],
  )
  const autoMeasureKey =
    canvas.logicalHeight === null
      ? `${isGalleryOpen ? 'g' : 's'}:${safePageIdx}:${card.id}:${saveTick}`
      : ''
  const stageCardLogicalHeight = useElementLayoutHeight(
    stageCardRef,
    isGalleryOpen ? '' : autoMeasureKey,
  )
  const exportCardLogicalHeight = useElementLayoutHeight(
    () => pageRefs.current.get(safePageIdx) ?? stageCardRef.current,
    exp.exportOpen ? autoMeasureKey : '',
  )
  const effectiveExportLogicalHeight = exportCardLogicalHeight || stageCardLogicalHeight
  const measuredExportHeightPx =
    canvas.logicalHeight === null && effectiveExportLogicalHeight > 0
      ? Math.round(effectiveExportLogicalHeight * (exportDims.width / canvas.logicalWidth))
      : null

  const autoFitScale = computeStageFitScale(
    canvas,
    stageSize.width,
    stageSize.height,
    isNarrow,
    pageCount > 1,
  )
  const galleryLayout = computeGalleryLayout(
    canvas,
    stageSize.width,
    stageSize.height,
    pageCount,
    zoomPct,
  )
  const effectiveScale = Number(((autoFitScale * zoomPct) / 100).toFixed(3))

  const {
    handleAddPage,
    handleDuplicatePage,
    handleDeletePage,
    handleReorderPages,
    handleSplitOverflowPage,
    handleSplitPageAtCaret,
    handleAppendPastedPages,
  } = useEditorPageActions({
    historyRef,
    pageIdxRef,
    richBodyRef,
    bodyEditingRef,
    readActiveTitleEl,
    exitBodyEditing: () => exitBodyEditing(),
    commit,
    setGalleryMode,
    updatePageIdx,
    bumpRichSyncVersion,
    showStageToast,
    msg,
  })
  const { stageDropZone, stageTransferProps } = useStageFileTransfer(addImageFiles)

  const goToPage = (nextIdx: number) => {
    exitBodyEditing()
    setGalleryMode(false)
    updatePageIdx(clampPageIdx(nextIdx, pageCount))
  }
  const updateActivePage = (fn: (pg: CardPageContent) => CardPageContent, coalesceKey?: string) =>
    commit(
      (prev) =>
        updateCardPage(prev, clampPageIdx(pageIdxRef.current, prev.content.pages.length), fn),
      coalesceKey ? { coalesceKey } : undefined,
    )
  const updateActiveImages = (
    fn: (imgs: readonly CardImageItem[]) => readonly CardImageItem[],
    coalesceKey?: string,
  ) => updateActivePage((pg) => ({ ...pg, images: fn(pg.images) }), coalesceKey)

  const handleRichBodyEdit = (nextValue: string, options?: CommitOptions) => {
    clearPendingBodyFocus()
    ensureBodyEditing()
    updateActivePage(
      (pg) => (pg.markdown === nextValue ? pg : { ...pg, markdown: nextValue }),
      options?.coalesceKey,
    )
  }

  const onEndEdit = useLatestCallback(() => clearRichEditState())
  const onTitleEdit = useLatestCallback((nextTitle: string) =>
    updateActivePage((pg) => ((pg.title ?? '') === nextTitle ? pg : { ...pg, title: nextTitle })),
  )
  const onBodyEdit = useLatestCallback((nextMd: string, coalesce: boolean = true) =>
    handleRichBodyEdit(nextMd, coalesce ? { coalesceKey: 'body-type' } : undefined),
  )
  const onAddImages = useLatestCallback((files: readonly File[]) => {
    void addImageFiles(files)
  })
  const onUpdateImgEl = useLatestCallback((patch: Partial<CardElements>, coalesceKey?: string) =>
    commit(
      (prev) => ({ ...prev, elements: { ...prev.elements, ...patch } }),
      coalesceKey ? { coalesceKey } : undefined,
    ),
  )
  const onUpdateImgItem = useLatestCallback(
    (id: string, patch: Partial<CardImageItem>, coalesceKey?: string) =>
      updateActiveImages(
        (imgs) => imgs.map((it) => (it.id === id ? { ...it, ...patch } : it)),
        coalesceKey,
      ),
  )
  const onReorderImgs = useLatestCallback((fromIdx: number, toIdx: number) =>
    updateActiveImages((imgs) => reorderItems(imgs, fromIdx, toIdx)),
  )
  const onRemoveImg = useLatestCallback((id: string) =>
    updateActiveImages((imgs) => imgs.filter((it) => it.id !== id)),
  )
  const onOpenFonts = useLatestCallback(() => {
    if (onOpenFontSettings) void flushAndLeave(onOpenFontSettings)
  })
  const onToast = useLatestCallback((text: string, ok: boolean = true) =>
    showStageToast({ ok, text }),
  )

  const applyRichFormat = (action: RichFormatAction) => {
    clearPendingBodyFocus()
    if (action === 'pageBreak') {
      handleSplitPageAtCaret()
      return
    }
    const el = richBodyRef.current
    if (!el) return
    ensureBodyEditing()
    if (document.activeElement !== el) el.focus()
    if (applyRichFormatCommand(el, action, { pageBreakLabel: msg.fmtPageBreakMarker })) {
      const nextMd = serializeRichBodyToMarkdown(el)
      el.dataset.fcEmpty = nextMd.trim().length === 0 ? 'true' : 'false'
      el.dataset.fcSyncedMd = nextMd
      handleRichBodyEdit(nextMd)
      updateRichFormatState(queryRichFormatState(el))
    }
  }

  const isMac = isMacPlatform()
  const modKey = isMac ? '⌘' : 'Ctrl+'

  useWindowKeydown(
    (ev) =>
      dispatchEditorKeydown(ev, {
        root: rootRef.current,
        exportOpen: exp.exportOpen,
        bodyEditing,
        bodyEditingLive: bodyEditingRef.current,
        isGalleryOpen,
        pageCount,
        isMac,
        onCloseExport: exp.closeExportModal,
        onExitBodyEditing: () => exitBodyEditing(),
        onToggleInspector: toggleInspectorCollapsed,
        onOpenExport: exp.openExportModal,
        onCopyExport: () => {
          if (!exp.exportingRef.current) void exp.runExport('copy')
        },
        onUndo: undo,
        onRedo: redo,
        onApplyFormat: applyRichFormat,
        onStepPage: (delta) => {
          exitBodyEditing()
          updatePageIdx((p) => clampPageIdx(p + delta, pageCount))
        },
        onSelectTab: setTab,
      }),
    !hidden,
  )

  useWindowPaste(
    (ev) =>
      dispatchEditorWindowPaste(
        ev,
        rootRef.current,
        exp.exportOpen,
        (files) => void addImageFiles(files),
      ),
    !hidden,
  )

  const stageSizeTagLabel = `${
    canvas.preset === 'custom' ? msg.sizeCustomLabel : localizeCanvasShortLabel(canvas, locale)
  } · ${exportDims.width}×${exportDims.height ?? msg.autoHeight}`
  const highlightBarColor = resolveHighlightStyle(
    card.overrides?.highlightColor,
    activePalette.accent,
    dark,
  ).resolvedHex
  const isCopied = copyFeedback?.kind === 'copy' && copyFeedback.ok
  const dockLeft = !isNarrow && inspLayout.side === 'left'
  const sharedCardProps = {
    brand: activeBrand,
    customThemes,
    customFonts,
    workspaceDir: activeWorkspaceDir,
  }
  const exportActions = {
    isCopied,
    exporting: exp.exporting,
    pageCount,
    safePageIdx,
    isMac,
    modKey,
    onCopy: () => void exp.runExport('copy'),
    onOpenExport: exp.openExportModal,
  }

  return (
    <div
      ref={rootRef}
      hidden={hidden || undefined}
      aria-hidden={hidden || undefined}
      style={hidden ? { display: 'none' } : undefined}
    >
      <StudioTopBar
        onBack={() => void flushAndLeave(onBackHome)}
        backLabel={msg.backHome}
        title={card.title || msg.appName}
        status={
          <span className={css.topBarStatus}>
            {saveState === 'saving' ? msg.saving : saveState === 'saved' ? msg.autoSaved : null}
          </span>
        }
        badge={pageCount > 1 ? <Tag tone="neutral">{msg.totalPagesBadge(pageCount)}</Tag> : null}
        trailing={
          <EditorTopBarTrailing
            isNarrow={isNarrow}
            inspLayout={inspLayout}
            exportActions={exportActions}
            onToggleSide={toggleInspectorSide}
            onToggleCollapsed={toggleInspectorCollapsed}
          />
        }
      />

      <ReadOnlyBanner visible={readOnly} />
      {saveState === 'error' ? (
        <div role="alert" className={css.bW}>
          {msg.saveErrorBanner}
        </div>
      ) : null}

      <div
        className={dockLeft ? `${css.sp} ${css.editorSplitLeft}` : css.sp}
        data-layout={isNarrow ? 'narrow' : undefined}
      >
        <div className={css.stagePane} {...stageTransferProps}>
          <StageDropOverlay zone={stageDropZone} />

          {!isGalleryOpen ? (
            <StageFormatBar
              bodyEditing={bodyEditing}
              pageCount={pageCount}
              safePageIdx={safePageIdx}
              isMac={isMac}
              richFormatState={richFormatState}
              highlightBarColor={highlightBarColor}
              onApplyFormat={applyRichFormat}
            />
          ) : null}

          {pageCount > 1 && !isGalleryOpen ? (
            <StageCarouselArrows
              pageCount={pageCount}
              safePageIdx={safePageIdx}
              bodyEditing={bodyEditing}
              onGoToPage={goToPage}
            />
          ) : null}

          <div ref={stageCanvasRef} data-fc-stage-canvas="">
            <div data-gallery={isGalleryOpen ? '' : undefined}>
              {isGalleryOpen ? (
                <StageGallery
                  card={card}
                  pages={pagination.pages}
                  safePageIdx={safePageIdx}
                  layout={galleryLayout}
                  cardEnv={sharedCardProps}
                  onGoToPage={goToPage}
                  onAddPage={handleAddPage}
                  onDuplicatePage={(idx) => handleDuplicatePage(idx, true)}
                  onDeletePage={handleDeletePage}
                  onReorderPages={handleReorderPages}
                />
              ) : (
                <div
                  className={css.cSw}
                  style={{
                    width: `${Math.round(canvas.logicalWidth * effectiveScale)}px`,
                    height:
                      canvas.logicalHeight !== null
                        ? `${Math.round(canvas.logicalHeight * effectiveScale)}px`
                        : stageCardLogicalHeight > 0
                          ? `${Math.ceil(stageCardLogicalHeight * effectiveScale)}px`
                          : 'auto',
                  }}
                >
                  <CardRenderer
                    {...sharedCardProps}
                    card={stageCard}
                    page={activePage}
                    scale={effectiveScale}
                    editable={true}
                    bodyEditing={bodyEditing}
                    richSyncVersion={richSyncVersion}
                    richBodyRef={setRichBodyEl}
                    onFormatStateChange={updateRichFormatState}
                    onStartBodyEdit={ensureBodyEditing}
                    onEndBodyEdit={onEndEdit}
                    overflowDetected={activeOverflow}
                    cardRef={stageCardRef}
                    onTitleEdit={onTitleEdit}
                    onBodyEdit={onBodyEdit}
                    onSplitPageAtCaret={handleSplitPageAtCaret}
                    onAppendPastedPages={handleAppendPastedPages}
                    onPasteImageFiles={onAddImages}
                    onUpdateImageElements={onUpdateImgEl}
                    onUpdateImageItem={onUpdateImgItem}
                    onReorderImages={onReorderImgs}
                    onRemoveImage={onRemoveImg}
                    onEnablePaginate={handleSplitOverflowPage}
                  />
                </div>
              )}
            </div>
          </div>

          <StageToast
            toast={!exp.exportOpen ? copyFeedback : null}
            onUndo={() => {
              clearUndoToast()
              undo()
            }}
          />

          <StagePageDock
            pages={pagination.pages}
            safePageIdx={safePageIdx}
            isGalleryOpen={isGalleryOpen}
            canUndo={history.past.length > 0}
            canRedo={history.future.length > 0}
            isMac={isMac}
            stageSizeTagLabel={stageSizeTagLabel}
            zoomPct={zoomPct}
            galleryLayout={galleryLayout}
            onUndo={undo}
            onRedo={redo}
            onGoToPage={goToPage}
            onAddPage={handleAddPage}
            onDuplicatePage={() => handleDuplicatePage(safePageIdx, false)}
            onDeletePage={() => handleDeletePage(safePageIdx)}
            onToggleGallery={() => {
              exitBodyEditing()
              setGalleryMode((v) => !v)
            }}
            onClickSizeChip={() => {
              setTab('layout')
              if (inspLayout.collapsed) toggleInspectorCollapsed()
            }}
            onChangeZoomPct={setZoomPct}
          />
        </div>

        {!inspLayout.collapsed ? (
          <aside
            className={css.inspectorPane}
            data-layout={isNarrow ? 'narrow' : dockLeft ? 'left' : undefined}
          >
            <div>
              <SegmentedTabs
                size="sm"
                label={msg.inspectorTabsLabel}
                value={tab}
                onChange={(next) => setTab(next as InspectorTab)}
                items={(
                  [
                    ['el', msg.tabElements],
                    ['bg', msg.tabBg],
                    ['layout', msg.tabLayout],
                    ['text', msg.tabText],
                  ] as const
                ).map(([v, label]) => ({
                  id: `fc-insp-tab-${v}`,
                  panelId: `fc-insp-panel-${v}`,
                  value: v,
                  label: <span data-fc-tab={v}>{label}</span>,
                }))}
              />
            </div>

            <EditorInspector
              id={`fc-insp-panel-${tab}`}
              labelledBy={`fc-insp-tab-${tab}`}
              tab={tab}
              card={card}
              settings={settings}
              activeBrand={activeBrand}
              activeTheme={activeTheme}
              activePalette={activePalette}
              resolvedFootnote={resolvedFootnote}
              customThemes={customThemes}
              customFonts={customFonts}
              canvas={canvas}
              exportDims={exportDims}
              pageCount={pageCount}
              activePageIndex={safePageIdx}
              activePageOverflow={activeOverflow}
              loadingFontPair={loadingFontPair}
              readOnly={readOnly}
              workspaceDir={activeWorkspaceDir}
              commit={commitFromInspector}
              onAddImages={onAddImages}
              onSplitOverflowPage={handleSplitOverflowPage}
              onUpdateSettings={onUpdateSettings}
              onSaveTheme={onSaveTheme}
              onDeleteTheme={onDeleteTheme}
              onOpenFontSettings={onOpenFontSettings ? onOpenFonts : undefined}
              onShowToast={onToast}
            />

            <div className={css.inspectorFoot}>
              <ExportActionButtons compact={false} {...exportActions} />
            </div>
          </aside>
        ) : null}
      </div>

      <EditorExportModal
        open={exp.exportOpen}
        dark={dark}
        readOnly={readOnly}
        pageCount={pageCount}
        currentPageNum={safePageIdx + 1}
        isCustomSize={card.size.preset === 'custom'}
        exportDims={exportDims}
        measuredHeightPx={
          isGalleryOpen || (pageCount > 1 && exp.exportScope === 'all')
            ? undefined
            : measuredExportHeightPx
        }
        exportScope={exp.exportScope}
        lastExportMode={exp.lastExportMode}
        exportFmt={exp.exportFmt}
        exportScale={exp.exportScale}
        exporting={exp.exporting}
        exportToast={exp.exportToast}
        exportError={exp.exportError}
        lastExportPath={exp.lastExportPath}
        onClose={exp.closeExportModal}
        onChangeScope={exp.setExportScope}
        onChangeFmt={exp.setExportFmt}
        onChangeScale={exp.setExportScale}
        onRunExport={(mode, scaleOverride) => void exp.runExport(mode, scaleOverride)}
      />

      <div data-fc-offscreen-stage="" aria-hidden="true">
        {offscreenPages.map((pg, idx) =>
          exp.exportOpen || exp.exporting || idx === offscreenActiveIdx ? (
            <CardRenderer
              key={pg.id}
              {...sharedCardProps}
              card={offscreenCard}
              page={pg}
              scale={1}
              cardRef={offscreenRefCbs[idx]}
            />
          ) : null,
        )}
      </div>
    </div>
  )
}
