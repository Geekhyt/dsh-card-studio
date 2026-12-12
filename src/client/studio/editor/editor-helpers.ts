import { type DragEvent, type ClipboardEvent as ReactClipboardEvent, useRef, useState } from 'react'
import { MAX_UNDO_STEPS } from '../../../shared/constants.ts'
import type { CardStudioMessages } from '../../../shared/i18n.ts'
import { parseVisibleBlocks } from '../../../shared/markdown.ts'
import {
  type CardDocument,
  type CardImageItem,
  type CardPageContent,
  clampPageIdx,
  deleteCardPage,
  duplicateCardPage,
  insertCardPage,
  MAX_CARD_PAGES,
  reorderCardPages,
  splitCardPageOnOverflow,
  type ThemeDefinition,
  updateCardPage,
} from '../../../shared/schema.ts'
import { preserveDeletedThemeOnCard } from '../../../shared/themes.ts'
import { useLatestCallback, useLatestRef } from '../../dom-hooks.ts'
import type { CommitCardFn, InspectorTab } from '../EditorInspector.tsx'
import { mapPool } from '../exporter.ts'
import {
  extractClipboardImageFiles,
  filterImageFiles,
  isRasterImageFile,
  processAndUploadImage,
} from '../image-upload.ts'
import {
  buildRichSyncKey,
  isImeEvent,
  matchRichFormatShortcut,
  queryRichFormatState,
  type RichFormatAction,
  type RichFormatState,
  setCaretAtRichEdge,
  splitRichBodyAtCaret,
  syncRichBodyBlocks,
} from '../rich-editor.ts'

type InspectorSide = 'right' | 'left'

export interface InspectorLayout {
  readonly side: InspectorSide
  readonly collapsed: boolean
}

export interface EditorHistoryState {
  readonly past: readonly CardDocument[]
  readonly present: CardDocument
  readonly future: readonly CardDocument[]
  readonly saveTick: number
}

export interface StageToastState {
  readonly ok: boolean
  readonly text: string
  readonly kind?: 'copy' | 'page'
  readonly undo?: boolean
}

const INSP_STORAGE_KEY = 'dsh-card:insp'
const NON_TEXT_INPUT_RE = /^(?:range|color|checkbox|radio|file|button|submit)$/

function readInspectorLayout(): InspectorLayout {
  try {
    const p = JSON.parse(localStorage.getItem(INSP_STORAGE_KEY) ?? '') as Partial<InspectorLayout>
    return { side: p?.side === 'left' ? 'left' : 'right', collapsed: p?.collapsed === true }
  } catch {
    return { side: 'right', collapsed: false }
  }
}

function writeInspectorLayout(next: InspectorLayout): void {
  try {
    localStorage.setItem(INSP_STORAGE_KEY, JSON.stringify(next))
  } catch {}
}

export function useInspectorLayout() {
  const [inspLayout, setInspLayout] = useState<InspectorLayout>(readInspectorLayout)
  const ref = useLatestRef(inspLayout)
  const update = (patch: Partial<InspectorLayout>) => {
    const next = { ...ref.current, ...patch }
    ref.current = next
    setInspLayout(next)
    writeInspectorLayout(next)
  }
  return {
    inspLayout,
    toggleInspectorCollapsed: () => update({ collapsed: !ref.current.collapsed }),
    toggleInspectorSide: () => update({ side: ref.current.side === 'left' ? 'right' : 'left' }),
  }
}

function isExternalFileDrag(dt: DataTransfer | null): boolean {
  if (!dt) return false
  const types = Array.from(dt.types)
  return (
    types.includes('Files') &&
    !types.includes('application/x-fc-img-idx') &&
    !types.includes('application/x-fc-page-idx')
  )
}

function dropZoneForEvent(e: DragEvent<HTMLDivElement>): 'top' | 'bottom' {
  const rect = e.currentTarget.getBoundingClientRect()
  return e.clientY - rect.top < rect.height / 2 ? 'top' : 'bottom'
}

function isOutsideRoot(target: EventTarget | null, root: HTMLElement | null): boolean {
  return (
    target instanceof Element &&
    target !== document.body &&
    target !== document.documentElement &&
    !root?.contains(target)
  )
}

function classifyFormTarget(target: HTMLElement | null) {
  const tagName = target?.tagName
  const inputType = tagName === 'INPUT' ? (target as HTMLInputElement).type.toLowerCase() : ''
  const inFormControl = tagName === 'INPUT' || tagName === 'TEXTAREA' || tagName === 'SELECT'
  const inPlainInput = inFormControl && !(tagName === 'INPUT' && NON_TEXT_INPUT_RE.test(inputType))
  return { tagName, inputType, inFormControl, inPlainInput }
}

function isPageContentEqual(
  a: CardPageContent | undefined,
  b: CardPageContent | undefined,
): boolean {
  if (!a || !b) return a === b
  if (a.title !== b.title || a.markdown !== b.markdown || a.images.length !== b.images.length) {
    return false
  }
  return a.images.every(
    (img, idx) =>
      img.id === b.images[idx]?.id &&
      (img.posX ?? 50) === (b.images[idx]?.posX ?? 50) &&
      (img.posY ?? 50) === (b.images[idx]?.posY ?? 50),
  )
}

function syncRichElementToCard(
  rich: HTMLDivElement | null,
  targetCard: CardDocument,
  targetIdx: number,
  syncVersion: number,
  pageBreakLabel: string,
): HTMLElement | null {
  if (!rich) return null
  const restoredPage = targetCard.content.pages[targetIdx]
  const expectedKey = restoredPage
    ? buildRichSyncKey(
        targetCard.id,
        restoredPage.id,
        targetIdx + 1,
        targetCard.content.pages.length,
        targetCard.template,
        pageBreakLabel,
        syncVersion,
        restoredPage.markdown,
      )
    : ''
  if (restoredPage && rich.dataset.fcRichKey !== expectedKey) {
    syncRichBodyBlocks(
      rich,
      parseVisibleBlocks(restoredPage.markdown),
      { pageBreakLabel, template: targetCard.template },
      expectedKey,
    )
  }
  return rich
}

export function syncRichCaretAndFormat(
  rich: HTMLDivElement | null,
  targetCard: CardDocument,
  targetIdx: number,
  syncVersion: number,
  pageBreakLabel: string,
  onFormatState: (next: RichFormatState) => void,
  focus?: () => void,
): void {
  const synced = syncRichElementToCard(rich, targetCard, targetIdx, syncVersion, pageBreakLabel)
  if (!synced) return
  if (focus) {
    synced.focus()
    focus()
  }
  setCaretAtRichEdge(synced, false)
  onFormatState(queryRichFormatState(synced))
}

export function applyHistoryTransition(
  h: EditorHistoryState,
  direction: 'undo' | 'redo',
): EditorHistoryState {
  const isUndo = direction === 'undo'
  if ((isUndo ? h.past : h.future).length === 0) return h
  const lim = MAX_UNDO_STEPS - 1
  return {
    past: isUndo ? h.past.slice(0, -1) : [...h.past.slice(-lim), h.present],
    present: isUndo ? h.past[h.past.length - 1]! : h.future[0]!,
    future: isUndo ? [h.present, ...h.future.slice(0, lim)] : h.future.slice(1),
    saveTick: h.saveTick + 1,
  }
}

export function planHistoryStep(
  curCard: CardDocument,
  target: CardDocument,
  currentPageIdx: number,
  hasBodyEditIntent: boolean,
): {
  readonly clampedIdx: number
  readonly targetPageIdx: number
  readonly shouldRestoreBodyFocus: boolean
} {
  const curPages = curCard.content.pages
  const nextPages = target.content.pages
  const clampedIdx = clampPageIdx(currentPageIdx, curPages.length)
  const sameAtActive = isPageContentEqual(curPages[clampedIdx], nextPages[clampedIdx])
  const diffIdx = nextPages.findIndex((pg, i) => !isPageContentEqual(pg, curPages[i]))
  const targetPageIdx =
    sameAtActive && diffIdx >= 0 ? diffIdx : clampPageIdx(clampedIdx, nextPages.length)
  const otherPagesSame =
    curPages.length === nextPages.length &&
    curPages.every((pg, i) => i === clampedIdx || isPageContentEqual(pg, nextPages[i]))
  const shouldRestoreBodyFocus =
    hasBodyEditIntent &&
    curPages.length === nextPages.length &&
    targetPageIdx === clampedIdx &&
    !sameAtActive &&
    otherPagesSame
  return { clampedIdx, targetPageIdx, shouldRestoreBodyFocus }
}

function appendPastedPagesToCard(
  prev: CardDocument,
  liveIdx: number,
  currentPageMarkdown: string,
  extraMarkdowns: readonly string[],
): { readonly card: CardDocument; readonly insertedCount: number } {
  const remaining = Math.max(0, MAX_CARD_PAGES - prev.content.pages.length)
  if (remaining === 0) {
    const extra = extraMarkdowns.filter((s) => s.trim().length > 0).join('\n\n')
    const nextMd = [currentPageMarkdown, extra].filter((s) => s.trim().length > 0).join('\n\n')
    return {
      card: updateCardPage(prev, liveIdx, (pg) =>
        pg.markdown === nextMd ? pg : { ...pg, markdown: nextMd },
      ),
      insertedCount: 0,
    }
  }
  const capped =
    extraMarkdowns.length <= remaining
      ? extraMarkdowns
      : [
          ...extraMarkdowns.slice(0, remaining - 1),
          extraMarkdowns
            .slice(remaining - 1)
            .filter((s) => s.trim().length > 0)
            .join('\n\n'),
        ]
  let nextCard = updateCardPage(prev, liveIdx, (pg) =>
    pg.markdown === currentPageMarkdown ? pg : { ...pg, markdown: currentPageMarkdown },
  )
  for (let i = 0; i < capped.length; i += 1) {
    nextCard = insertCardPage(nextCard, liveIdx + 1 + i, {
      title: '',
      markdown: capped[i] ?? '',
      images: [],
    }).card
  }
  return { card: nextCard, insertedCount: capped.length }
}

export async function uploadEditorImageFiles(
  files: readonly File[],
  currentImageCount: number,
  readOnly: boolean,
  workspaceDir?: string,
): Promise<{ readonly added: readonly CardImageItem[]; readonly skipped: boolean }> {
  const remaining = Math.max(0, 9 - currentImageCount)
  const imageFiles = files.filter(isRasterImageFile)
  let skipped = imageFiles.length < files.length || imageFiles.length > remaining
  if (remaining === 0 || imageFiles.length === 0) {
    return { added: [], skipped }
  }
  const slice = imageFiles.slice(0, remaining)
  const uploadedUrls = await mapPool(slice, 4, (file) =>
    processAndUploadImage(file, { maxEdge: 1800, readOnly, workspaceDir }),
  )
  const added: CardImageItem[] = []
  const stamp = Date.now().toString(36)
  for (let i = 0; i < slice.length; i += 1) {
    const src = uploadedUrls[i]
    if (!src) {
      skipped = true
      continue
    }
    added.push({
      id: `img_${stamp}_${added.length}`,
      src,
      alt: slice[i]!.name,
    })
  }
  return { added, skipped }
}

interface EditorKeydownContext {
  readonly root: HTMLElement | null
  readonly exportOpen: boolean
  readonly bodyEditing: boolean
  readonly bodyEditingLive: boolean
  readonly isGalleryOpen: boolean
  readonly pageCount: number
  readonly isMac: boolean
  readonly onCloseExport: () => void
  readonly onExitBodyEditing: () => void
  readonly onToggleInspector: () => void
  readonly onOpenExport: () => void
  readonly onCopyExport: () => void
  readonly onUndo: () => void
  readonly onRedo: () => void
  readonly onApplyFormat: (action: RichFormatAction) => void
  readonly onStepPage: (delta: -1 | 1) => void
  readonly onSelectTab: (tab: InspectorTab) => void
}

export function dispatchEditorKeydown(ev: KeyboardEvent, ctx: EditorKeydownContext): void {
  if (ev.defaultPrevented || isImeEvent(ev)) return
  if (ctx.exportOpen) {
    if (ev.key === 'Escape') ctx.onCloseExport()
    return
  }
  if (document.querySelector('[role="dialog"][aria-modal="true"],[role="menu"]') !== null) return
  const rawTarget = ev.target
  if (isOutsideRoot(rawTarget, ctx.root)) return
  if (ev.key === 'Escape') {
    if (ctx.bodyEditing) ctx.onExitBodyEditing()
    return
  }
  const target = rawTarget instanceof HTMLElement ? rawTarget : null
  const { tagName, inputType, inFormControl, inPlainInput } = classifyFormTarget(target)
  const inRichBody = Boolean(target?.closest('[data-fc-inline-body-editor]'))
  const inPlainTextField = inPlainInput || (target?.isContentEditable === true && !inRichBody)
  const inTextField = inPlainTextField || inRichBody

  const mod = ev.metaKey || ev.ctrlKey
  const noAlt = !ev.altKey && !ev.getModifierState?.('AltGraph')
  const plainMod = mod && noAlt && !ev.shiftKey
  const keyLower = ev.key.toLowerCase()
  const prevent = (fn: () => void) => {
    ev.preventDefault()
    fn()
  }
  if (plainMod && (ev.key === '\\' || ev.code === 'Backslash')) {
    prevent(ctx.onToggleInspector)
    return
  }
  if (plainMod && keyLower === 'e') {
    prevent(ctx.onOpenExport)
    return
  }
  if (mod && noAlt && ev.shiftKey && keyLower === 'c') {
    prevent(ctx.onCopyExport)
    return
  }
  if (!inPlainTextField && noAlt) {
    if (mod && keyLower === 'z') {
      prevent(ev.shiftKey ? ctx.onRedo : ctx.onUndo)
      return
    }
    if (!ctx.isMac && ev.ctrlKey && !ev.shiftKey && keyLower === 'y') {
      prevent(ctx.onRedo)
      return
    }
  }
  if (!ctx.isGalleryOpen && (ctx.bodyEditingLive || inRichBody)) {
    if (!inFormControl && !target?.closest('[data-fc-card-title]')) {
      const matchedFormat = matchRichFormatShortcut(ev)
      if (matchedFormat) {
        prevent(() => ctx.onApplyFormat(matchedFormat))
        return
      }
    }
  }
  if (inTextField) return
  const inSlider =
    (tagName === 'INPUT' && inputType === 'range') || Boolean(target?.closest('[role="slider"]'))
  if ((ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') && ctx.pageCount > 1 && !inSlider) {
    prevent(() => ctx.onStepPage(ev.key === 'ArrowLeft' ? -1 : 1))
    return
  }
  if (!mod && noAlt) {
    const tabIdx = '1234'.indexOf(ev.key)
    if (tabIdx >= 0) ctx.onSelectTab((['el', 'bg', 'layout', 'text'] as const)[tabIdx]!)
  }
}

export function dispatchEditorWindowPaste(
  ev: ClipboardEvent,
  root: HTMLElement | null,
  exportOpen: boolean,
  onAddImageFiles: (files: readonly File[]) => void,
): void {
  if (ev.defaultPrevented || exportOpen) return
  if (document.querySelector('[role="dialog"][aria-modal="true"],[role="menu"]') !== null) return
  const target = ev.target instanceof HTMLElement ? ev.target : null
  if (isOutsideRoot(target, root)) return
  if (
    target &&
    (classifyFormTarget(target).inPlainInput ||
      target.isContentEditable ||
      target.closest('[data-fc-inline-body-editor],[data-fc-card-title],[contenteditable="true"]'))
  ) {
    return
  }
  const imageFiles = extractClipboardImageFiles(ev.clipboardData)
  if (imageFiles.length === 0) return
  ev.preventDefault()
  onAddImageFiles(imageFiles)
}

export function commitUploadedImagesToCard(
  prev: CardDocument,
  targetPageId: string | undefined,
  targetPageIdx: number,
  added: readonly CardImageItem[],
  targetPosition: 'top' | 'bottom' | undefined,
): { readonly card: CardDocument; readonly dropped: boolean } {
  const resolvedIdx = targetPageId
    ? prev.content.pages.findIndex((p) => p.id === targetPageId)
    : clampPageIdx(targetPageIdx, prev.content.pages.length)
  const targetPg = resolvedIdx >= 0 ? prev.content.pages[resolvedIdx] : undefined
  const prevRemaining = targetPg ? Math.max(0, 9 - targetPg.images.length) : 0
  if (!targetPg || prevRemaining <= 0) {
    return { card: prev, dropped: true }
  }
  const accepted = added.slice(0, prevRemaining)
  const updated = updateCardPage(prev, resolvedIdx, (pg) => ({
    ...pg,
    images: [...pg.images, ...accepted].slice(0, 9),
  }))
  return {
    card: targetPosition
      ? { ...updated, elements: { ...updated.elements, imagePosition: targetPosition } }
      : updated,
    dropped: accepted.length < added.length,
  }
}

export function scrubHistoryForDeletedTheme(
  h: EditorHistoryState,
  deleted: ThemeDefinition,
): { readonly next: EditorHistoryState; readonly presentChanged: boolean } {
  const scrub = (list: readonly CardDocument[]) => {
    let changed = false
    const next = list.map((entry) => {
      const updated = preserveDeletedThemeOnCard(entry, deleted)
      if (updated !== entry) changed = true
      return updated
    })
    return changed ? next : list
  }
  const past = scrub(h.past)
  const future = scrub(h.future)
  const present = preserveDeletedThemeOnCard(h.present, deleted)
  if (past === h.past && future === h.future && present === h.present) {
    return { next: h, presentChanged: false }
  }
  const presentChanged = present !== h.present
  return {
    next: { past, present, future, saveTick: presentChanged ? h.saveTick + 1 : h.saveTick },
    presentChanged,
  }
}

export function useStageToast() {
  const [toast, setToast] = useState<StageToastState | null>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const clearTimer = () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }
  const clearToast = () => {
    clearTimer()
    setToast(null)
  }
  const showToast = (next: StageToastState, durationMs = 2600) => {
    setToast(next)
    clearTimer()
    timerRef.current = setTimeout(() => {
      timerRef.current = null
      setToast(null)
    }, durationMs)
  }
  return { toast, showToast, clearToast, clearTimer }
}

export function useStageFileTransfer(
  onAddImageFiles: (files: readonly File[], targetPosition?: 'top' | 'bottom') => Promise<void>,
) {
  const [stageDropZone, setStageDropZone] = useState<'top' | 'bottom' | null>(null)
  const dragDepthRef = useRef(0)
  const stageTransferProps = {
    onDragEnter: (e: DragEvent<HTMLDivElement>) => {
      if (!isExternalFileDrag(e.dataTransfer)) return
      e.preventDefault()
      dragDepthRef.current += 1
      setStageDropZone(dropZoneForEvent(e))
    },
    onDragOver: (e: DragEvent<HTMLDivElement>) => {
      if (!isExternalFileDrag(e.dataTransfer)) return
      e.preventDefault()
      e.dataTransfer.dropEffect = 'copy'
      const nextZone = dropZoneForEvent(e)
      setStageDropZone((prev) => (prev === nextZone ? prev : nextZone))
    },
    onDragLeave: (e: DragEvent<HTMLDivElement>) => {
      if (!isExternalFileDrag(e.dataTransfer)) return
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
      if (dragDepthRef.current === 0) setStageDropZone(null)
    },
    onDrop: (e: DragEvent<HTMLDivElement>) => {
      dragDepthRef.current = 0
      setStageDropZone(null)
      if (!isExternalFileDrag(e.dataTransfer)) return
      const imageFiles = filterImageFiles(e.dataTransfer.files)
      if (imageFiles.length === 0) return
      e.preventDefault()
      void onAddImageFiles(imageFiles, dropZoneForEvent(e))
    },
    onPaste: (e: ReactClipboardEvent<HTMLDivElement>) => {
      if (e.defaultPrevented) return
      const target = e.target as HTMLElement | null
      if (target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA') return
      const imageFiles = extractClipboardImageFiles(e.clipboardData)
      if (imageFiles.length === 0) return
      e.preventDefault()
      void onAddImageFiles(imageFiles)
    },
  }
  return { stageDropZone, stageTransferProps }
}

interface EditorPageActionsParams {
  readonly historyRef: { readonly current: EditorHistoryState }
  readonly pageIdxRef: { readonly current: number }
  readonly richBodyRef: { readonly current: HTMLDivElement | null }
  readonly bodyEditingRef: { readonly current: boolean }
  readonly readActiveTitleEl: () => HTMLElement | null
  readonly exitBodyEditing: () => void
  readonly commit: CommitCardFn
  readonly setGalleryMode: (open: boolean) => void
  readonly updatePageIdx: (next: number | ((prev: number) => number)) => number
  readonly bumpRichSyncVersion: () => number
  readonly showStageToast: (next: StageToastState, durationMs?: number) => void
  readonly msg: CardStudioMessages
}

export function useEditorPageActions(p: EditorPageActionsParams) {
  const exitAndReadLivePage = () => {
    p.exitBodyEditing()
    const liveCard = p.historyRef.current.present
    const liveIdx = clampPageIdx(p.pageIdxRef.current, liveCard.content.pages.length)
    return { liveCard, liveIdx }
  }
  const commitPageChange = (
    updater: (prev: CardDocument) => CardDocument,
    nextIdx: number | ((prev: number) => number),
    closeGallery: boolean,
    toastText?: string,
    toastUndo?: boolean,
    toastDuration?: number,
  ) => {
    p.commit(updater)
    if (closeGallery) p.setGalleryMode(false)
    p.updatePageIdx(nextIdx)
    p.bumpRichSyncVersion()
    if (toastText) {
      p.showStageToast({ ok: true, text: toastText, kind: 'page', undo: toastUndo }, toastDuration)
    }
  }

  const handleAddPage = () => {
    const { liveCard } = exitAndReadLivePage()
    if (liveCard.content.pages.length >= MAX_CARD_PAGES) return
    const targetIdx = liveCard.content.pages.length
    commitPageChange((prev) => insertCardPage(prev, targetIdx).card, targetIdx, true)
  }
  const handleDuplicatePage = (idx: number, stayInGallery = false) => {
    const { liveCard } = exitAndReadLivePage()
    if (liveCard.content.pages.length >= MAX_CARD_PAGES) return
    const targetIdx = Math.min(idx + 1, liveCard.content.pages.length)
    commitPageChange(
      (prev) => duplicateCardPage(prev, idx).card,
      stayInGallery ? (prev) => prev : targetIdx,
      !stayInGallery,
      p.msg.pageDuplicatedToast(targetIdx + 1),
    )
  }
  const handleDeletePage = (idx: number) => {
    const { liveCard } = exitAndReadLivePage()
    if (liveCard.content.pages.length <= 1) return
    const remaining = liveCard.content.pages.length - 1
    commitPageChange(
      (prev) => deleteCardPage(prev, idx).card,
      (prev) => (prev > idx ? prev - 1 : Math.min(prev, remaining - 1)),
      remaining <= 1,
      p.msg.pageDeletedToast(idx + 1),
      true,
      4500,
    )
  }
  const handleReorderPages = (fromIdx: number, toIdx: number) => {
    if (fromIdx === toIdx) return
    p.commit((prev) => reorderCardPages(prev, fromIdx, toIdx))
    p.updatePageIdx((prev) => {
      if (prev === fromIdx) return toIdx
      if (fromIdx < prev && prev <= toIdx) return prev - 1
      if (toIdx <= prev && prev < fromIdx) return prev + 1
      return prev
    })
  }
  const handleSplitOverflowPage = useLatestCallback(() => {
    const { liveCard, liveIdx } = exitAndReadLivePage()
    const preview = splitCardPageOnOverflow(liveCard, liveIdx)
    if (preview.addedCount <= 0) return
    p.commit(() => preview.card)
    p.bumpRichSyncVersion()
    p.showStageToast({
      ok: true,
      text: p.msg.pageSplitToast(liveCard.content.pages.length + preview.addedCount),
      kind: 'page',
    })
  })
  const handleSplitPageAtCaret = useLatestCallback(() => {
    if (p.historyRef.current.present.content.pages.length >= MAX_CARD_PAGES) return
    const activeTitleEl = p.readActiveTitleEl()
    const pendingTitle = activeTitleEl ? (activeTitleEl.textContent ?? '') : null
    const el = p.richBodyRef.current
    const split = el && p.bodyEditingRef.current ? splitRichBodyAtCaret(el) : null
    const { liveCard, liveIdx } = exitAndReadLivePage()
    if (activeTitleEl) {
      activeTitleEl.textContent = liveCard.content.pages[liveIdx]?.title ?? ''
      activeTitleEl.blur()
    }
    const effectiveSplit = split ?? {
      beforeMarkdown: liveCard.content.pages[liveIdx]?.markdown ?? '',
      afterMarkdown: '',
    }
    const nextIdx = liveIdx + 1
    commitPageChange(
      (prev) => {
        const trimmed = updateCardPage(prev, liveIdx, (pg) => ({
          ...pg,
          ...(pendingTitle !== null ? { title: pendingTitle } : {}),
          markdown: effectiveSplit.beforeMarkdown,
        }))
        return insertCardPage(trimmed, nextIdx, {
          title: '',
          markdown: effectiveSplit.afterMarkdown,
          images: [],
        }).card
      },
      nextIdx,
      true,
    )
  })
  const handleAppendPastedPages = useLatestCallback(
    (currentPageMarkdown: string, extraMarkdowns: readonly string[]) => {
      if (extraMarkdowns.length === 0) return
      const { liveCard, liveIdx } = exitAndReadLivePage()
      const plan = appendPastedPagesToCard(liveCard, liveIdx, currentPageMarkdown, extraMarkdowns)
      if (plan.insertedCount === 0) {
        p.commit(
          (prev) =>
            appendPastedPagesToCard(prev, liveIdx, currentPageMarkdown, extraMarkdowns).card,
        )
        p.bumpRichSyncVersion()
        return
      }
      commitPageChange(
        (prev) => appendPastedPagesToCard(prev, liveIdx, currentPageMarkdown, extraMarkdowns).card,
        liveIdx + plan.insertedCount,
        true,
      )
    },
  )

  return {
    handleAddPage,
    handleDuplicatePage,
    handleDeletePage,
    handleReorderPages,
    handleSplitOverflowPage,
    handleSplitPageAtCaret,
    handleAppendPastedPages,
  }
}
