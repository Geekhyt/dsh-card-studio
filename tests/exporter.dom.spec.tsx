import { resolve } from 'node:path'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'
import { cardApi } from '../src/client/api-client.ts'
import { setLocalePreference } from '../src/client/i18n.ts'
import { CardRenderer } from '../src/client/studio/CardRenderer.tsx'
import { EditorExportModal } from '../src/client/studio/EditorExportModal.tsx'
import { EditorInspector } from '../src/client/studio/EditorInspector.tsx'
import { EditorView } from '../src/client/studio/EditorView.tsx'
import {
  buildExportFileName,
  collectCardExportCss,
  collectCustomFontCss,
  copyTextToClipboard,
  extractClassCssRules,
  prepareExportContext,
  rasterizeCardElement,
  scrubInvalidSurrogates,
} from '../src/client/studio/exporter.ts'
import {
  ensureCustomFontFaces,
  ensureSheet,
  waitForPendingFontSheets,
} from '../src/client/studio/font-loader.ts'
import { HomeView } from '../src/client/studio/HomeView.tsx'
import { processAndUploadImage } from '../src/client/studio/image-upload.ts'
import { SettingsView } from '../src/client/studio/SettingsView.tsx'
import studioCss from '../src/client/studio/Studio.module.css'
import { resolveCardCanvas } from '../src/shared/constants.ts'
import { MESSAGES } from '../src/shared/i18n.ts'
import {
  type CardDocument,
  type CustomFontEntry,
  createDefaultCard,
  DEFAULT_BRAND,
  DEFAULT_SETTINGS,
  DEFAULT_TYPOGRAPHY,
  resolveCardFootnote,
} from '../src/shared/schema.ts'
import { readExpandedCss } from './helpers/css-rules.ts'
import { mount, setupDomHarness, stubExternalFontSheets } from './helpers/dom-harness.ts'

const STUDIO_CSS_PATH = resolve(import.meta.dirname, '../src/client/studio/Studio.module.css')
const readExpandedStudioCss = () => readExpandedCss(STUDIO_CSS_PATH)

describe('Exporter SVG rasterization, font loading/inlining, CSS extraction, and export modal', () => {
  setupDomHarness()

  it('copies absolute saved.path to clipboard after workspace export and renders zh-TW lunar dates', async () => {
    const copiedTexts: string[] = []
    const origClipboardDesc = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
    const origSaveExport = cardApi.saveExport
    const origImage = globalThis.Image
    const origGetContext = HTMLCanvasElement.prototype.getContext
    const origToBlob = HTMLCanvasElement.prototype.toBlob
    const { container, render, unmount } = mount()

    try {
      setLocalePreference('zh-CN')
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: async (text: string) => {
            copiedTexts.push(text)
          },
        },
      })

      class InstantImage {
        decoding = ''
        onload: (() => void) | null = null
        onerror: (() => void) | null = null
        set src(_v: string) {
          queueMicrotask(() => this.onload?.())
        }
      }
      globalThis.Image = InstantImage as unknown as typeof Image
      HTMLCanvasElement.prototype.getContext = (() => ({
        imageSmoothingEnabled: true,
        imageSmoothingQuality: 'high',
        fillStyle: '',
        fillRect() {},
        scale() {},
        drawImage() {},
      })) as unknown as typeof HTMLCanvasElement.prototype.getContext
      HTMLCanvasElement.prototype.toBlob = (cb: BlobCallback) => {
        cb(new Blob(['PNG'], { type: 'image/png' }))
      }

      cardApi.saveExport = async () => ({
        ok: true,
        path: '/Users/x/workspace/cards/exports/C# 100%-1.png',
        relativePath: 'cards/exports/C# 100%-1.png',
        bytes: 3,
      })

      const card = createDefaultCard({ title: 'C# 100%', markdown: 'Export test' })
      render(
        <EditorView
          initialCard={card}
          settings={{ ...DEFAULT_SETTINGS, storageMode: 'workspace' }}
          customThemes={[]}
          customFonts={[]}
          readOnly={false}
          dark={false}
          workspaceDir="/Users/x/workspace"
          onBackHome={() => {}}
          onPersistCard={async () => ({ ok: true, readOnly: false })}
          onUpdateSettings={async () => {}}
        />,
      )

      const openExportBtn = container.querySelector<HTMLButtonElement>('[data-fc-open-export]')!
      act(() => {
        openExportBtn.click()
      })
      const saveWsBtn = document.querySelector<HTMLButtonElement>(
        '[data-fc-export-action="workspace"]',
      )!
      await act(async () => {
        saveWsBtn.click()
        await new Promise((r) => setTimeout(r, 80))
      })

      const statusBanner = document.querySelector<HTMLElement>('[data-fc-export-status]')!
      expect(statusBanner.textContent).toContain('cards/exports/C# 100%-1.png')
      const copyPathBtn = statusBanner.querySelector<HTMLButtonElement>(
        '[data-fc-export-copy-path]',
      )!
      expect(copyPathBtn).not.toBeNull()
      expect(copyPathBtn.getAttribute('data-fc-copy-state')).toBe('idle')
      expect(copyPathBtn.textContent).toBe(MESSAGES['zh-CN'].exportCopyPath)

      await act(async () => {
        copyPathBtn.click()
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(copiedTexts).toEqual(['/Users/x/workspace/cards/exports/C# 100%-1.png'])
      expect(copyPathBtn.getAttribute('data-fc-copy-state')).toBe('copied')
      expect(copyPathBtn.textContent).toBe(MESSAGES['zh-CN'].exportPathCopied)

      const baseLunar = createDefaultCard({
        title: '農曆測試',
        markdown: '正文',
        updatedAt: '2027-01-15T12:00:00+08:00',
      })
      const lunarCard: CardDocument = {
        ...baseLunar,
        elements: { ...baseLunar.elements, timestamp: 'lunar' },
      }
      act(() => {
        setLocalePreference('zh-TW')
      })
      render(<CardRenderer card={lunarCard} editable={false} />)
      expect(container.textContent).toContain('臘月')
    } finally {
      if (origClipboardDesc) {
        Object.defineProperty(navigator, 'clipboard', origClipboardDesc)
      } else {
        Reflect.deleteProperty(navigator, 'clipboard')
      }
      cardApi.saveExport = origSaveExport
      globalThis.Image = origImage
      HTMLCanvasElement.prototype.getContext = origGetContext
      HTMLCanvasElement.prototype.toBlob = origToBlob
      unmount()
      setLocalePreference('zh-CN')
    }
  })

  it('handles copyTextToClipboard fallback, copy failure feedback, new-path reset, and unmount timer cleanup cleanly', async () => {
    const origClipboardDesc = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
    const origExecDesc = Object.getOwnPropertyDescriptor(document, 'execCommand')
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { render, unmount } = mount()

    try {
      setLocalePreference('zh-CN')
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: undefined,
      })
      let execCalls = 0
      let copiedFromTextarea = ''
      Object.defineProperty(document, 'execCommand', {
        configurable: true,
        value: (cmd: string) => {
          execCalls += 1
          if (cmd === 'copy') {
            copiedFromTextarea =
              document.querySelector<HTMLTextAreaElement>('textarea')?.value ?? ''
            return true
          }
          return false
        },
      })

      await copyTextToClipboard('/Users/x/ws/cards/exports/a.png')
      expect(execCalls).toBe(1)
      expect(copiedFromTextarea).toBe('/Users/x/ws/cards/exports/a.png')
      expect(document.querySelectorAll('textarea')).toHaveLength(0)

      Object.defineProperty(document, 'execCommand', {
        configurable: true,
        value: () => false,
      })
      await expect(copyTextToClipboard('/Users/x/ws/cards/exports/a.png')).rejects.toThrow(
        'CLIPBOARD_UNSUPPORTED',
      )
      expect(document.querySelectorAll('textarea')).toHaveLength(0)

      Object.defineProperty(document, 'execCommand', {
        configurable: true,
        value: undefined,
      })
      await expect(copyTextToClipboard('/Users/x/ws/cards/exports/a.png')).rejects.toThrow(
        'CLIPBOARD_UNSUPPORTED',
      )

      const fallbackSpy = vi.fn(() => true)
      Object.defineProperty(document, 'execCommand', {
        configurable: true,
        value: fallbackSpy,
      })
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: async () => {
            throw new Error('PERMISSION_DENIED')
          },
        },
      })
      await expect(copyTextToClipboard('/Users/x/ws/cards/exports/a.png')).rejects.toThrow(
        'PERMISSION_DENIED',
      )
      expect(fallbackSpy).not.toHaveBeenCalled()

      vi.useFakeTimers()
      const clipboardWrites: string[] = []
      let shouldReject = false
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: async (text: string) => {
            if (shouldReject) throw new Error('CLIPBOARD_DENIED')
            clipboardWrites.push(text)
          },
        },
      })

      const renderModal = (props: {
        readonly exportToast: string
        readonly lastExportPath: string | null
      }) =>
        render(
          <EditorExportModal
            open={true}
            dark={false}
            pageCount={1}
            isCustomSize={false}
            exportDims={{ width: 1080, height: 1440 }}
            exportFmt="png"
            exportScale={3}
            exporting={false}
            exportToast={props.exportToast}
            exportError={null}
            lastExportPath={props.lastExportPath}
            onClose={() => {}}
            onChangeFmt={() => {}}
            onChangeScale={() => {}}
            onRunExport={() => {}}
          />,
        )

      act(() => {
        setLocalePreference('en')
      })
      renderModal({
        exportToast: MESSAGES.en.exportDoneDownload,
        lastExportPath: null,
      })
      expect(document.querySelector('[data-fc-export-copy-path]')).toBeNull()

      const pathA = '/Users/x/workspace/cards/exports/card-01.png'
      const pathB = '/Users/x/workspace/cards/exports/card-02.png'
      renderModal({
        exportToast: MESSAGES.en.exportDoneWorkspace('cards/exports/card-01.png'),
        lastExportPath: pathA,
      })

      const copyBtn = () => document.querySelector<HTMLButtonElement>('[data-fc-export-copy-path]')!
      expect(copyBtn().getAttribute('data-fc-copy-state')).toBe('idle')
      expect(copyBtn().textContent).toBe('Copy Path')

      await act(async () => {
        copyBtn().click()
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(clipboardWrites).toEqual([pathA])
      expect(copyBtn().getAttribute('data-fc-copy-state')).toBe('copied')
      expect(copyBtn().textContent).toBe('Path Copied')

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1800)
      })
      expect(copyBtn().getAttribute('data-fc-copy-state')).toBe('idle')
      expect(copyBtn().textContent).toBe('Copy Path')

      shouldReject = true
      await act(async () => {
        copyBtn().click()
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(copyBtn().getAttribute('data-fc-copy-state')).toBe('failed')
      expect(copyBtn().textContent).toBe('Copy Path Failed')

      act(() => {
        setLocalePreference('zh-CN')
      })
      renderModal({
        exportToast: MESSAGES['zh-CN'].exportDoneWorkspace('cards/exports/card-01.png'),
        lastExportPath: pathA,
      })
      expect(copyBtn().getAttribute('data-fc-copy-state')).toBe('failed')
      expect(copyBtn().textContent).toBe('复制路径失败')

      renderModal({
        exportToast: MESSAGES['zh-CN'].exportDoneWorkspace('cards/exports/card-02.png'),
        lastExportPath: pathB,
      })
      expect(copyBtn().getAttribute('data-fc-copy-state')).toBe('idle')
      expect(copyBtn().textContent).toBe('复制路径')

      shouldReject = false
      await act(async () => {
        copyBtn().click()
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(clipboardWrites).toEqual([pathA, pathB])
      expect(copyBtn().getAttribute('data-fc-copy-state')).toBe('copied')
      expect(copyBtn().textContent).toBe('已复制路径')
      expect(vi.getTimerCount()).toBeGreaterThan(0)

      unmount()
      expect(vi.getTimerCount()).toBe(0)
      await vi.advanceTimersByTimeAsync(2000)
      expect(errorSpy).not.toHaveBeenCalled()
    } finally {
      errorSpy.mockRestore()
      vi.useRealTimers()
      if (origClipboardDesc) {
        Object.defineProperty(navigator, 'clipboard', origClipboardDesc)
      } else {
        Reflect.deleteProperty(navigator, 'clipboard')
      }
      if (origExecDesc) {
        Object.defineProperty(document, 'execCommand', origExecDesc)
      } else {
        Reflect.deleteProperty(document, 'execCommand')
      }
      unmount()
      setLocalePreference('zh-CN')
    }
  })

  it('filters unused custom fonts and passes signal on export, validates font errors, localizes auto/role fonts, and uses invalid-image toast', async () => {
    setLocalePreference('zh-CN')
    const origFetch = globalThis.fetch
    const origImportFont = cardApi.importFont
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)

    try {
      const requestedUrls: string[] = []
      const seenSignals: Array<AbortSignal | undefined> = []
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        requestedUrls.push(String(input))
        seenSignals.push(init?.signal ?? undefined)
        return {
          ok: true,
          arrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer,
        } as Response
      }) as typeof fetch

      const fontNode = document.createElement('div')
      fontNode.style.fontFamily = "'UsedFont', serif"
      const controller = new AbortController()
      const customFonts: readonly CustomFontEntry[] = [
        {
          id: 'f_used',
          family: 'UsedFont',
          fileName: 'used.woff2',
          format: 'woff2',
          sizeBytes: 100,
          addedAt: '2026-01-01T00:00:00.000Z',
        },
        {
          id: 'f_unused',
          family: 'UnusedFont',
          fileName: 'unused.woff2',
          format: 'woff2',
          sizeBytes: 100,
          addedAt: '2026-01-01T00:00:00.000Z',
        },
      ]
      const ctx = await prepareExportContext([fontNode], customFonts, controller.signal)
      expect(requestedUrls).toEqual(['/api/card-studio/fonts/used.woff2'])
      expect(seenSignals[0]).toBe(controller.signal)
      expect(ctx.fontCss).toContain('UsedFont')
      expect(ctx.fontCss).not.toContain('UnusedFont')

      const directRules = await collectCustomFontCss(
        customFonts,
        new Set(['usedfont']),
        controller.signal,
      )
      expect(directRules).toHaveLength(1)
      expect(requestedUrls).toHaveLength(1)

      let abortCalls = 0
      let abortedBySignal = false
      globalThis.fetch = ((_input: RequestInfo | URL, init?: RequestInit) => {
        abortCalls += 1
        return new Promise((_res, rej) => {
          init?.signal?.addEventListener('abort', () => {
            abortedBySignal = true
            const err = new Error('aborted')
            err.name = 'AbortError'
            rej(err)
          })
        })
      }) as typeof fetch

      const abortCustomFonts: readonly CustomFontEntry[] = [
        {
          id: 'f_abort',
          family: 'AbortTestFont',
          fileName: 'abort.woff2',
          format: 'woff2',
          sizeBytes: 100,
          addedAt: '2026-01-01T00:00:00.000Z',
        },
      ]
      const expCard = createDefaultCard({
        id: 'c_f19_abort',
        title: '导出标题',
        markdown: '导出中止',
        typography: { ...DEFAULT_TYPOGRAPHY, titleFontOverride: 'f_abort' },
      })
      act(() => {
        root.render(
          <EditorView
            initialCard={expCard}
            settings={DEFAULT_SETTINGS}
            customThemes={[]}
            customFonts={abortCustomFonts}
            readOnly={false}
            dark={false}
            onBackHome={() => {}}
            onPersistCard={async () => ({ ok: true, readOnly: false })}
            onUpdateSettings={async () => {}}
          />,
        )
      })
      act(() => {
        container.querySelector<HTMLButtonElement>('[data-fc-open-export]')?.click()
      })
      await act(async () => {
        document.querySelector<HTMLButtonElement>('[data-fc-export-action="download"]')?.click()
        await new Promise((r) => setTimeout(r, 80))
      })
      expect(abortCalls).toBe(1)

      await act(async () => {
        window.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'c', metaKey: true, shiftKey: true, bubbles: true }),
        )
        await new Promise((r) => setTimeout(r, 20))
      })
      expect(abortCalls).toBe(1)

      await act(async () => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
        await new Promise((r) => setTimeout(r, 20))
      })
      expect(abortedBySignal).toBe(true)
      expect(container.querySelector('[data-fc-stage-toast]')).toBeNull()
      expect(document.querySelector('[role="dialog"]')).toBeNull()

      let importFontCalls = 0
      cardApi.importFont = async () => {
        importFontCalls += 1
        throw new Error('READ_ONLY_WORKSPACE')
      }
      act(() => {
        root.render(
          <SettingsView
            settings={DEFAULT_SETTINGS}
            customThemes={[]}
            customFonts={[]}
            fontTotalBytes={0}
            onUpdateSettings={async () => {}}
            onDeleteTheme={async () => {}}
            onRefreshFonts={async () => {}}
          />,
        )
      })
      const fontInput = container.querySelector<HTMLInputElement>(
        'input[accept=".ttf,.otf,.woff2"]',
      )!
      const badExtFile = new File(['abc'], 'bad.woff', { type: 'font/woff' })
      Object.defineProperty(fontInput, 'files', { configurable: true, value: [badExtFile] })
      await act(async () => {
        fontInput.dispatchEvent(new Event('change', { bubbles: true }))
        await Promise.resolve()
      })
      expect(importFontCalls).toBe(0)

      let bufferReads = 0
      const bigFile = new File(['x'], 'huge.ttf', { type: 'font/ttf' })
      Object.defineProperty(bigFile, 'size', { value: 25 * 1024 * 1024 })
      bigFile.arrayBuffer = async () => {
        bufferReads += 1
        return new ArrayBuffer(0)
      }
      Object.defineProperty(fontInput, 'files', { configurable: true, value: [bigFile] })
      await act(async () => {
        fontInput.dispatchEvent(new Event('change', { bubbles: true }))
        await Promise.resolve()
      })
      expect(bufferReads).toBe(0)
      expect(importFontCalls).toBe(0)

      const validFontFile = new File(['ttf'], 'good.ttf', { type: 'font/ttf' })
      Object.defineProperty(fontInput, 'files', { configurable: true, value: [validFontFile] })
      await act(async () => {
        fontInput.dispatchEvent(new Event('change', { bubbles: true }))
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(importFontCalls).toBe(1)
      const statusText = container.querySelector('[role="status"]')?.textContent ?? ''
      expect(statusText).toBe(MESSAGES['zh-CN'].errReadOnlyWorkspace)

      const autoCard = createDefaultCard({
        id: 'c_auto_i18n',
        size: { preset: 'auto' },
        markdown: 'Test',
      })
      act(() => {
        setLocalePreference('en')
        root.render(
          <HomeView
            cards={[autoCard]}
            onCreateCustom={() => {}}
            onOpenCard={() => {}}
            onDuplicateCard={() => {}}
            onDeleteCard={() => {}}
            onOpenSettings={() => {}}
          />,
        )
      })
      expect(container.textContent).toContain('Long')
      expect(container.textContent).not.toContain('长图')

      act(() => {
        setLocalePreference('zh-TW')
        root.render(
          <HomeView
            cards={[autoCard]}
            onCreateCustom={() => {}}
            onOpenCard={() => {}}
            onDuplicateCard={() => {}}
            onDeleteCard={() => {}}
            onOpenSettings={() => {}}
          />,
        )
      })
      expect(container.textContent).toContain('長圖')

      act(() => {
        setLocalePreference('en')
        root.render(
          <EditorInspector
            tab="text"
            card={autoCard}
            settings={DEFAULT_SETTINGS}
            activeBrand={DEFAULT_BRAND}
            resolvedFootnote={resolveCardFootnote(autoCard, DEFAULT_BRAND, '扫码查看')}
            customThemes={[]}
            customFonts={[]}
            canvas={resolveCardCanvas(autoCard.size)}
            exportDims={{ width: 360, height: null }}
            pageCount={1}
            activePageIndex={0}
            activePageOverflow={false}
            commit={() => {}}
            onAddImages={() => {}}
            onSplitOverflowPage={() => {}}
            onUpdateSettings={async () => {}}
          />,
        )
      })
      const roleToggle = container.querySelector<HTMLButtonElement>('button[aria-expanded]')!
      act(() => {
        roleToggle.click()
      })
      const titleFontSelect = container.querySelector<HTMLSelectElement>(
        '[data-fc-role-font="titleFontOverride"]',
      )!
      expect(titleFontSelect.textContent).toContain('LXGW WenKai')

      const toasts: Array<{ text: string; ok?: boolean }> = []
      const imgBrand = { ...DEFAULT_BRAND, avatarMode: 'image' as const }
      act(() => {
        setLocalePreference('zh-CN')
        root.render(
          <EditorInspector
            tab="el"
            card={autoCard}
            settings={DEFAULT_SETTINGS}
            activeBrand={imgBrand}
            resolvedFootnote={resolveCardFootnote(autoCard, imgBrand, '扫码查看')}
            customThemes={[]}
            customFonts={[]}
            canvas={resolveCardCanvas(autoCard.size)}
            exportDims={{ width: 360, height: null }}
            pageCount={1}
            activePageIndex={0}
            activePageOverflow={false}
            commit={() => {}}
            onAddImages={() => {}}
            onSplitOverflowPage={() => {}}
            onUpdateSettings={async () => {}}
            onShowToast={(text, ok) => toasts.push({ text, ok })}
          />,
        )
      })
      const elAvatarInput = container.querySelector<HTMLInputElement>('input[accept="image/*"]')!
      const svgFile = new File(['<svg/>'], 'bad.svg', { type: 'image/svg+xml' })
      Object.defineProperty(elAvatarInput, 'files', { configurable: true, value: [svgFile] })
      await act(async () => {
        elAvatarInput.dispatchEvent(new Event('change', { bubbles: true }))
        await Promise.resolve()
      })
      expect(toasts).toEqual([{ text: MESSAGES['zh-CN'].imgInvalidNotice, ok: false }])
    } finally {
      globalThis.fetch = origFetch
      cardApi.importFont = origImportFont
      act(() => {
        root.unmount()
      })
      setLocalePreference('zh-CN')
      container.remove()
    }
  })

  it('clamps tall/large export canvas bounds and aborts stalled Google Font fetches after 4000ms', async () => {
    const origImage = globalThis.Image
    const origCreateElement = document.createElement.bind(document)
    const origFetch = globalThis.fetch
    class InstantSvgImage {
      decoding = 'sync'
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      set src(_v: string) {
        queueMicrotask(() => this.onload?.())
      }
    }
    globalThis.Image = InstantSvgImage as unknown as typeof Image
    const fakeCtx = {
      imageSmoothingEnabled: false,
      imageSmoothingQuality: 'low',
      fillStyle: '',
      fillRect: () => {},
      scale: () => {},
      drawImage: () => {},
    }
    document.createElement = ((tag: string, options?: ElementCreationOptions) => {
      const el = origCreateElement(tag, options)
      if (tag.toLowerCase() === 'canvas') {
        const canvas = el as HTMLCanvasElement
        canvas.getContext = (() => fakeCtx) as unknown as typeof canvas.getContext
        canvas.toBlob = ((cb: BlobCallback) => {
          cb(new Blob(['ok'], { type: 'image/png' }))
        }) as unknown as typeof canvas.toBlob
      }
      return el
    }) as typeof document.createElement

    const tallEl = origCreateElement('div')
    Object.defineProperty(tallEl, 'offsetWidth', { configurable: true, value: 360 })
    Object.defineProperty(tallEl, 'offsetHeight', { configurable: true, value: 7000 })
    tallEl.textContent = 'tall card'

    const styleEl = origCreateElement('style')
    styleEl.textContent =
      "@font-face { font-family: 'StallTestFont'; src: url('https://fonts.gstatic.com/s/stall/v1/test.woff2'); }"
    document.head.appendChild(styleEl)

    try {
      const tallRes = await rasterizeCardElement(tallEl, 1, {
        format: 'png',
        scale: 3,
        logicalWidth: 360,
        outputWidth: 1080,
        exportContext: { fontCss: '' },
      })
      expect(tallRes.height).toBeLessThanOrEqual(16384)
      expect(tallRes.width).toBeLessThanOrEqual(16384)
      expect(tallRes.width * tallRes.height).toBeLessThanOrEqual(48_000_000)

      const hugeRes = await rasterizeCardElement(tallEl, 1, {
        format: 'png',
        scale: 3,
        logicalWidth: 360,
        outputWidth: 10000,
        outputHeight: 10000,
        exportContext: { fontCss: '' },
      })
      expect(hugeRes.width * hugeRes.height).toBeLessThanOrEqual(48_000_000)

      const fontNode = origCreateElement('div')
      fontNode.style.fontFamily = "'StallTestFont', sans-serif"
      fontNode.textContent = '测试字体超时'
      let sawSignalAborted = false
      globalThis.fetch = ((_url: RequestInfo | URL, init?: RequestInit) =>
        new Promise((_res, rej) => {
          init?.signal?.addEventListener('abort', () => {
            sawSignalAborted = true
            const err = new Error('aborted')
            err.name = 'AbortError'
            rej(err)
          })
        })) as typeof fetch

      vi.useFakeTimers()
      const ctxPromise = prepareExportContext([fontNode])
      await vi.advanceTimersByTimeAsync(4100)
      const ctx = await ctxPromise
      expect(sawSignalAborted).toBe(true)
      expect(ctx.fontCss).toBe('')

      const callerCtrl = new AbortController()
      const abortPromise = prepareExportContext([fontNode], undefined, callerCtrl.signal)
      const caught = abortPromise.then(
        () => null,
        (err: unknown) => err,
      )
      await vi.advanceTimersByTimeAsync(100)
      callerCtrl.abort()
      const err = await caught
      expect(err).toBeInstanceOf(Error)
      expect((err as Error).name).toBe('AbortError')
    } finally {
      vi.useRealTimers()
      styleEl.remove()
      globalThis.Image = origImage
      globalThis.fetch = origFetch
      document.createElement = origCreateElement
    }
  })

  it('retries failed font stylesheet and cleans broken link on error', async () => {
    const targetKey =
      'https://cdn.jsdelivr.net/npm/@chinese-fonts/yozai@3.0.0/dist/Yozai-Regular/result.css'
    const container = document.createElement('div')
    document.body.appendChild(container)
    const fontStub = stubExternalFontSheets({ mode: 'manual' })
    let dynRoot: ReturnType<typeof createRoot> | null = null
    let dynReactRef: typeof import('react') | null = null
    try {
      vi.resetModules()
      const dynReact = await import('react')
      dynReactRef = dynReact
      const dynReactDom = await import('react-dom/client')
      const dynHooks = await import('../src/client/dom-hooks.ts')
      dynRoot = dynReactDom.createRoot(container)
      function FontLoaderProbe({ pair }: { readonly pair: string }) {
        dynHooks.useFontPairLoader(pair, [], [])
        return dynReact.createElement('div')
      }
      await dynReact.act(async () => {
        dynRoot!.render(dynReact.createElement(FontLoaderProbe, { pair: 'kaishu' }))
        await Promise.resolve()
      })
      const firstTargets = fontStub.appendedLinks.filter((l) => l.dataset.fcFont === targetKey)
      expect(firstTargets).toHaveLength(1)
      let removedBroken = false
      const firstLink = firstTargets[0]!
      const origRemove = firstLink.remove.bind(firstLink)
      firstLink.remove = () => {
        removedBroken = true
        origRemove()
      }
      firstLink.onerror?.(new Event('error'))
      expect(removedBroken).toBe(true)
      expect(
        document.head.querySelector(`link[data-fc-font=${JSON.stringify(targetKey)}]`),
      ).toBeNull()
      await dynReact.act(async () => {
        dynRoot!.render(dynReact.createElement(FontLoaderProbe, { key: 'retry', pair: 'kaishu' }))
        await Promise.resolve()
      })
      expect(fontStub.appendedLinks.filter((l) => l.dataset.fcFont === targetKey)).toHaveLength(2)
    } finally {
      for (const l of fontStub.appendedLinks) l.onerror?.(new Event('error'))
      fontStub.restore()
      if (dynRoot && dynReactRef) {
        dynReactRef.act(() => {
          dynRoot!.unmount()
        })
      }
      container.remove()
    }
  })

  it('strictly clamps rasterizeCardElement pixel count to 48_000_000 and falls back on mid-session READ_ONLY_WORKSPACE upload error', async () => {
    const origImage = globalThis.Image
    const origCreateElement = document.createElement.bind(document)
    const origReader = globalThis.FileReader
    const origUpload = cardApi.uploadAsset
    class ValidImage {
      naturalWidth = 64
      naturalHeight = 64
      decoding = 'sync'
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      set src(_v: string) {
        queueMicrotask(() => this.onload?.())
      }
    }
    class FakePngReader {
      result = 'data:image/png;base64,iVBORw0KGgo='
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      readAsDataURL() {
        queueMicrotask(() => this.onload?.())
      }
    }
    try {
      globalThis.Image = ValidImage as unknown as typeof Image
      globalThis.FileReader = FakePngReader as unknown as typeof FileReader
      document.createElement = ((tag: string, options?: ElementCreationOptions) => {
        const el = origCreateElement(tag, options)
        if (tag.toLowerCase() === 'canvas') {
          const canvas = el as HTMLCanvasElement
          canvas.getContext = (() => ({
            imageSmoothingEnabled: true,
            imageSmoothingQuality: 'high',
            fillStyle: '',
            fillRect: () => {},
            scale: () => {},
            drawImage: () => {},
          })) as unknown as typeof canvas.getContext
          canvas.toBlob = ((cb: BlobCallback) => {
            cb(new Blob(['png'], { type: 'image/png' }))
          }) as unknown as typeof canvas.toBlob
        }
        return el
      }) as typeof document.createElement

      const tallEl = origCreateElement('div')
      Object.defineProperty(tallEl, 'offsetWidth', { configurable: true, value: 3007 })
      Object.defineProperty(tallEl, 'offsetHeight', { configurable: true, value: 15995 })
      const edgeRes = await rasterizeCardElement(tallEl, 1, {
        format: 'png',
        scale: 1,
        logicalWidth: 3007,
        outputWidth: 3007,
        outputHeight: 15995,
        exportContext: { fontCss: '' },
      })
      expect(edgeRes.width * edgeRes.height).toBeLessThanOrEqual(48_000_000)

      const file = new File(['png'], 'ok.png', { type: 'image/png' })
      cardApi.uploadAsset = async () => {
        throw new Error('READ_ONLY_WORKSPACE')
      }
      expect(await processAndUploadImage(file, { maxEdge: 1800, readOnly: false })).toBe(
        'data:image/png;base64,iVBORw0KGgo=',
      )
      cardApi.uploadAsset = async () => {
        throw new Error('HTTP 413')
      }
      expect(await processAndUploadImage(file, { maxEdge: 1800, readOnly: false })).toBe('')
    } finally {
      globalThis.Image = origImage
      globalThis.FileReader = origReader
      document.createElement = origCreateElement
      cardApi.uploadAsset = origUpload
    }
  })

  it('strips illegal XML 1.0 control characters before SVG foreignObject embedding while preserving newlines', async () => {
    const origImage = globalThis.Image
    const origCreateElement = document.createElement.bind(document)
    try {
      let capturedSvgSrc = ''
      class SvgCaptureImage {
        decoding = 'sync'
        onload: (() => void) | null = null
        onerror: (() => void) | null = null
        set src(v: string) {
          capturedSvgSrc = v
          queueMicrotask(() => this.onload?.())
        }
      }
      globalThis.Image = SvgCaptureImage as unknown as typeof Image
      document.createElement = ((tag: string, options?: ElementCreationOptions) => {
        const el = origCreateElement(tag, options)
        if (tag.toLowerCase() === 'canvas') {
          const canvas = el as HTMLCanvasElement
          canvas.getContext = (() => ({
            imageSmoothingEnabled: true,
            imageSmoothingQuality: 'high',
            fillStyle: '',
            fillRect: () => {},
            scale: () => {},
            drawImage: () => {},
          })) as unknown as typeof canvas.getContext
          canvas.toBlob = ((cb: BlobCallback) => {
            cb(new Blob(['png'], { type: 'image/png' }))
          }) as unknown as typeof canvas.toBlob
        }
        return el
      }) as typeof document.createElement
      const badControlEl = origCreateElement('div')
      badControlEl.textContent = 'A\u0008B\u000BC\u001B\nD'
      await rasterizeCardElement(badControlEl, 1, {
        format: 'png',
        scale: 1,
        logicalWidth: 360,
        outputWidth: 360,
        outputHeight: 480,
        exportContext: { fontCss: '' },
      })
      const decodedSvg = decodeURIComponent(
        capturedSvgSrc.replace('data:image/svg+xml;charset=utf-8,', ''),
      )
      expect(decodedSvg).toContain('ABC\nD')
      expect(decodedSvg).not.toMatch(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/)
    } finally {
      globalThis.Image = origImage
      document.createElement = origCreateElement
    }
  })

  it('parses quoted CSS font-family names containing commas in prepareExportContext', async () => {
    const origFetch = globalThis.fetch
    const origGetComputedStyle = globalThis.getComputedStyle
    try {
      globalThis.fetch = (async () =>
        new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 })) as typeof fetch
      const quotedFontEl = document.createElement('div')
      globalThis.getComputedStyle = (() =>
        ({ fontFamily: "'Foo, Bar', serif" }) as CSSStyleDeclaration) as typeof getComputedStyle
      const ctx = await prepareExportContext(
        [quotedFontEl],
        [
          {
            id: 'cf_comma',
            family: 'Foo, Bar',
            fileName: 'foo-bar.woff2',
            format: 'woff2',
            sizeBytes: 4,
            addedAt: '2026-01-01T00:00:00.000Z',
          },
        ],
      )
      expect(ctx.fontCss).toContain("font-family: 'Foo, Bar'")
    } finally {
      globalThis.fetch = origFetch
      globalThis.getComputedStyle = origGetComputedStyle
    }
  })

  it('prefixes Windows reserved filename stems in buildExportFileName', () => {
    expect(buildExportFileName('CON', 1, 'zip')).toBe('_CON.zip')
    expect(buildExportFileName('CON', 1, 'png')).toBe('_CON-01.png')
    expect(buildExportFileName('nul.txt', 2, 'zip')).toBe('_nul.txt.zip')
    expect(buildExportFileName('COM1', 3, 'webp')).toBe('_COM1-03.webp')
    expect(buildExportFileName('CONSOLE', 1, 'zip')).toBe('CONSOLE.zip')
  })

  it('injects deduped pinned LXGW WenKai 1.7 stylesheet links with CORS and inlines relative subset woff2 while rejecting traversal', async () => {
    const base = 'https://cdn.jsdelivr.net/npm/lxgw-wenkai-webfont@1.7.0/'
    const regUrl = `${base}lxgwwenkai-regular.css`
    const boldUrl = `${base}lxgwwenkai-bold.css`
    const container = document.createElement('div')
    document.body.appendChild(container)
    const origFetch = globalThis.fetch
    const origSheetsDesc = Object.getOwnPropertyDescriptor(Document.prototype, 'styleSheets')
    const fontStub = stubExternalFontSheets({ mode: 'load' })
    let dynRoot: ReturnType<typeof createRoot> | null = null
    let dynReactRef: typeof import('react') | null = null
    try {
      vi.resetModules()
      const dynReact = await import('react')
      dynReactRef = dynReact
      const dynReactDom = await import('react-dom/client')
      const dynHooks = await import('../src/client/dom-hooks.ts')
      const dynExporter = await import('../src/client/studio/exporter.ts')
      dynRoot = dynReactDom.createRoot(container)
      function Loader({ pair }: { readonly pair: string }) {
        dynHooks.useFontPairLoader(pair, ['wenkai'], [])
        return dynReact.createElement('div')
      }
      await dynReact.act(async () => {
        dynRoot!.render(dynReact.createElement(Loader, { pair: 'wenkai' }))
        await Promise.resolve()
      })
      await dynReact.act(async () => {
        dynRoot!.render(dynReact.createElement(Loader, { pair: 'kaishu' }))
        await Promise.resolve()
      })
      const regLinks = fontStub.appendedLinks.filter((l) => l.href === regUrl)
      const boldLinks = fontStub.appendedLinks.filter((l) => l.href === boldUrl)
      expect(regLinks).toHaveLength(1)
      expect(boldLinks).toHaveLength(1)
      expect(regLinks[0]!.crossOrigin).toBe('anonymous')
      expect(boldLinks[0]!.crossOrigin).toBe('anonymous')
      expect(regLinks[0]!.referrerPolicy).toBe('no-referrer')
      expect(boldLinks[0]!.referrerPolicy).toBe('no-referrer')

      const fakeRule = (src: string, weight: string, range: string) => ({
        type: CSSRule.FONT_FACE_RULE,
        cssText: `@font-face { font-family: 'LXGW WenKai'; font-weight: ${weight}; src: url('${src}') format('woff2'); unicode-range: ${range}; }`,
        style: {
          getPropertyValue: (k: string) =>
            k === 'font-family'
              ? "'LXGW WenKai'"
              : k === 'font-weight'
                ? weight
                : k === 'font-style'
                  ? 'normal'
                  : k === 'unicode-range'
                    ? range
                    : k === 'src'
                      ? `url('${src}') format('woff2')`
                      : '',
        },
      })
      const fakeSheet = {
        href: regUrl,
        cssRules: [
          fakeRule('./files/lxgwwenkai-regular-subset-shu.woff2', '400', 'U+8f93'),
          fakeRule('../../other-pkg/files/evil.woff2', '400', 'U+8f93'),
          fakeRule('https://evil.example.com/a.woff2', '400', 'U+8f93'),
        ],
      }
      Object.defineProperty(document, 'styleSheets', {
        configurable: true,
        get: () => [fakeSheet],
      })
      const fetchedUrls: string[] = []
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        fetchedUrls.push(String(input))
        return new Response(new Uint8Array([119, 79, 70, 50]), { status: 200 })
      }) as typeof globalThis.fetch
      const node = document.createElement('div')
      node.style.fontFamily = "'LXGW WenKai', 'Noto Serif SC', serif"
      node.textContent = '输'
      const ctx = await dynExporter.prepareExportContext([node])
      expect(fetchedUrls).toEqual([`${base}files/lxgwwenkai-regular-subset-shu.woff2`])
      expect(ctx.fontCss).toContain("font-family: 'LXGW WenKai'")
      expect(ctx.fontCss).toContain('data:font/woff2;base64,')
    } finally {
      fontStub.restore()
      globalThis.fetch = origFetch
      if (origSheetsDesc) {
        Object.defineProperty(document, 'styleSheets', origSheetsDesc)
      } else {
        delete (document as { styleSheets?: unknown }).styleSheets
      }
      if (dynRoot && dynReactRef) {
        dynReactRef.act(() => {
          dynRoot!.unmount()
        })
      }
      container.remove()
    }
  })

  it('deduplicates shared Google Font families, embeds Zhuque Fangsong with parens while blocking unpinned CDN paths, and swaps useSmoothFontPair atomically', async () => {
    const serifKey = 'gf:Noto+Serif+SC:wght@400;700'
    const zqfsSheetUrl =
      'https://cdn.jsdelivr.net/npm/@chinese-fonts/zqfs@3.0.0/dist/ZhuqueFangsong-Regular/result.css'
    const container = document.createElement('div')
    document.body.appendChild(container)
    const origFetch = globalThis.fetch
    const origSheetsDesc = Object.getOwnPropertyDescriptor(Document.prototype, 'styleSheets')
    const origFontsDesc = Object.getOwnPropertyDescriptor(Document.prototype, 'fonts')
    const fontStub = stubExternalFontSheets({ mode: 'load' })
    let dynRoot: ReturnType<typeof createRoot> | null = null
    let dynReactRef: typeof import('react') | null = null

    try {
      vi.resetModules()
      const dynReact = await import('react')
      dynReactRef = dynReact
      const dynReactDom = await import('react-dom/client')
      const dynHooks = await import('../src/client/dom-hooks.ts')
      const dynExporter = await import('../src/client/studio/exporter.ts')
      dynRoot = dynReactDom.createRoot(container)
      function PairLoader({ pair }: { readonly pair: string }) {
        dynHooks.useFontPairLoader(pair, [], [])
        return dynReact.createElement('div')
      }
      for (const pair of ['wenkai', 'songya', 'fangsong', 'kaishu']) {
        await dynReact.act(async () => {
          dynRoot!.render(dynReact.createElement(PairLoader, { pair }))
          await Promise.resolve()
        })
      }
      expect(fontStub.appendedLinks.filter((l) => l.dataset.fcFont === serifKey)).toHaveLength(1)

      const fakeRule = (family: string, src: string, range: string) => ({
        type: CSSRule.FONT_FACE_RULE,
        cssText: `@font-face { font-family: '${family}'; font-weight: 400; src: local("${family}"), url("${src}") format("woff2"); unicode-range: ${range}; }`,
        style: {
          getPropertyValue: (k: string) =>
            k === 'font-family'
              ? `"${family}"`
              : k === 'font-weight'
                ? '400'
                : k === 'font-style'
                  ? 'normal'
                  : k === 'unicode-range'
                    ? range
                    : k === 'src'
                      ? `local("${family}"), url("${src}") format("woff2")`
                      : '',
        },
      })
      Object.defineProperty(document, 'styleSheets', {
        configurable: true,
        get: () => [
          {
            href: zqfsSheetUrl,
            cssRules: [
              fakeRule('Zhuque Fangsong (technical preview)', './abc123.woff2', 'U+65B9'),
              fakeRule(
                'Zhuque Fangsong (technical preview)',
                '../../other-pkg/files/evil.woff2',
                'U+65B9',
              ),
              fakeRule(
                'Zhuque Fangsong (technical preview)',
                'https://cdn.jsdelivr.net/npm/@chinese-fonts/dyh@9.9.9/dist/SmileySans-Oblique/evil.woff2',
                'U+65B9',
              ),
              fakeRule(
                'Zhuque Fangsong (technical preview)',
                'https://cdn.jsdelivr.net/npm/@chinese-fonts/dyh@3.0.0/dist/SmileySans-Oblique/nested/evil.woff2',
                'U+65B9',
              ),
              fakeRule(
                'Zhuque Fangsong (technical preview)',
                'https://cdn.jsdelivr.net/npm/@chinese-fonts/dyh@3.0.0/dist/SmileySans-Oblique/?x=1',
                'U+65B9',
              ),
              fakeRule(
                'Zhuque Fangsong (technical preview)',
                'https://cdn.jsdelivr.net/npm/@chinese-fonts/dyh@3.0.0/dist/SmileySans-Oblique/result.css',
                'U+65B9',
              ),
              fakeRule(
                'Zhuque Fangsong (technical preview)',
                'https://cdn.jsdelivr.net/npm/@chinese-fonts/dyh@3.0.0/dist/SmileySans-Oblique/abc.woff2?v=1',
                'U+65B9',
              ),
              fakeRule(
                'Zhuque Fangsong (technical preview)',
                'https://cdn.jsdelivr.net/npm/@chinese-fonts/dyh@3.0.0/dist/SmileySans-Oblique/%2e%2e%2fevil.woff2',
                'U+65B9',
              ),
            ],
          },
        ],
      })
      const fetchedUrls: string[] = []
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        fetchedUrls.push(String(input))
        return new Response(new Uint8Array([119, 79, 70, 50]), { status: 200 })
      }) as typeof globalThis.fetch
      const node = document.createElement('div')
      node.style.fontFamily = "'Zhuque Fangsong (technical preview)', 'Noto Serif SC', serif"
      node.textContent = '方'
      const ctx = await dynExporter.prepareExportContext([node])
      expect(fetchedUrls).toEqual([
        'https://cdn.jsdelivr.net/npm/@chinese-fonts/zqfs@3.0.0/dist/ZhuqueFangsong-Regular/abc123.woff2',
      ])
      expect(ctx.fontCss).toContain("font-family: 'Zhuque Fangsong (technical preview)'")

      let latestShown = ''
      let latestLoading: string | null = null
      function SmoothProbe({ target }: { readonly target: string }) {
        const [shown, loading] = dynHooks.useSmoothFontPair(target, '方寸')
        latestShown = shown
        latestLoading = loading
        return dynReact.createElement('div')
      }
      await dynReact.act(async () => {
        dynRoot!.render(dynReact.createElement(SmoothProbe, { target: 'wenkai' }))
        await Promise.resolve()
      })
      await dynReact.act(async () => {
        dynRoot!.render(dynReact.createElement(SmoothProbe, { target: 'deyi' }))
        await Promise.resolve()
      })
      expect(latestShown).toBe('deyi')
      expect(latestLoading).toBeNull()

      const pendingResolvers: Array<() => void> = []
      Object.defineProperty(document, 'fonts', {
        configurable: true,
        value: {
          load: () =>
            new Promise<FontFace[]>((resolve) => {
              pendingResolvers.push(() => resolve([]))
            }),
          check: () => false,
        },
      })
      await dynReact.act(async () => {
        dynRoot!.render(dynReact.createElement(SmoothProbe, { key: 'gated', target: 'wenkai' }))
        await Promise.resolve()
      })
      await dynReact.act(async () => {
        dynRoot!.render(dynReact.createElement(SmoothProbe, { key: 'gated', target: 'fangsong' }))
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(latestShown).toBe('wenkai')
      expect(latestLoading).toBe('fangsong')
      expect(pendingResolvers.length).toBeGreaterThan(0)

      await dynReact.act(async () => {
        for (const r of pendingResolvers.splice(0)) r()
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(latestShown).toBe('fangsong')
      expect(latestLoading).toBeNull()

      await dynReact.act(async () => {
        dynRoot!.render(dynReact.createElement(SmoothProbe, { key: 'gated', target: 'xinzhisong' }))
        await Promise.resolve()
        await Promise.resolve()
      })
      const staleResolvers = pendingResolvers.splice(0)
      await dynReact.act(async () => {
        dynRoot!.render(dynReact.createElement(SmoothProbe, { key: 'gated', target: 'kaishu' }))
        await Promise.resolve()
        await Promise.resolve()
      })
      await dynReact.act(async () => {
        for (const r of staleResolvers) r()
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(latestShown).toBe('fangsong')
      expect(latestLoading).toBe('kaishu')

      await dynReact.act(async () => {
        for (const r of pendingResolvers.splice(0)) r()
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(latestShown).toBe('kaishu')
      expect(latestLoading).toBeNull()
    } finally {
      fontStub.restore()
      globalThis.fetch = origFetch
      if (origSheetsDesc) {
        Object.defineProperty(document, 'styleSheets', origSheetsDesc)
      } else {
        delete (document as { styleSheets?: unknown }).styleSheets
      }
      if (origFontsDesc) {
        Object.defineProperty(document, 'fonts', origFontsDesc)
      } else {
        delete (document as { fonts?: unknown }).fonts
      }
      if (dynRoot && dynReactRef) {
        dynReactRef.act(() => {
          dynRoot!.unmount()
        })
      }
      container.remove()
    }
  })

  it('loads override and auxiliary fonts on page 1 and waits for pending font sheets in prepareExportContext', async () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    let dynRoot: ReturnType<typeof createRoot> | null = null
    let dynReactRef: typeof import('react') | null = null
    const origAppend = document.head.appendChild.bind(document.head)
    const origSheetsDesc = Object.getOwnPropertyDescriptor(Document.prototype, 'styleSheets')
    const appendedLinks: HTMLLinkElement[] = []
    document.head.appendChild = ((node: Node) => {
      if (node instanceof HTMLLinkElement && node.dataset.fcFont) {
        appendedLinks.push(node)
        return node
      }
      return origAppend(node)
    }) as typeof document.head.appendChild

    try {
      vi.resetModules()
      const dynReact = await import('react')
      dynReactRef = dynReact
      const dynReactDom = await import('react-dom/client')
      const dynLocale = await import('../src/client/i18n.ts')
      const dynFontLoader = await import('../src/client/studio/font-loader.ts')
      const dynEditor = await import('../src/client/studio/EditorView.tsx')
      const dynExporter = await import('../src/client/studio/exporter.ts')
      dynLocale.setLocalePreference('zh-CN')

      const multiFontCard = createDefaultCard({
        id: 'c_w3_f02',
        typography: { ...DEFAULT_TYPOGRAPHY, fontPair: 'heijian', titleFontOverride: 'newsreader' },
        elements: {
          showFooter: true,
          signature: true,
          footnote: { avatarMode: 'text', avatarText: '印' },
        },
        content: {
          pages: [
            { id: 'p_1', title: '第一页', markdown: '纯文本页', images: [] },
            {
              id: 'p_2',
              title: '第二页',
              markdown: '第二页补充正文',
              images: [],
            },
          ],
        },
      })
      dynRoot = dynReactDom.createRoot(container)
      dynReact.act(() => {
        dynRoot!.render(
          dynReact.createElement(dynEditor.EditorView, {
            initialCard: multiFontCard,
            settings: DEFAULT_SETTINGS,
            customThemes: [],
            customFonts: [],
            dark: false,
            readOnly: true,
            onBackHome: () => {},
            onPersistCard: async () => ({ ok: true, readOnly: true }),
            onUpdateSettings: async () => {},
          }),
        )
      })
      const keys = appendedLinks.map((l) => l.dataset.fcFont ?? '')
      expect(keys.some((k) => k.includes('Newsreader'))).toBe(true)
      expect(keys.some((k) => k.includes('Noto+Sans+SC'))).toBe(true)
      expect(keys.some((k) => k.includes('Noto+Serif+SC'))).toBe(true)

      let sheetReady = false
      Object.defineProperty(document, 'styleSheets', {
        configurable: true,
        get: () =>
          sheetReady
            ? [
                {
                  href: null,
                  cssRules: [
                    {
                      type: CSSRule.FONT_FACE_RULE,
                      cssText:
                        "@font-face { font-family: 'ColdWaitFont'; src: url(data:font/woff2;base64,AAAA); }",
                    },
                  ],
                },
              ]
            : [],
      })

      let resolvedCtx = false
      const probe = document.createElement('div')
      probe.style.fontFamily = "'ColdWaitFont', sans-serif"
      probe.textContent = '冷切换'
      const ctxPromise = dynExporter.prepareExportContext([probe]).then((ctx) => {
        resolvedCtx = true
        return ctx
      })
      await Promise.resolve()
      expect(resolvedCtx).toBe(false)

      sheetReady = true
      for (const l of appendedLinks) l.onload?.(new Event('load'))
      const ctx = await ctxPromise
      expect(resolvedCtx).toBe(true)
      expect(ctx.fontCss).toContain('ColdWaitFont')

      await dynFontLoader.waitForPendingFontSheets(10)
      await waitForPendingFontSheets(10)
    } finally {
      for (const l of appendedLinks) l.onerror?.(new Event('error'))
      document.head.appendChild = origAppend
      if (origSheetsDesc) {
        Object.defineProperty(document, 'styleSheets', origSheetsDesc)
      } else {
        delete (document as { styleSheets?: unknown }).styleSheets
      }
      if (dynRoot && dynReactRef) {
        dynReactRef.act(() => {
          dynRoot!.unmount()
        })
      }
      container.remove()
    }
  })

  it('prevents lone surrogates on CardRenderer/export and threads workspaceDir to rendered assets and inlineImgSources', async () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    const origImage = globalThis.Image
    const origFetch = globalThis.fetch
    const origGetContext = HTMLCanvasElement.prototype.getContext
    const origToBlob = HTMLCanvasElement.prototype.toBlob
    const capturedSvgUrls: string[] = []
    const fetchedUrls: string[] = []

    try {
      const wsPath = '/tmp/ws alpha'
      const avatarAsset = '/api/card-studio/assets/ava1.png'
      const bgAsset = '/api/card-studio/assets/bg1.png'
      const itemAsset = '/api/card-studio/assets/item1.png'

      const emojiCard = createDefaultCard({
        id: 'c_unit2_emoji_ws',
        title: 'Emoji & Workspace',
        elements: {
          signature: true,
          showFooter: true,
          footnote: { avatarMode: 'text', avatarText: 'A🎉' },
        },
        overrides: {
          background: { type: 'image', dataUrl: bgAsset, blur: 6, dim: 0.4 },
        },
        content: {
          pages: [
            {
              id: 'p_1',
              title: 'Emoji & Workspace',
              markdown: '正文',
              images: [{ id: 'img_1', src: itemAsset, alt: 'p' }],
            },
          ],
        },
      })

      act(() => {
        root.render(<CardRenderer card={emojiCard} workspaceDir={wsPath} editable={false} />)
      })
      expect(container.textContent).toContain('A🎉')
      expect(container.textContent).not.toContain('\uD83C\u0000')
      const imgs = [...container.querySelectorAll('img')]
      const expectedQ = `?workspace=${encodeURIComponent(wsPath)}`
      expect(imgs.map((el) => el.getAttribute('src'))).toEqual([
        `${bgAsset}${expectedQ}`,
        `${itemAsset}${expectedQ}`,
      ])

      const avatarImgCard = createDefaultCard({
        id: 'c_unit2_ava_img',
        elements: {
          signature: true,
          showFooter: true,
          footnote: { avatarMode: 'image', avatarImage: avatarAsset },
        },
      })
      act(() => {
        root.render(<CardRenderer card={avatarImgCard} workspaceDir={wsPath} editable={false} />)
      })
      expect(container.querySelector('img')?.getAttribute('src')).toBe(`${avatarAsset}${expectedQ}`)

      act(() => {
        root.render(
          <HomeView
            cards={[emojiCard]}
            workspaceDir={wsPath}
            onCreateCustom={() => {}}
            onOpenCard={() => {}}
            onDuplicateCard={() => {}}
            onDeleteCard={() => {}}
            onOpenSettings={() => {}}
          />,
        )
      })
      const homeImgs = [...container.querySelectorAll('img')]
      expect(homeImgs.some((el) => el.getAttribute('src') === `${bgAsset}${expectedQ}`)).toBe(true)

      class CaptureSvgImage {
        decoding = ''
        onload: (() => void) | null = null
        onerror: (() => void) | null = null
        set src(v: string) {
          capturedSvgUrls.push(v)
          queueMicrotask(() => this.onload?.())
        }
      }
      globalThis.Image = CaptureSvgImage as unknown as typeof Image
      HTMLCanvasElement.prototype.getContext = (() => ({
        imageSmoothingEnabled: true,
        imageSmoothingQuality: 'high',
        fillStyle: '',
        fillRect() {},
        scale() {},
        drawImage() {},
      })) as unknown as typeof HTMLCanvasElement.prototype.getContext
      HTMLCanvasElement.prototype.toBlob = (cb: BlobCallback) => {
        cb(new Blob(['PNG'], { type: 'image/png' }))
      }
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        fetchedUrls.push(String(input))
        return new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), {
          status: 200,
          headers: { 'content-type': 'image/png' },
        })
      }) as typeof globalThis.fetch

      expect(scrubInvalidSurrogates('ok\uD83Cend')).toBe('ok\uFFFDend')
      expect(scrubInvalidSurrogates('ok🎉end')).toBe('ok🎉end')

      const probe = document.createElement('div')
      probe.textContent = 'bad\uD83Csurrogate'
      const bareImg = document.createElement('img')
      bareImg.setAttribute('src', '/api/card-studio/assets/inline1.png')
      probe.appendChild(bareImg)

      const pageOut = await rasterizeCardElement(probe, 1, {
        format: 'png',
        scale: 1,
        workspaceDir: wsPath,
        exportContext: { fontCss: '' },
      })
      expect(pageOut.blob.size).toBeGreaterThan(0)
      expect(fetchedUrls).toEqual([`/api/card-studio/assets/inline1.png${expectedQ}`])
      expect(capturedSvgUrls).toHaveLength(1)
      const decodedSvg = decodeURIComponent(
        capturedSvgUrls[0]!.replace('data:image/svg+xml;charset=utf-8,', ''),
      )
      expect(decodedSvg).toContain('bad\uFFFDsurrogate')
    } finally {
      globalThis.Image = origImage
      globalThis.fetch = origFetch
      HTMLCanvasElement.prototype.getContext = origGetContext
      HTMLCanvasElement.prototype.toBlob = origToBlob
      act(() => {
        root.unmount()
      })
      container.remove()
    }
  })

  it('replaces re-imported custom font faces and CSS cache and self-evicts stalled font sheets', async () => {
    const origFontFace = globalThis.FontFace
    const origDocumentFonts = Object.getOwnPropertyDescriptor(document, 'fonts')
    const origFetch = globalThis.fetch
    const origAppend = document.head.appendChild.bind(document.head)
    const addedFaces: string[] = []
    const deletedFaces: string[] = []
    const appendedLinks: HTMLLinkElement[] = []

    try {
      class TrackFontFace {
        readonly family: string
        constructor(family: string) {
          this.family = family
        }
        load() {
          return Promise.resolve(this)
        }
      }
      globalThis.FontFace = TrackFontFace as unknown as typeof FontFace
      Object.defineProperty(document, 'fonts', {
        configurable: true,
        value: {
          add: (ff: { readonly family: string }) => {
            addedFaces.push(ff.family)
          },
          delete: (ff: { readonly family: string }) => {
            deletedFaces.push(ff.family)
            return true
          },
        },
      })

      const entryV1 = {
        id: 'font_reimport_id',
        family: 'AlphaFamily',
        fileName: 'font_reimport_id.woff2',
        format: 'woff2' as const,
        sizeBytes: 8,
        addedAt: '2026-01-01T00:00:00.000Z',
      }
      ensureCustomFontFaces([entryV1])
      await Promise.resolve()
      expect(addedFaces).toEqual(["'AlphaFamily'"])
      deletedFaces.length = 0

      const entryV2 = { ...entryV1, family: 'BetaFamily' }
      ensureCustomFontFaces([entryV2])
      await Promise.resolve()
      expect(deletedFaces).toEqual(["'AlphaFamily'"])
      expect(addedFaces).toEqual(["'AlphaFamily'", "'BetaFamily'"])

      ensureCustomFontFaces([])
      expect(deletedFaces).toEqual(["'AlphaFamily'", "'BetaFamily'"])

      const fontFetches: string[] = []
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        fontFetches.push(String(input))
        return new Response(new Uint8Array([119, 79, 70, 50, 1, 2]), { status: 200 })
      }) as typeof globalThis.fetch

      const css1 = await collectCustomFontCss([entryV1], new Set(['alphafamily']))
      expect(css1[0]).toContain("font-family: 'AlphaFamily'")
      const css2 = await collectCustomFontCss([entryV2], new Set(['betafamily']))
      expect(css2[0]).toContain("font-family: 'BetaFamily'")

      const capEntries = Array.from({ length: 9 }, (_, idx) => ({
        id: `font_cap_${idx}`,
        family: `CapFont${idx}`,
        fileName: `cap_${idx}.woff2`,
        format: 'woff2' as const,
        sizeBytes: 6,
        addedAt: '2026-01-01T00:00:00.000Z',
      }))
      const capFamilies = new Set(capEntries.map((f) => f.family.toLowerCase()))
      fontFetches.length = 0
      await collectCustomFontCss(capEntries, capFamilies)
      expect(fontFetches).toHaveLength(9)
      fontFetches.length = 0
      await collectCustomFontCss([capEntries[8]!], capFamilies)
      expect(fontFetches).toHaveLength(0)
      await collectCustomFontCss([capEntries[0]!], capFamilies)
      expect(fontFetches).toHaveLength(1)

      let removedStalled = false
      document.head.appendChild = (<T extends Node>(node: T): T => {
        if (node instanceof HTMLLinkElement && node.dataset.fcFont) {
          const origRm = node.remove.bind(node)
          node.remove = () => {
            removedStalled = true
            origRm()
          }
          appendedLinks.push(node)
          return node
        }
        return origAppend(node)
      }) as typeof document.head.appendChild

      const stalledKey = 'unit2-stalled-sheet'
      const sheetPromise = ensureSheet(stalledKey, 'https://example.com/stalled.css', 25)
      const stalledLink = appendedLinks.find((l) => l.dataset.fcFont === stalledKey)
      expect(stalledLink).toBeDefined()
      expect(removedStalled).toBe(false)
      const ok = await sheetPromise
      expect(ok).toBe(false)
      expect(removedStalled).toBe(true)
      expect(stalledLink?.onload).toBeNull()
      expect(stalledLink?.onerror).toBeNull()

      document.head.appendChild = (() => {
        throw new Error('append blocked')
      }) as typeof document.head.appendChild
      const syncFailOk = await ensureSheet(
        'unit2-throw-sheet',
        'https://example.com/throw.css',
        250,
      )
      expect(syncFailOk).toBe(false)

      const t0 = Date.now()
      await waitForPendingFontSheets(2500)
      expect(Date.now() - t0).toBeLessThan(200)
    } finally {
      for (const l of appendedLinks) l.remove()
      document.head.appendChild = origAppend
      globalThis.FontFace = origFontFace
      globalThis.fetch = origFetch
      if (origDocumentFonts) {
        Object.defineProperty(document, 'fonts', origDocumentFonts)
      } else {
        Reflect.deleteProperty(document, 'fonts')
      }
    }
  })

  it('extracts richBody CSS rules for SVG export and embeds title-only custom heading fonts', async () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    const origImage = globalThis.Image
    const origGetContext = HTMLCanvasElement.prototype.getContext
    const origToBlob = HTMLCanvasElement.prototype.toBlob
    const styleEl = document.createElement('style')
    const capturedSvgs: string[] = []

    try {
      setLocalePreference('zh-CN')
      const parityRichCard = createDefaultCard({
        id: 'c_u3_rich_parity',
        template: 'qa',
        title: '',
        markdown: [
          'Q: 为什么统一单轨渲染？',
          '',
          'A: 包含 **粗体**、*斜体*、~~删除~~、==高亮== 与 [链接](https://example.com)',
          '',
          '- [ ] 未完成任务',
          '- [x] 已完成任务',
          '',
          '***',
        ].join('\n'),
      })
      act(() => {
        root.render(<CardRenderer card={parityRichCard} editable={false} />)
      })

      const studioCssSource = readExpandedStudioCss()
      const extracted = extractClassCssRules(
        studioCssSource.replaceAll('.richBody', `.${studioCss.richBody}`),
        studioCss.richBody,
      )
      expect(extracted).toContain(`.${studioCss.richBody}`)
      expect(extracted).toContain('[data-fc-block="qa"]')
      expect(extracted).toContain('[data-checked="true"]')
      expect(extracted).not.toContain('[data-fc-card-title]::selection')
      expect(extracted).not.toContain('[data-fc-stage-drop]')

      styleEl.textContent = `.unrelated{color:red}.${studioCss.richBody}{display:flex;& [data-qa-role="q"]::before{content:var(--qa-q,"问")}}`
      document.head.appendChild(styleEl)
      expect(collectCardExportCss()).toContain(`.${studioCss.richBody}`)

      class CaptureImg {
        decoding = ''
        onload: (() => void) | null = null
        onerror: (() => void) | null = null
        set src(v: string) {
          capturedSvgs.push(v)
          queueMicrotask(() => this.onload?.())
        }
      }
      globalThis.Image = CaptureImg as unknown as typeof Image
      HTMLCanvasElement.prototype.getContext = (() => ({
        imageSmoothingEnabled: true,
        imageSmoothingQuality: 'high',
        fillStyle: '',
        fillRect() {},
        scale() {},
        drawImage() {},
      })) as unknown as typeof HTMLCanvasElement.prototype.getContext
      HTMLCanvasElement.prototype.toBlob = (cb: BlobCallback) => {
        cb(new Blob(['PNG'], { type: 'image/png' }))
      }
      const cardRootEl = container.querySelector<HTMLElement>('[data-fc-card]')!
      const titlelessHeadingCard = createDefaultCard({
        id: 'c_u3_tf_font',
        title: '',
        markdown: '## 无标题页小标题',
        typography: {
          ...DEFAULT_TYPOGRAPHY,
          titleFontOverride: 'cf_title_only',
        },
      })
      const origFetch = globalThis.fetch
      const fetchedUrls: string[] = []
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : String(input)
        fetchedUrls.push(url)
        return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 })
      }) as typeof fetch
      try {
        await rasterizeCardElement(cardRootEl, 1, { format: 'png', scale: 1 })
        expect(capturedSvgs).toHaveLength(1)
        const svgOut = decodeURIComponent(capturedSvgs[0]!)
        expect(svgOut).toContain('*, *::before, *::after { box-sizing: border-box; }')
        expect(svgOut).toContain(`.${studioCss.richBody}`)
        expect(svgOut).toContain('[data-qa-role="q"]::before')
        expect(svgOut).not.toContain('.unrelated')

        const titleOnlyFont = {
          id: 'cf_title_only',
          family: 'TitleOnlyCustom',
          fileName: 'title-only.woff2',
          format: 'woff2' as const,
          sizeBytes: 4,
          addedAt: '2026-01-01T00:00:00.000Z',
        }
        act(() => {
          root.render(
            <CardRenderer
              card={titlelessHeadingCard}
              customFonts={[titleOnlyFont]}
              editable={false}
            />,
          )
        })
        const tfCardEl = container.querySelector<HTMLElement>('[data-fc-card="c_u3_tf_font"]')!
        expect(tfCardEl.querySelector('[data-fc-card-title]')).toBeNull()
        await rasterizeCardElement(tfCardEl, 1, {
          format: 'png',
          scale: 1,
          customFonts: [titleOnlyFont],
        })
        expect(fetchedUrls.some((u) => u.includes('title-only.woff2'))).toBe(true)
        expect(decodeURIComponent(capturedSvgs[1]!)).toContain("font-family: 'TitleOnlyCustom'")
      } finally {
        globalThis.fetch = origFetch
      }
    } finally {
      styleEl.remove()
      globalThis.Image = origImage
      HTMLCanvasElement.prototype.getContext = origGetContext
      HTMLCanvasElement.prototype.toBlob = origToBlob
      act(() => {
        root.unmount()
      })
      container.remove()
    }
  })

  it('R4-P1-01: rasterizeCardElement preserves isotropic scale and exact dimensions on wide custom banners', async () => {
    const origImage = globalThis.Image
    const origCreateElement = document.createElement.bind(document)
    const scaleCalls: Array<readonly [number, number]> = []

    class InstantSvgImage {
      decoding = 'sync'
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      set src(_v: string) {
        queueMicrotask(() => this.onload?.())
      }
    }

    globalThis.Image = InstantSvgImage as unknown as typeof Image
    document.createElement = ((tag: string, options?: ElementCreationOptions) => {
      const el = origCreateElement(tag, options)
      if (tag.toLowerCase() === 'canvas') {
        const canvas = el as HTMLCanvasElement
        canvas.getContext = (() => ({
          imageSmoothingEnabled: true,
          imageSmoothingQuality: 'high',
          fillStyle: '',
          fillRect: () => {},
          scale: (sx: number, sy: number) => {
            scaleCalls.push([sx, sy])
          },
          drawImage: () => {},
        })) as unknown as typeof canvas.getContext
        canvas.toBlob = ((cb: BlobCallback) => {
          cb(new Blob(['png'], { type: 'image/png' }))
        }) as unknown as typeof canvas.toBlob
      }
      return el
    }) as typeof document.createElement

    const container = origCreateElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    try {
      for (const spec of [
        { width: 1584, height: 396 },
        { width: 2400, height: 400 },
      ]) {
        const bannerCard = createDefaultCard({
          id: `c_wide_${spec.width}`,
          size: { preset: 'custom', customWidth: spec.width, customHeight: spec.height },
          title: 'Banner',
          markdown: 'Wide custom banner export',
        })
        const canvas = resolveCardCanvas(bannerCard.size)
        act(() => {
          root.render(<CardRenderer card={bannerCard} editable={false} />)
        })
        const cardEl = container.querySelector<HTMLElement>(`[data-fc-card="${bannerCard.id}"]`)!
        Object.defineProperty(cardEl, 'offsetWidth', {
          configurable: true,
          value: canvas.logicalWidth,
        })
        Object.defineProperty(cardEl, 'offsetHeight', {
          configurable: true,
          value: canvas.logicalHeight!,
        })

        const beforeCount = scaleCalls.length
        const result = await rasterizeCardElement(cardEl, 1, {
          format: 'png',
          scale: 3,
          logicalWidth: canvas.logicalWidth,
          outputWidth: canvas.targetWidth,
          outputHeight: canvas.targetHeight!,
          exportContext: { fontCss: '' },
        })
        expect(result.width).toBe(spec.width)
        expect(result.height).toBe(spec.height)
        expect(scaleCalls).toHaveLength(beforeCount + 1)
        const [sx, sy] = scaleCalls.at(-1)!
        expect(Math.abs(sx - sy)).toBeLessThan(0.01)
      }
    } finally {
      globalThis.Image = origImage
      document.createElement = origCreateElement
      act(() => {
        root.unmount()
      })
      container.remove()
    }
  })
})
