import { useRef, useState } from 'react'
import {
  type ExportFormat,
  type ExportScale,
  type ResolvedCardCanvas,
  resolveExportDimensions,
} from '../../../shared/constants.ts'
import type { CardStudioMessages, UiLocale } from '../../../shared/i18n.ts'
import type { CardDocument, CustomFontEntry, UserSettings } from '../../../shared/schema.ts'
import { cardApi } from '../../api-client.ts'
import {
  blobToBase64,
  buildExportFileName,
  copyBlobToClipboard,
  mapPool,
  packPagesToZipBlob,
  prepareExportContext,
  type RasterizedPage,
  rasterizeCardElement,
  throwIfAborted,
  triggerBrowserDownload,
} from '../exporter.ts'
import { isAbortError, localizeExportError } from '../studio-utils.ts'
import type { StageToastState } from './editor-helpers.ts'

function waitForNextFrames(count = 2): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame !== 'function') {
      setTimeout(resolve, 0)
      return
    }
    const step = (n: number) => requestAnimationFrame(() => (n > 1 ? step(n - 1) : resolve()))
    step(count)
  })
}

interface RasterizePagesParams {
  readonly pageNodes: ReadonlyMap<number, HTMLDivElement>
  readonly pageCount: number
  readonly safePageIdx: number
  readonly scope: 'all' | 'current'
  readonly canvas: ResolvedCardCanvas
  readonly format: ExportFormat
  readonly scale: ExportScale
  readonly customFonts: readonly CustomFontEntry[]
  readonly workspaceDir?: string
  readonly signal?: AbortSignal
}

async function rasterizeExportPages({
  pageNodes,
  pageCount,
  safePageIdx,
  scope,
  canvas,
  format,
  scale,
  customFonts,
  workspaceDir,
  signal,
}: RasterizePagesParams): Promise<RasterizedPage[]> {
  const expDims = resolveExportDimensions(canvas, scale)
  const targetNodes = (
    scope === 'current' ? [safePageIdx] : Array.from({ length: pageCount }, (_, i) => i)
  ).flatMap((idx) => {
    const el = pageNodes.get(idx)
    return el ? [{ idx, el }] : []
  })
  if (targetNodes.length === 0) throw new Error('NO_EXPORT_PAGES')
  const exportContext = await prepareExportContext(
    targetNodes.map((n) => n.el),
    customFonts,
    signal,
  )
  const pages = await mapPool(
    targetNodes,
    4,
    (item) =>
      rasterizeCardElement(item.el, item.idx + 1, {
        format,
        scale,
        logicalWidth: canvas.logicalWidth,
        outputWidth: expDims.width,
        outputHeight: expDims.height ?? undefined,
        customFonts,
        exportContext,
        workspaceDir,
        signal,
      }),
    signal,
  )
  if (pages.length === 0) throw new Error('NO_EXPORT_PAGES')
  return pages
}

interface ExecuteExportParams {
  readonly mode: 'download' | 'copy' | 'workspace'
  readonly readyNow: boolean
  readonly pageNodes: ReadonlyMap<number, HTMLDivElement>
  readonly pageCount: number
  readonly safePageIdx: number
  readonly exportScope: 'all' | 'current'
  readonly exportFmt: ExportFormat
  readonly scale: ExportScale
  readonly canvas: ResolvedCardCanvas
  readonly customFonts: readonly CustomFontEntry[]
  readonly storageMode: UserSettings['storageMode']
  readonly workspaceDir?: string
  readonly getLiveTitle: () => string
  readonly locale: UiLocale
  readonly msg: CardStudioMessages
  readonly signal: AbortSignal
}

type ExecuteExportOutcome =
  | { readonly kind: 'aborted' }
  | { readonly kind: 'empty' }
  | { readonly kind: 'copied'; readonly message: string }
  | { readonly kind: 'downloaded'; readonly message: string }
  | { readonly kind: 'saved'; readonly path: string; readonly message: string }
  | { readonly kind: 'error'; readonly message: string }

async function executeCardExport(params: ExecuteExportParams): Promise<ExecuteExportOutcome> {
  const {
    mode,
    readyNow,
    pageNodes,
    pageCount,
    safePageIdx,
    exportScope,
    exportFmt,
    scale,
    canvas,
    customFonts,
    storageMode,
    workspaceDir,
    getLiveTitle,
    locale,
    msg,
    signal,
  } = params

  try {
    await waitForNextFrames(readyNow ? 1 : 2)
    throwIfAborted(signal)

    if (mode === 'copy') {
      const [pageImg] = await rasterizeExportPages({
        pageNodes,
        pageCount,
        safePageIdx,
        scope: 'current',
        canvas,
        format: 'png',
        scale,
        customFonts,
        workspaceDir,
        signal,
      })
      if (!pageImg) return { kind: 'empty' }
      throwIfAborted(signal)
      await copyBlobToClipboard(pageImg.blob)
      throwIfAborted(signal)
      return {
        kind: 'copied',
        message: pageCount > 1 ? msg.exportDoneCopyMulti(safePageIdx + 1) : msg.exportDoneCopy,
      }
    }

    const effectiveScope = pageCount > 1 ? exportScope : 'all'
    const pages = await rasterizeExportPages({
      pageNodes,
      pageCount,
      safePageIdx,
      scope: effectiveScope,
      canvas,
      format: exportFmt,
      scale,
      customFonts,
      workspaceDir,
      signal,
    })
    throwIfAborted(signal)
    const liveTitle = getLiveTitle()
    const exportFallback = locale === 'en' ? 'card-studio' : '方寸卡片'
    const isSingle = pages.length === 1
    const payloadBlob = isSingle
      ? pages[0]!.blob
      : await packPagesToZipBlob(liveTitle, pages, '', exportFallback)
    throwIfAborted(signal)
    const pageNum = isSingle ? pages[0]!.pageNumber : pages.length
    const ext = isSingle ? exportFmt : 'zip'

    if (mode === 'download') {
      triggerBrowserDownload(
        payloadBlob,
        buildExportFileName(liveTitle, pageNum, ext, exportFallback),
      )
      return { kind: 'downloaded', message: msg.exportDoneDownload }
    }

    const b64 = await blobToBase64(payloadBlob)
    throwIfAborted(signal)
    const saved = await cardApi.saveExport(
      {
        title: liveTitle,
        pageIndex: pageNum,
        ext,
        base64Data: b64,
        workspaceDir,
        locale,
      },
      signal,
    )
    throwIfAborted(signal)
    const displayPath = storageMode === 'global' ? saved.path : saved.relativePath
    return {
      kind: 'saved',
      path: saved.path,
      message: msg.exportDoneWorkspace(displayPath),
    }
  } catch (err) {
    if (isAbortError(err, signal)) return { kind: 'aborted' }
    const errName = err instanceof Error ? err.name.trim() : ''
    const rawErr = err instanceof Error ? err.message.trim() || errName : String(err ?? '').trim()
    const isClipboardDenied =
      mode === 'copy' &&
      (errName === 'NotAllowedError' || /clipboard|not focused|permission/i.test(rawErr))
    const errMsg = isClipboardDenied
      ? msg.exportCopyBlocked
      : localizeExportError(rawErr || msg.exportRetry, msg)
    return { kind: 'error', message: errMsg }
  }
}

interface UseEditorExportOptions {
  readonly readOnly: boolean
  readonly settings: UserSettings
  readonly customFonts: readonly CustomFontEntry[]
  readonly workspaceDir?: string
  readonly canvas: ResolvedCardCanvas
  readonly pageCount: number
  readonly safePageIdx: number
  readonly pageNodesRef: { readonly current: Map<number, HTMLDivElement> }
  readonly getLiveCard: () => CardDocument
  readonly flushActiveTitle: () => CardDocument
  readonly onUpdateSettings: (patch: Partial<UserSettings>) => Promise<void>
  readonly onShowStageToast: (toast: StageToastState) => void
  readonly locale: UiLocale
  readonly msg: CardStudioMessages
}

export function useEditorExport(opts: UseEditorExportOptions) {
  const [exportOpen, setExportOpen] = useState(false)
  const [exportScope, setExportScope] = useState<'all' | 'current'>('all')
  const [lastExportMode, setLastExportMode] = useState<'download' | 'workspace'>('download')
  const [exportFmt, setExportFmt] = useState<ExportFormat>(opts.settings.defaultExportFormat)
  const [exportScale, setExportScale] = useState<ExportScale>(opts.settings.defaultExportScale)
  const [exporting, setExporting] = useState(false)
  const [exportToast, setExportToast] = useState('')
  const [exportError, setExportError] = useState<string | null>(null)
  const [lastExportPath, setLastExportPath] = useState<string | null>(null)
  const exportAbortRef = useRef<AbortController | null>(null)
  const exportingRef = useRef(false)

  const abortExport = () => {
    exportAbortRef.current?.abort()
    exportAbortRef.current = null
  }
  const openExportModal = () => {
    setExportError(null)
    setExportToast('')
    setLastExportPath(null)
    setExportOpen(true)
  }
  const closeExportModal = () => {
    abortExport()
    setLastExportPath(null)
    setExportOpen(false)
  }

  const runExport = async (
    mode: 'download' | 'copy' | 'workspace',
    scaleOverride?: ExportScale,
  ) => {
    if ((mode === 'workspace' && opts.readOnly) || exportingRef.current) return
    exportingRef.current = true
    abortExport()
    const controller = new AbortController()
    exportAbortRef.current = controller
    const prevCard = opts.getLiveCard()
    const flushedCard = opts.flushActiveTitle()
    const readyNow =
      flushedCard === prevCard &&
      (mode === 'copy'
        ? opts.pageNodesRef.current.has(opts.safePageIdx)
        : opts.pageNodesRef.current.size >=
          (opts.pageCount > 1 && exportScope === 'current' ? 1 : opts.pageCount))
    if (mode !== 'copy') setLastExportMode(mode)
    setExporting(true)
    setExportError(null)
    setExportToast('')
    setLastExportPath(null)
    const nextScale = scaleOverride ?? exportScale
    if (
      exportFmt !== opts.settings.defaultExportFormat ||
      nextScale !== opts.settings.defaultExportScale
    ) {
      void opts.onUpdateSettings({ defaultExportFormat: exportFmt, defaultExportScale: nextScale })
    }
    try {
      const outcome = await executeCardExport({
        mode,
        readyNow,
        pageNodes: opts.pageNodesRef.current,
        pageCount: opts.pageCount,
        safePageIdx: opts.safePageIdx,
        exportScope,
        exportFmt,
        scale: nextScale,
        canvas: opts.canvas,
        customFonts: opts.customFonts,
        storageMode: opts.settings.storageMode,
        workspaceDir: opts.workspaceDir,
        getLiveTitle: () => opts.getLiveCard().title,
        locale: opts.locale,
        msg: opts.msg,
        signal: controller.signal,
      })
      if (outcome.kind === 'copied') {
        setExportToast(outcome.message)
        opts.onShowStageToast({ ok: true, text: outcome.message, kind: 'copy' })
      } else if (outcome.kind === 'downloaded') {
        setExportToast(outcome.message)
      } else if (outcome.kind === 'saved') {
        setLastExportPath(outcome.path)
        setExportToast(outcome.message)
      } else if (outcome.kind === 'error') {
        setExportError(outcome.message)
        if (mode === 'copy' || !exportOpen) {
          opts.onShowStageToast({ ok: false, text: outcome.message, kind: 'copy' })
        }
      }
    } finally {
      if (exportAbortRef.current === controller) exportAbortRef.current = null
      exportingRef.current = false
      setExporting(false)
    }
  }

  return {
    exportOpen,
    exportScope,
    setExportScope,
    lastExportMode,
    exportFmt,
    setExportFmt,
    exportScale,
    setExportScale,
    exporting,
    exportingRef,
    exportToast,
    exportError,
    lastExportPath,
    abortExport,
    openExportModal,
    closeExportModal,
    runExport,
  } as const
}
