import {
  IconDownloadOutlineRegular,
  IconRefreshOutlineRegular,
  IconSaveOutlineRegular,
  Modal,
  Tag,
} from '@deepseek-ai/dsh-client-ui-primitives'
import { type ReactNode, useRef, useState } from 'react'
import {
  DEFAULT_CUSTOM_HEIGHT,
  type ExportFormat,
  type ExportScale,
} from '../../shared/constants.ts'
import { useUnmountCleanup } from '../dom-hooks.ts'
import { useCardMessages } from '../i18n.ts'
import { copyTextToClipboard } from './exporter.ts'
import css from './Studio.module.css'
import { localizeExportError } from './studio-utils.ts'
import { EXPORT_FORMAT_ITEMS, exportScaleItems, segControl, smBtn } from './ui-kit.tsx'

export interface EditorExportModalProps {
  readonly open: boolean
  readonly dark: boolean
  readonly readOnly?: boolean
  readonly pageCount: number
  readonly currentPageNum?: number
  readonly isCustomSize: boolean
  readonly exportDims: { readonly width: number; readonly height: number | null }
  readonly measuredHeightPx?: number | null
  readonly exportScope?: 'all' | 'current'
  readonly lastExportMode?: 'download' | 'workspace'
  readonly exportFmt: ExportFormat
  readonly exportScale: ExportScale
  readonly exporting: boolean
  readonly exportToast: string
  readonly exportError: string | null
  readonly lastExportPath: string | null
  readonly onClose: () => void
  readonly onChangeScope?: (scope: 'all' | 'current') => void
  readonly onChangeFmt: (fmt: ExportFormat) => void
  readonly onChangeScale: (scale: ExportScale) => void
  readonly onRunExport: (
    mode: 'download' | 'copy' | 'workspace',
    scaleOverride?: ExportScale,
  ) => void
}

export function EditorExportModal({
  open,
  dark,
  readOnly = false,
  pageCount,
  currentPageNum = 1,
  isCustomSize,
  exportDims,
  measuredHeightPx = null,
  exportScope = 'all',
  lastExportMode = 'download',
  exportFmt,
  exportScale,
  exporting,
  exportToast,
  exportError,
  lastExportPath,
  onClose,
  onChangeScope,
  onChangeFmt,
  onChangeScale,
  onRunExport,
}: EditorExportModalProps) {
  const msg = useCardMessages()
  const [copyFeedback, setCopyFeedback] = useState<{
    readonly path: string
    readonly ok: boolean
  } | null>(null)
  const [prevOpen, setPrevOpen] = useState(open)
  if (open !== prevOpen) {
    setPrevOpen(open)
    if (!open) setCopyFeedback(null)
  }
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const copySeqRef = useRef(0)

  const clearCopyTimer = () => {
    if (copyTimerRef.current !== null) {
      clearTimeout(copyTimerRef.current)
      copyTimerRef.current = null
    }
  }

  useUnmountCleanup(() => {
    copySeqRef.current += 1
    clearCopyTimer()
  })

  const activeFeedback =
    open && lastExportPath && copyFeedback?.path === lastExportPath ? copyFeedback : null
  const copyState = activeFeedback ? (activeFeedback.ok ? 'copied' : 'failed') : 'idle'
  const copyLabel = activeFeedback
    ? activeFeedback.ok
      ? msg.exportPathCopied
      : msg.exportPathCopyFailed
    : msg.exportCopyPath

  const handleClose = () => {
    copySeqRef.current += 1
    clearCopyTimer()
    setCopyFeedback(null)
    onClose()
  }

  const handleCopyPath = () => {
    if (!lastExportPath) return
    const targetPath = lastExportPath
    const seq = ++copySeqRef.current
    clearCopyTimer()
    void copyTextToClipboard(targetPath)
      .then(
        () => true,
        () => false,
      )
      .then((ok) => {
        if (seq !== copySeqRef.current) return
        setCopyFeedback({ path: targetPath, ok })
        clearCopyTimer()
        copyTimerRef.current = setTimeout(() => {
          copyTimerRef.current = null
          setCopyFeedback((prev) => (prev?.path === targetPath ? null : prev))
        }, 1800)
      })
  }

  const resolvedHeight =
    exportDims.height !== null
      ? String(exportDims.height)
      : measuredHeightPx && measuredHeightPx > 0
        ? String(measuredHeightPx)
        : msg.autoHeight

  const modalRow = (label: string, control: ReactNode) => (
    <div className={css.mR}>
      <span>{label}</span>
      {control}
    </div>
  )

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title={msg.exportTitle(pageCount)}
      closeLabel={msg.cancel}
    >
      <div className={css.modalBody} data-fc-dark={dark ? 'true' : 'false'}>
        {pageCount > 1
          ? modalRow(
              msg.exportScopeLabel,
              segControl<'all' | 'current'>(
                msg.exportScopeLabel,
                exportScope,
                [
                  ['all', msg.exportScopeAll(pageCount)],
                  ['current', msg.exportScopeCurrent(currentPageNum)],
                ],
                (v) => onChangeScope?.(v),
                css.seg,
                'data-fc-export-scope',
              ),
            )
          : null}

        {modalRow(
          msg.exportFormatLabel,
          segControl(
            msg.exportFormatLabel,
            exportFmt,
            EXPORT_FORMAT_ITEMS,
            (v) => onChangeFmt(v as ExportFormat),
            css.seg,
            'data-fc-export-fmt',
          ),
        )}

        {modalRow(
          msg.exportScaleLabel,
          isCustomSize ? (
            <span data-fc-export-exact="">
              <Tag tone="neutral">
                {msg.exportExactPxBadge(
                  exportDims.width,
                  exportDims.height ?? DEFAULT_CUSTOM_HEIGHT,
                )}
              </Tag>
            </span>
          ) : (
            segControl(
              msg.exportScaleLabel,
              String(exportScale),
              exportScaleItems(msg),
              (v) => onChangeScale(Number(v) as ExportScale),
              css.seg,
              'data-fc-export-scale',
            )
          ),
        )}

        <div>{msg.exportOutputPx(exportDims.width, resolvedHeight, exportFmt.toUpperCase())}</div>

        <div className={css.mA}>
          {smBtn(
            'outline',
            `${css.headerActionBtn} ${css.f1}`,
            msg.exportWorkspace,
            () => onRunExport('workspace'),
            {
              icon: <IconSaveOutlineRegular size={14} />,
              disabled: exporting || readOnly,
              'data-fc-export-action': 'workspace',
            },
          )}
          {smBtn(
            'primary',
            `${css.headerActionBtn} ${css.f1}`,
            exporting
              ? msg.exportProgress
              : pageCount > 1 && exportScope === 'all'
                ? msg.exportDownloadZip
                : msg.exportDownload,
            () => onRunExport('download'),
            {
              icon: <IconDownloadOutlineRegular size={14} />,
              disabled: exporting,
              'data-fc-export-action': 'download',
            },
          )}
        </div>

        {readOnly ? (
          <div className={css.iH} data-fc-readonly-hint="">
            {msg.readOnlyBanner}
          </div>
        ) : null}

        {exportToast ? (
          <div className={css.iR} data-fc-export-status="">
            <span>{exportToast}</span>
            {lastExportPath
              ? smBtn('outline', css.aB, copyLabel, handleCopyPath, {
                  'data-fc-export-copy-path': '',
                  'data-fc-copy-state': copyState,
                })
              : null}
          </div>
        ) : null}

        {exportError ? (
          <div className={css.fL}>
            <div className={css.mE}>{localizeExportError(exportError, msg)}</div>
            <div className={css.iR}>
              {smBtn(
                'outline',
                css.aB,
                <span>{msg.exportRetry}</span>,
                () => onRunExport(lastExportMode),
                {
                  icon: <IconRefreshOutlineRegular size={13} />,
                },
              )}
              {!isCustomSize
                ? smBtn('outline', css.aB, msg.exportRetry1x, () => onRunExport(lastExportMode, 1))
                : null}
            </div>
          </div>
        ) : null}
      </div>
    </Modal>
  )
}
