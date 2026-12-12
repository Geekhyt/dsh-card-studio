import { act, StrictMode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { cardApi } from '../src/client/api-client.ts'
import { setLocalePreference } from '../src/client/i18n.ts'
import { CardRenderer } from '../src/client/studio/CardRenderer.tsx'
import { EditorExportModal } from '../src/client/studio/EditorExportModal.tsx'
import { EditorInspector } from '../src/client/studio/EditorInspector.tsx'
import { EditorView } from '../src/client/studio/EditorView.tsx'
import { buildExportFileName } from '../src/client/studio/exporter.ts'
import {
  buildRichBodyDom,
  insertPlainTextAsRichBlocks,
  matchRichFormatShortcut,
  serializeRichBodyToMarkdown,
  splitRichBodyAtCaret,
} from '../src/client/studio/rich-editor.ts'
import { runSettingsUpdate, StudioApp } from '../src/client/studio/StudioApp.tsx'
import { ActionErrorBanner, AvatarControls } from '../src/client/studio/ui-kit.tsx'
import { resolveCardCanvas } from '../src/shared/constants.ts'
import { MESSAGES } from '../src/shared/i18n.ts'
import { parseMarkdownBlocks } from '../src/shared/markdown.ts'
import {
  type CardDocument,
  createDefaultCard,
  DEFAULT_BRAND,
  DEFAULT_SETTINGS,
  DEFAULT_TYPOGRAPHY,
  MAX_CARD_PAGES,
  resolveCardFootnote,
  splitCardPageOnOverflow,
  splitMarkdownByExplicitBreaks,
  type UserSettings,
} from '../src/shared/schema.ts'
import { flush, mockFetch, mount, setupDomHarness, stubHostBridge } from './helpers/dom-harness.ts'

describe('EditorView multi-page dock, gallery, undo/redo, autosave, shortcuts, zoom, and layout', () => {
  setupDomHarness()

  it('supports independent multi-page add, duplicate, delete, gallery actions, and caret split in EditorView', () => {
    const { container, root } = mount()
    const initialCard = createDefaultCard({
      title: '封面标题',
      size: { preset: '3:4' },
      markdown: '第一页正文',
    })

    act(() => {
      root.render(
        <EditorView
          initialCard={initialCard}
          settings={DEFAULT_SETTINGS}
          customThemes={[]}
          customFonts={[]}
          readOnly={true}
          dark={false}
          onBackHome={() => {}}
          onPersistCard={async () => ({ ok: true, readOnly: true })}
          onUpdateSettings={async () => {}}
        />,
      )
    })

    const addPageBtn = container.querySelector<HTMLButtonElement>('[data-fc-add-page]')
    expect(addPageBtn).not.toBeNull()
    expect(container.querySelector('[data-fc-del-page]')).toBeNull()

    act(() => {
      addPageBtn?.click()
    })
    expect(container.querySelector('[data-fc-card]')?.getAttribute('data-page')).toBe('2')
    expect(container.querySelector('[data-fc-del-page]')).not.toBeNull()
    expect(container.querySelector('[data-fc-dup-page]')).not.toBeNull()

    const page2Title = container.querySelector<HTMLElement>('[data-fc-card-title]')
    expect(page2Title).not.toBeNull()
    act(() => {
      if (page2Title) {
        page2Title.textContent = '第二页独立标题'
        page2Title.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
      }
    })

    act(() => {
      container.querySelector<HTMLButtonElement>('[data-fc-footer-prev]')?.click()
    })
    expect(container.querySelector('[data-fc-card]')?.getAttribute('data-page')).toBe('1')
    expect(container.querySelector('[data-fc-card-title]')?.textContent).toBe('封面标题')

    act(() => {
      container.querySelector<HTMLButtonElement>('[data-fc-footer-next]')?.click()
    })
    expect(container.querySelector('[data-fc-card-title]')?.textContent).toBe('第二页独立标题')

    act(() => {
      container.querySelector<HTMLButtonElement>('[data-fc-dup-page]')?.click()
    })
    expect(container.querySelector('[data-fc-card]')?.getAttribute('data-page')).toBe('3')
    expect(container.querySelector('[data-fc-card-title]')?.textContent).toBe('第二页独立标题')

    act(() => {
      container.querySelector<HTMLButtonElement>('[data-fc-gallery-toggle]')?.click()
    })
    expect(container.querySelectorAll('[data-fc-gallery-item]')).toHaveLength(3)
    expect(container.querySelector('[data-fc-gallery-add]')).not.toBeNull()

    act(() => {
      container.querySelector<HTMLButtonElement>('[data-fc-gallery-del="2"]')?.click()
    })
    expect(container.querySelectorAll('[data-fc-gallery-item]')).toHaveLength(2)

    const splitHost = document.createElement('div')
    document.body.appendChild(splitHost)
    buildRichBodyDom(splitHost, parseMarkdownBlocks('第一段内容\n\n第二段内容'), {
      pageBreakLabel: '分页符',
      template: 'article',
    })
    const firstP = splitHost.querySelector('p')!
    const sel = window.getSelection()!
    const rng = document.createRange()
    rng.selectNodeContents(firstP)
    rng.collapse(false)
    sel.removeAllRanges()
    sel.addRange(rng)
    const splitRes = splitRichBodyAtCaret(splitHost)
    expect(splitRes.beforeMarkdown).toBe('第一段内容')
    expect(splitRes.afterMarkdown).toBe('第二段内容')
    splitHost.remove()
  })

  it('supports delete-toast undo, cross-page undo jump, and disabled pageBreak at MAX_CARD_PAGES in EditorView', () => {
    const { container, root } = mount()
    const twoPageAutoCard = createDefaultCard({
      id: 'c_wave2_editor',
      size: { preset: 'auto' },
      content: {
        pages: [
          { id: 'p_1', title: '一页', markdown: '第一页', images: [] },
          { id: 'p_2', title: '二页', markdown: '第二页', images: [] },
        ],
      },
    })
    act(() => {
      root.render(
        <EditorView
          initialCard={twoPageAutoCard}
          settings={DEFAULT_SETTINGS}
          customThemes={[]}
          customFonts={[]}
          readOnly={true}
          dark={false}
          onBackHome={() => {}}
          onPersistCard={async () => ({ ok: true, readOnly: true })}
          onUpdateSettings={async () => {}}
        />,
      )
    })

    act(() => {
      container.querySelector<HTMLButtonElement>('[data-fc-gallery-toggle]')?.click()
    })
    const galleryItem = container.querySelector<HTMLElement>('[data-fc-gallery-item="2"]')!
    expect(galleryItem.getAttribute('role')).toBeNull()
    expect(galleryItem.getAttribute('tabindex')).toBeNull()
    expect(galleryItem.querySelector('[role="button"] button')).toBeNull()
    const galleryBox = galleryItem.firstElementChild as HTMLElement
    expect(galleryBox.style.height).not.toBe('auto')
    const jumpBtn = galleryItem.querySelector<HTMLButtonElement>('[data-fc-gallery-jump="2"]')!
    expect(jumpBtn).not.toBeNull()

    act(() => {
      jumpBtn.click()
    })
    expect(container.querySelectorAll('[data-fc-gallery-item]')).toHaveLength(0)
    expect(container.querySelector('[data-fc-card]')?.getAttribute('data-page')).toBe('2')

    act(() => {
      container.querySelector<HTMLButtonElement>('[data-fc-del-page]')?.click()
    })
    expect(container.querySelector('[data-fc-card]')?.getAttribute('data-page')).toBe('1')
    const toastUndoBtn = container.querySelector<HTMLButtonElement>('[data-fc-toast-undo]')!
    expect(toastUndoBtn).not.toBeNull()
    act(() => {
      toastUndoBtn.click()
    })
    expect(container.querySelector('[data-fc-card]')?.getAttribute('data-page')).toBe('2')
    expect(container.querySelector('[data-fc-toast-undo]')).toBeNull()

    const maxPagesCard = createDefaultCard({
      id: 'c_max_pages',
      content: {
        pages: Array.from({ length: MAX_CARD_PAGES }, (_, idx) => ({
          id: `p_${idx + 1}`,
          title: `页 ${idx + 1}`,
          markdown: `内容 ${idx + 1}`,
          images: [],
        })),
      },
    })
    act(() => {
      root.render(
        <EditorView
          key="max"
          initialCard={maxPagesCard}
          settings={DEFAULT_SETTINGS}
          customThemes={[]}
          customFonts={[]}
          readOnly={true}
          dark={false}
          onBackHome={() => {}}
          onPersistCard={async () => ({ ok: true, readOnly: true })}
          onUpdateSettings={async () => {}}
        />,
      )
    })
    const breakBtn = container.querySelector<HTMLButtonElement>('[data-fc-fmt="pageBreak"]')!
    expect(breakBtn.disabled).toBe(true)
  })

  it('syncs inspector state, QR warnings, vertical guards, highlight edit retention, and export modal behavior', () => {
    const { container, root } = mount()
    setLocalePreference('zh-CN')
    const qrWarnCard = createDefaultCard({
      id: 'c_wave3_insp',
      theme: 'guose/zhusha',
      typography: {
        ...DEFAULT_TYPOGRAPHY,
        letterSpacing: 0.04,
        direction: 'vertical',
      },
      overrides: { highlightColor: '#F472B6' },
      elements: {
        signature: true,
        timestamp: 'off',
        pageNumber: 'off',
        qrcode: 'a'.repeat(214),
        cornerMark: null,
        showTitle: true,
        showFooter: true,
        imagePosition: 'bottom',
        imageGap: 'medium',
        imageRadius: 'medium',
        footnote: { avatarMode: 'image', avatarImage: '' },
      },
      markdown: '正文',
    })

    let latestCard = qrWarnCard
    const renderInsp = (tab: 'el' | 'bg' | 'text' | 'layout') => {
      act(() => {
        root.render(
          <EditorInspector
            tab={tab}
            card={latestCard}
            settings={DEFAULT_SETTINGS}
            activeBrand={DEFAULT_BRAND}
            resolvedFootnote={resolveCardFootnote(latestCard, DEFAULT_BRAND, '扫码')}
            customThemes={[]}
            customFonts={[]}
            canvas={resolveCardCanvas(latestCard.size)}
            exportDims={{ width: 1080, height: 1440 }}
            pageCount={1}
            activePageIndex={0}
            activePageOverflow={false}
            commit={(updater) => {
              latestCard = updater(latestCard)
            }}
            onAddImages={() => {}}
            onSplitOverflowPage={() => {}}
            onUpdateSettings={async () => {}}
          />,
        )
      })
    }

    renderInsp('el')
    expect(container.querySelector('[data-fc-qr-warn]')).not.toBeNull()

    renderInsp('bg')
    const hexEl = container.querySelector<HTMLInputElement>('[data-fc-hex-input]')!
    expect(hexEl.value).toBe('#C8452D')
    expect(container.querySelector('[data-fc-clear-bg]')).toBeNull()

    latestCard = {
      ...latestCard,
      overrides: {
        ...latestCard.overrides,
        background: {
          type: 'image',
          dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
          blur: 6,
          dim: 0.4,
        },
      },
    }
    renderInsp('bg')
    expect(container.querySelector('[data-fc-clear-bg]')).not.toBeNull()
    latestCard = { ...latestCard, overrides: { highlightColor: '#F472B6' } }

    renderInsp('text')
    expect(container.textContent).toContain('4%')
    const alignRadios = container.querySelectorAll<HTMLButtonElement>(
      '[role="tablist"][aria-label="对齐方式"] [role="tab"]',
    )
    expect(alignRadios.length).toBe(4)
    expect([...alignRadios].every((b) => b.disabled)).toBe(true)

    const resetBtn = [...container.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('重置文字参数'),
    )!
    act(() => {
      resetBtn.click()
    })
    expect(latestCard.overrides?.highlightColor).toBe('#F472B6')
    expect(latestCard.typography.direction).toBe('horizontal')

    const nineImages = Array.from({ length: 9 }, (_, i) => ({
      id: `img_${i}`,
      src: 'data:image/png;base64,iVBORw0KGgo=',
    }))
    latestCard = {
      ...latestCard,
      content: {
        ...latestCard.content,
        pages: [{ id: 'p_1', title: '图', markdown: '正文', images: nineImages }],
      },
    }
    renderInsp('layout')
    const fileInput = container.querySelector<HTMLInputElement>(
      '[data-fc-img-dropzone] input[type="file"]',
    )!
    expect(fileInput.disabled).toBe(true)

    act(() => {
      root.render(<CardRenderer card={latestCard} editable={false} />)
    })
    expect(container.querySelector('[data-fc-avatar-placeholder]')).toBeNull()
    expect(container.querySelector('[data-fc-footnote]')).not.toBeNull()
    act(() => {
      root.render(<CardRenderer card={latestCard} editable={true} />)
    })
    expect(container.querySelector('[data-fc-avatar-placeholder]')).not.toBeNull()

    const retriedModes: Array<{ mode: string; scale?: number }> = []
    act(() => {
      root.render(
        <EditorExportModal
          open={true}
          dark={false}
          pageCount={3}
          currentPageNum={2}
          isCustomSize={false}
          exportDims={{ width: 1080, height: null }}
          measuredHeightPx={2140}
          exportScope="all"
          lastExportMode="workspace"
          exportFmt="png"
          exportScale={3}
          exporting={false}
          exportToast=""
          exportError="Write failed"
          lastExportPath={null}
          onClose={() => {}}
          onChangeFmt={() => {}}
          onChangeScale={() => {}}
          onRunExport={(mode, scaleOverride) => retriedModes.push({ mode, scale: scaleOverride })}
        />,
      )
    })
    expect(container.querySelector('[data-fc-export-scope="all"]')).not.toBeNull()
    expect(container.querySelector('[data-fc-export-scope="current"]')).not.toBeNull()
    expect(container.textContent).toContain('1080 × 2140')
    const retryBtn = [...container.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('重试导出'),
    )!
    act(() => {
      retryBtn.click()
    })
    expect(retriedModes).toEqual([{ mode: 'workspace', scale: undefined }])

    act(() => {
      root.render(
        <EditorExportModal
          open={true}
          dark={false}
          pageCount={1}
          isCustomSize={true}
          exportDims={{ width: 1200, height: 1600 }}
          lastExportMode="download"
          exportFmt="png"
          exportScale={3}
          exporting={false}
          exportToast=""
          exportError="Failed"
          lastExportPath={null}
          onClose={() => {}}
          onChangeFmt={() => {}}
          onChangeScale={() => {}}
          onRunExport={() => {}}
        />,
      )
    })
    expect(container.textContent).not.toContain('1 倍率')

    const twoPageCard = createDefaultCard({
      id: 'c_wave3_modal_keys',
      content: {
        pages: [
          { id: 'p_1', title: '第一页', markdown: '第一页正文', images: [] },
          { id: 'p_2', title: '第二页', markdown: '第二页正文', images: [] },
        ],
      },
    })
    act(() => {
      root.render(
        <EditorView
          initialCard={twoPageCard}
          settings={DEFAULT_SETTINGS}
          customThemes={[]}
          customFonts={[]}
          readOnly={true}
          dark={false}
          onBackHome={() => {}}
          onPersistCard={async () => ({ ok: true, readOnly: true })}
          onUpdateSettings={async () => {}}
        />,
      )
    })
    const richBody = container.querySelector<HTMLElement>('[data-fc-rich-body]')!
    act(() => {
      richBody.focus()
    })
    expect(container.querySelector('[data-fc-format-bar]')?.getAttribute('data-fc-editing')).toBe(
      'true',
    )
    act(() => {
      container.querySelector<HTMLButtonElement>('[data-fc-tab="text"]')?.click()
    })
    const pinkSwatch = container.querySelector<HTMLButtonElement>('[data-fc-hl-color="pink"]')!
    act(() => {
      pinkSwatch.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
      pinkSwatch.click()
    })
    expect(container.querySelector('[data-fc-format-bar]')?.getAttribute('data-fc-editing')).toBe(
      'true',
    )

    act(() => {
      container.querySelector<HTMLButtonElement>('[data-fc-open-export]')?.click()
    })
    expect(container.querySelector('[role="dialog"]')).not.toBeNull()
    act(() => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }),
      )
    })
    expect(container.querySelector('[data-fc-card]')?.getAttribute('data-page')).toBe('1')
  })

  it('handles mid-paragraph paste split, unblurred split, back-save error, settings race, qa page2, and custom size drafts', async () => {
    const scratch = document.createElement('div')
    document.body.appendChild(scratch)
    const sel = window.getSelection()!
    const { container, root, unmount } = mount()
    const origUpdateSettings = cardApi.updateSettings

    try {
      setLocalePreference('zh-CN')
      buildRichBodyDom(scratch, parseMarkdownBlocks('Hello world'), {
        pageBreakLabel: '分页符',
        template: 'article',
      })
      const pNode = scratch.querySelector('p')!.firstChild as Text
      const midRange = document.createRange()
      midRange.setStart(pNode, 6)
      midRange.collapse(true)
      sel.removeAllRanges()
      sel.addRange(midRange)
      expect(
        insertPlainTextAsRichBlocks(scratch, 'foo\n\nbar', {
          pageBreakLabel: '分页符',
          template: 'article',
        }),
      ).toBe(true)
      expect(serializeRichBodyToMarkdown(scratch)).toBe('Hello\n\nfoo\n\nbar\n\nworld')

      const widePortraitCard = createDefaultCard({
        id: 'c_wide_portrait',
        size: { preset: '16:9' },
        title: '横版主标题',
        markdown: '横版首行正文内容依然完整可见。',
        elements: { ...createDefaultCard().elements, imagePosition: 'top' },
        content: {
          pages: [
            {
              id: 'p_wp',
              title: '横版主标题',
              markdown: '横版首行正文内容依然完整可见。',
              images: [{ id: 'img_wp', src: 'data:image/png;base64,AAAA', alt: 'portrait' }],
            },
          ],
        },
      })
      act(() => {
        root.render(
          <CardRenderer card={widePortraitCard} editable={false} onTitleEdit={() => {}} />,
        )
      })
      const wideImgBox = container.querySelector<HTMLElement>('[data-fc-card-img="img_wp"]')!
      expect(wideImgBox.style.maxHeight).toBe('68px')
      expect(container.querySelector('[data-fc-card-title]')?.textContent).toBe('横版主标题')
      expect(container.querySelector('[data-fc-card-body]')?.textContent).toContain(
        '横版首行正文内容依然完整可见。',
      )

      const selKeepCard = createDefaultCard({
        id: 'c_sel_keep',
        markdown: '保留选中文字测试',
      })
      act(() => {
        root.render(
          <CardRenderer
            card={selKeepCard}
            editable={true}
            onTitleEdit={() => {}}
            onBodyEdit={() => {}}
          />,
        )
      })
      const selRich = container.querySelector<HTMLElement>('[data-fc-rich-body]')!
      const selText = selRich.querySelector('p')!.firstChild as Text
      const keepRange = document.createRange()
      keepRange.setStart(selText, 0)
      keepRange.setEnd(selText, 4)
      sel.removeAllRanges()
      sel.addRange(keepRange)
      act(() => {
        container
          .querySelector<HTMLElement>('[data-fc-card-body]')!
          .dispatchEvent(new MouseEvent('click', { bubbles: true, clientY: 9999 }))
      })
      expect(window.getSelection()?.isCollapsed).toBe(false)
      expect(window.getSelection()?.toString()).toBe('保留选中')

      const splitCard = createDefaultCard({
        id: 'c_unblurred_split',
        title: '旧标题',
        markdown: '第一段\n\n第二段',
      })
      let backCalled = 0
      let persistCalls = 0
      let persistShouldOk = false
      act(() => {
        root.render(
          <EditorView
            initialCard={splitCard}
            settings={DEFAULT_SETTINGS}
            customThemes={[]}
            customFonts={[]}
            readOnly={false}
            dark={false}
            onBackHome={() => {
              backCalled += 1
            }}
            onPersistCard={async () => {
              persistCalls += 1
              return { ok: persistShouldOk, readOnly: false }
            }}
            onUpdateSettings={async () => {}}
          />,
        )
      })
      const titleNode = container.querySelector<HTMLElement>('[data-fc-card-title]')!
      act(() => {
        titleNode.focus()
      })
      titleNode.textContent = '未失焦新标题'
      const pageBreakBtn = container.querySelector<HTMLButtonElement>('[data-fc-fmt="pageBreak"]')!
      act(() => {
        pageBreakBtn.click()
      })
      expect(container.querySelector('[data-fc-card]')?.getAttribute('data-page')).toBe('2')
      act(() => {
        container.querySelector<HTMLButtonElement>('[data-fc-footer-prev]')?.click()
      })
      expect(container.querySelector('[data-fc-card-title]')?.textContent).toBe('未失焦新标题')

      const backBtn = container.querySelector<HTMLButtonElement>('[aria-label="返回首页"]')!
      await act(async () => {
        backBtn.click()
        await Promise.resolve()
      })
      expect(persistCalls).toBe(1)
      expect(backCalled).toBe(0)
      expect(container.textContent).toContain('自动保存失败')

      persistShouldOk = true
      await act(async () => {
        backBtn.click()
        await Promise.resolve()
      })
      expect(persistCalls).toBe(2)
      expect(backCalled).toBe(1)

      const toastUndoCard = createDefaultCard({
        id: 'c_toast_undo_clear',
        content: {
          pages: [
            { id: 'p_1', title: '第一页', markdown: '第一页', images: [] },
            { id: 'p_2', title: '第二页', markdown: '第二页', images: [] },
          ],
        },
      })
      act(() => {
        root.render(
          <EditorView
            key="toast-undo-clear"
            initialCard={toastUndoCard}
            settings={DEFAULT_SETTINGS}
            customThemes={[]}
            customFonts={[]}
            readOnly={true}
            dark={false}
            onBackHome={() => {}}
            onPersistCard={async () => ({ ok: true, readOnly: true })}
            onUpdateSettings={async () => {}}
          />,
        )
      })
      act(() => {
        container.querySelector<HTMLButtonElement>('[data-fc-del-page]')?.click()
      })
      expect(container.querySelector('[data-fc-toast-undo]')).not.toBeNull()
      const nextSwatch = container.querySelectorAll<HTMLButtonElement>('[data-fc-theme-swatch]')[1]!
      const swatchClassBefore = nextSwatch.className
      act(() => {
        nextSwatch.click()
      })
      expect(nextSwatch.className).not.toBe(swatchClassBefore)
      expect(container.querySelector('[data-fc-toast-undo]')).toBeNull()

      const origRaf = globalThis.requestAnimationFrame
      const origCancelRaf = globalThis.cancelAnimationFrame
      const rafQueue = new Map<number, FrameRequestCallback>()
      let nextRafId = 1
      globalThis.requestAnimationFrame = (cb: FrameRequestCallback) => {
        const id = nextRafId++
        rafQueue.set(id, cb)
        return id
      }
      globalThis.cancelAnimationFrame = (id: number) => {
        rafQueue.delete(id)
      }
      try {
        const undoCard = createDefaultCard({
          id: 'c_undo_raf',
          title: 'Undo焦点',
          markdown: '初始正文',
        })
        act(() => {
          root.render(
            <EditorView
              key="undo-raf"
              initialCard={undoCard}
              settings={DEFAULT_SETTINGS}
              customThemes={[]}
              customFonts={[]}
              readOnly={true}
              dark={false}
              onBackHome={() => {}}
              onPersistCard={async () => ({ ok: true, readOnly: true })}
              onUpdateSettings={async () => {}}
            />,
          )
        })
        const undoRich = container.querySelector<HTMLElement>('[data-fc-rich-body]')!
        act(() => {
          undoRich.focus()
          undoRich.innerHTML = '<p data-fc-block="paragraph">第一版</p>'
          undoRich.dispatchEvent(new Event('input', { bubbles: true }))
        })
        act(() => {
          undoRich.innerHTML = '<p data-fc-block="paragraph">第二版</p>'
          undoRich.dispatchEvent(new Event('input', { bubbles: true }))
        })
        const undoBtn = container.querySelector<HTMLButtonElement>('[aria-label="撤销"]')!
        act(() => {
          undoBtn.click()
        })
        act(() => {
          undoBtn.click()
        })
        expect(rafQueue.size).toBe(1)
        const pendingCb = [...rafQueue.values()][0]!
        rafQueue.clear()
        act(() => {
          pendingCb(16)
        })
        expect(document.activeElement).toBe(undoRich)
        expect(undoRich.textContent).toBe('初始正文')
        expect(
          container.querySelector('[data-fc-format-bar]')?.getAttribute('data-fc-editing'),
        ).toBe('true')
      } finally {
        globalThis.requestAnimationFrame = origRaf
        globalThis.cancelAnimationFrame = origCancelRaf
      }

      const qaMulti = createDefaultCard({
        id: 'c_qa_p2',
        template: 'qa',
        content: {
          pages: [
            { id: 'p_1', title: '第一问', markdown: '第一答', images: [] },
            { id: 'p_2', title: '', markdown: '第二页问题\n\n第二页回答', images: [] },
          ],
        },
      })
      act(() => {
        root.render(
          <CardRenderer
            card={qaMulti}
            pageIndex={1}
            editable={true}
            onTitleEdit={() => {}}
            onBodyEdit={() => {}}
          />,
        )
      })
      expect(container.querySelectorAll('[data-fc-qa-q]')).toHaveLength(1)

      let currentSettings: UserSettings = { ...DEFAULT_SETTINGS, language: 'zh-CN' }
      let settingsErr = false
      const reqSeqRef = { current: 0 }
      let resolveFirst!: (val: { readonly ok: true; readonly settings: UserSettings }) => void
      let resolveSecond!: (val: { readonly ok: true; readonly settings: UserSettings }) => void
      const firstPromise = new Promise<{ readonly ok: true; readonly settings: UserSettings }>(
        (r) => {
          resolveFirst = r
        },
      )
      const secondPromise = new Promise<{ readonly ok: true; readonly settings: UserSettings }>(
        (r) => {
          resolveSecond = r
        },
      )
      let callNum = 0
      cardApi.updateSettings = () => {
        callNum += 1
        if (callNum === 1) return firstPromise
        if (callNum === 2) return secondPromise
        return Promise.reject(new Error('network fail'))
      }
      const p1 = runSettingsUpdate({
        reqSeqRef,
        patch: { defaultSize: '1:1' },
        migrateCards: false,
        ws: undefined,
        prevSettings: currentSettings,
        setSettings: (s) => {
          currentSettings = s
        },
        setError: (e) => {
          settingsErr = e
        },
      })
      const p2 = runSettingsUpdate({
        reqSeqRef,
        patch: { defaultSize: '9:16' },
        migrateCards: false,
        ws: undefined,
        prevSettings: currentSettings,
        setSettings: (s) => {
          currentSettings = s
        },
        setError: (e) => {
          settingsErr = e
        },
      })
      resolveFirst({ ok: true, settings: { ...currentSettings, defaultSize: '1:1' } })
      await p1
      expect(currentSettings.defaultSize).toBe('9:16')
      resolveSecond({ ok: true, settings: { ...currentSettings, defaultSize: '9:16' } })
      await p2
      expect(currentSettings.defaultSize).toBe('9:16')
      expect(settingsErr).toBe(false)

      await runSettingsUpdate({
        reqSeqRef,
        patch: { defaultSize: '16:9' },
        migrateCards: false,
        ws: undefined,
        prevSettings: currentSettings,
        setSettings: (s) => {
          currentSettings = s
        },
        setError: (e) => {
          settingsErr = e
        },
      })
      expect(currentSettings.defaultSize).toBe('9:16')
      expect(settingsErr).toBe(true)

      let customCard = createDefaultCard({
        id: 'c_custom_draft',
        size: { preset: 'custom', customWidth: 1080, customHeight: 1440 },
        surface: 'none',
        overrides: { highlightColor: '#FACC15' },
        markdown: '正文',
      })
      let savedCustomPayload = null as Partial<UserSettings> | null
      const renderCustomInsp = (tab: 'layout' | 'text') => {
        act(() => {
          root.render(
            <EditorInspector
              tab={tab}
              card={customCard}
              settings={DEFAULT_SETTINGS}
              activeBrand={DEFAULT_BRAND}
              resolvedFootnote={resolveCardFootnote(customCard, DEFAULT_BRAND, '扫码')}
              customThemes={[]}
              customFonts={[]}
              canvas={resolveCardCanvas(customCard.size)}
              exportDims={{
                width: customCard.size.customWidth ?? 1080,
                height: customCard.size.customHeight ?? 1440,
              }}
              pageCount={1}
              activePageIndex={0}
              activePageOverflow={false}
              commit={(updater) => {
                customCard = updater(customCard)
              }}
              onAddImages={() => {}}
              onSplitOverflowPage={() => {}}
              onUpdateSettings={async (patch) => {
                savedCustomPayload = patch
              }}
            />,
          )
        })
      }
      renderCustomInsp('layout')
      const radiusBtns = container.querySelectorAll<HTMLButtonElement>(
        '[role="tablist"][aria-label="圆角"] [role="tab"]',
      )
      expect(radiusBtns.length).toBe(3)
      expect([...radiusBtns].every((b) => b.disabled)).toBe(true)

      act(() => {
        container.querySelector<HTMLButtonElement>('[data-fc-custom-lock]')?.click()
      })
      const wInput = container.querySelector<HTMLInputElement>('[data-fc-custom-w]')!
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
      act(() => {
        setter.call(wInput, '240')
        wInput.dispatchEvent(new Event('input', { bubbles: true }))
      })
      expect(customCard.size.customWidth).toBe(1080)
      expect(customCard.size.customHeight).toBe(1440)
      act(() => {
        setter.call(wInput, '3600')
        wInput.dispatchEvent(new Event('input', { bubbles: true }))
      })
      act(() => {
        wInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      })
      expect(customCard.size.customWidth).toBe(3072)
      expect(customCard.size.customHeight).toBe(4096)

      renderCustomInsp('layout')
      const wInputSwap = container.querySelector<HTMLInputElement>('[data-fc-custom-w]')!
      act(() => {
        setter.call(wInputSwap, '1500')
        wInputSwap.dispatchEvent(new Event('input', { bubbles: true }))
      })
      act(() => {
        container.querySelector<HTMLButtonElement>('[data-fc-custom-swap]')?.click()
      })
      expect(customCard.size.customWidth).toBe(2000)
      expect(customCard.size.customHeight).toBe(1500)

      renderCustomInsp('layout')
      const hInputSave = container.querySelector<HTMLInputElement>('[data-fc-custom-h]')!
      act(() => {
        setter.call(hInputSave, '1200')
        hInputSave.dispatchEvent(new Event('input', { bubbles: true }))
      })
      act(() => {
        container.querySelector<HTMLButtonElement>('[data-fc-custom-save]')?.click()
      })
      expect(savedCustomPayload?.savedCustomSizes?.[0]?.label).toBe('1600×1200')

      renderCustomInsp('text')
      expect(
        container.querySelector('[data-fc-hl-color="yellow"]')?.getAttribute('aria-pressed'),
      ).toBe('true')
    } finally {
      unmount()
      cardApi.updateSettings = origUpdateSettings
      scratch.remove()
    }
  })

  it('switches brands in Editor footnote tab, clears footnote override losslessly, and reverts in one undo step', async () => {
    const { container, root } = mount()
    const twoBrands: UserSettings = {
      ...DEFAULT_SETTINGS,
      brands: [
        { ...DEFAULT_BRAND, id: 'b1', name: '主名片', author: '作者甲' },
        { ...DEFAULT_BRAND, id: 'b2', name: '专栏', author: '作者乙' },
      ],
      activeBrandId: 'b1',
    }
    const cardWithOverride: CardDocument = {
      ...createDefaultCard({ title: '品牌切换', markdown: '正文', brand: 'b1' }),
      elements: {
        ...createDefaultCard().elements,
        signature: true,
        footnote: { author: '临时署名' },
      },
    }
    let persisted: CardDocument | null = null
    setLocalePreference('zh-CN')
    act(() => {
      root.render(
        <EditorView
          initialCard={cardWithOverride}
          settings={DEFAULT_SETTINGS}
          customThemes={[]}
          customFonts={[]}
          readOnly={false}
          dark={false}
          onBackHome={() => {}}
          onPersistCard={async (c) => {
            persisted = c
            return { ok: true, readOnly: false }
          }}
          onUpdateSettings={async () => {}}
        />,
      )
    })
    act(() => {
      container.querySelector<HTMLElement>('[data-fc-tab="el"]')?.closest('button')?.click()
    })
    expect(container.querySelectorAll('[data-fc-editor-brand]').length).toBe(0)
    expect(container.querySelector('[role="tablist"][aria-label="头像形状"]')).not.toBeNull()
    expect(container.querySelector('[role="tablist"][aria-label="avatar-shape"]')).toBeNull()

    act(() => {
      root.render(
        <EditorView
          initialCard={cardWithOverride}
          settings={twoBrands}
          customThemes={[]}
          customFonts={[]}
          readOnly={false}
          dark={false}
          onBackHome={() => {}}
          onPersistCard={async (c) => {
            persisted = c
            return { ok: true, readOnly: false }
          }}
          onUpdateSettings={async () => {}}
        />,
      )
    })
    const b1Btn = container.querySelector<HTMLButtonElement>('[data-fc-editor-brand="b1"]')
    const b2Btn = container.querySelector<HTMLButtonElement>('[data-fc-editor-brand="b2"]')
    expect(b1Btn?.getAttribute('aria-pressed')).toBe('true')
    expect(b2Btn?.textContent).toBe('专栏')
    expect(b2Btn?.title).toBe('专栏 (作者乙)')
    expect(container.querySelector<HTMLInputElement>('[data-fc-footnote-author]')?.value).toBe(
      '临时署名',
    )

    act(() => {
      b2Btn?.click()
    })
    expect(b2Btn?.getAttribute('aria-pressed')).toBe('true')
    expect(container.querySelector<HTMLInputElement>('[data-fc-footnote-author]')?.value).toBe(
      '作者乙',
    )

    const undoBtn = container.querySelector<HTMLButtonElement>('button[aria-label="撤销"]')!
    expect(undoBtn.disabled).toBe(false)

    act(() => {
      b2Btn?.click()
    })
    act(() => {
      undoBtn.click()
    })
    expect(b1Btn?.getAttribute('aria-pressed')).toBe('true')
    expect(container.querySelector<HTMLInputElement>('[data-fc-footnote-author]')?.value).toBe(
      '临时署名',
    )
    expect(undoBtn.disabled).toBe(true)

    act(() => {
      b2Btn?.click()
    })
    await act(async () => {
      container.querySelector<HTMLButtonElement>('button[aria-label="返回首页"]')?.click()
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(persisted).not.toBeNull()
    expect((persisted as unknown as CardDocument).brand).toBe('b2')
    expect('footnote' in (persisted as unknown as CardDocument).elements).toBe(false)
    expect(persisted).toEqual(JSON.parse(JSON.stringify(persisted)))
  })

  it('omits overrides key on applyThemeId, keeps single undo step on title Enter, and prevents blur on footer undo/redo mousedown', () => {
    setLocalePreference('zh-CN')
    const { container, root } = mount()
    const baseCard = createDefaultCard({ id: 'c_f05', title: '原标题', markdown: '第一段' })
    let latestCard = baseCard
    act(() => {
      root.render(
        <EditorInspector
          tab="bg"
          card={baseCard}
          settings={DEFAULT_SETTINGS}
          activeBrand={DEFAULT_BRAND}
          resolvedFootnote={resolveCardFootnote(baseCard, DEFAULT_BRAND, '扫码查看')}
          customThemes={[]}
          customFonts={[]}
          canvas={resolveCardCanvas(baseCard.size)}
          exportDims={{ width: 1080, height: 1440 }}
          pageCount={1}
          activePageIndex={0}
          activePageOverflow={false}
          commit={(updater) => {
            latestCard = updater(latestCard)
          }}
          onAddImages={() => {}}
          onSplitOverflowPage={() => {}}
          onUpdateSettings={async () => {}}
        />,
      )
    })
    const themeBtn = container.querySelector<HTMLButtonElement>(
      '[data-fc-theme-swatch="tianguang/chenwu"]',
    )!
    act(() => {
      themeBtn.click()
    })
    expect(Object.hasOwn(latestCard, 'overrides')).toBe(false)
    expect(latestCard).toStrictEqual(JSON.parse(JSON.stringify(latestCard)))

    act(() => {
      root.render(
        <EditorView
          initialCard={baseCard}
          settings={DEFAULT_SETTINGS}
          customThemes={[]}
          customFonts={[]}
          readOnly={false}
          dark={false}
          onBackHome={() => {}}
          onPersistCard={async () => ({ ok: true, readOnly: false })}
          onUpdateSettings={async () => {}}
        />,
      )
    })
    const titleBox = container.querySelector<HTMLElement>('[data-fc-card-title]')!
    act(() => {
      titleBox.focus()
      titleBox.textContent = '回车新标题'
      titleBox.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
      )
    })
    expect(container.querySelector<HTMLElement>('[data-fc-card-title]')?.textContent).toBe(
      '回车新标题',
    )

    const undoBtn = container.querySelector<HTMLButtonElement>('button[aria-label="撤销"]')!
    const undoDown = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    undoBtn.dispatchEvent(undoDown)
    expect(undoDown.defaultPrevented).toBe(true)

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true }))
    })
    expect(container.querySelector<HTMLElement>('[data-fc-card-title]')?.textContent).toBe('原标题')

    const redoBtn = container.querySelector<HTMLButtonElement>('button[aria-label="重做"]')!
    const redoDown = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    redoBtn.dispatchEvent(redoDown)
    expect(redoDown.defaultPrevented).toBe(true)
  })

  it('supports collapsible and left/right dockable inspector with single export CTA, gallery zoom sync, and unified SVG icons', () => {
    setLocalePreference('zh-CN')
    localStorage.removeItem('dsh-card:insp')
    const { container, root, unmount } = mount()
    const imgSrc =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
    const card = createDefaultCard({
      id: 'c_ux_upgrade',
      title: '面板与图标测试',
      size: { preset: 'custom', customWidth: 1080, customHeight: 1440 },
      content: {
        markdown: '第一页正文',
        images: [
          { id: 'img_u1', src: imgSrc, alt: 'a' },
          { id: 'img_u2', src: imgSrc, alt: 'b' },
        ],
        pages: [
          {
            id: 'p_1',
            title: '第一页',
            markdown: '第一页正文',
            images: [
              { id: 'img_u1', src: imgSrc, alt: 'a' },
              { id: 'img_u2', src: imgSrc, alt: 'b' },
            ],
          },
          { id: 'p_2', title: '第二页', markdown: '第二页正文', images: [] },
        ],
      },
    })
    const settingsWithSaved: UserSettings = {
      ...DEFAULT_SETTINGS,
      savedCustomSizes: [{ id: 'cs_1080x1440', label: '1080×1440', width: 1080, height: 1440 }],
    }

    try {
      act(() => {
        root.render(
          <EditorView
            initialCard={card}
            settings={settingsWithSaved}
            customThemes={[]}
            customFonts={[]}
            readOnly={false}
            dark={false}
            onBackHome={() => {}}
            onPersistCard={async () => ({ ok: true, readOnly: false })}
            onUpdateSettings={async () => {}}
          />,
        )
      })

      const toggleBtn = container.querySelector<HTMLButtonElement>('[data-fc-inspector-toggle]')
      const sideBtn = container.querySelector<HTMLButtonElement>('[data-fc-inspector-side]')
      expect(toggleBtn?.getAttribute('aria-expanded')).toBe('true')
      expect(sideBtn).not.toBeNull()
      expect(container.querySelector('aside')).not.toBeNull()
      expect(container.querySelectorAll('[data-fc-open-export]').length).toBe(1)
      expect(container.querySelector('header [data-fc-open-export]')).toBeNull()

      const splitEl = container.querySelector('aside')!.parentElement!
      expect(splitEl.className).not.toContain('editorSplitLeft')
      const sideSvg = sideBtn!.querySelector('svg')!
      expect(sideSvg.getAttribute('width')).toBe('16')
      expect(sideSvg.getAttribute('height')).toBe('16')
      expect(sideSvg.getAttribute('stroke-width')).toBe('1')
      expect(sideBtn!.className).not.toContain('iconFlipX')

      act(() => {
        sideBtn!.click()
      })
      expect(splitEl.className).toContain('editorSplitLeft')
      expect(
        container.querySelector<HTMLButtonElement>('[data-fc-inspector-side]')!.className,
      ).toContain('iconFlipX')
      expect(JSON.parse(localStorage.getItem('dsh-card:insp') ?? '{}')).toEqual({
        side: 'left',
        collapsed: false,
      })

      act(() => {
        container.querySelector<HTMLButtonElement>('[data-fc-inspector-side]')!.click()
      })
      expect(splitEl.className).not.toContain('editorSplitLeft')
      expect(
        container.querySelector<HTMLButtonElement>('[data-fc-inspector-side]')!.className,
      ).not.toContain('iconFlipX')
      expect(JSON.parse(localStorage.getItem('dsh-card:insp') ?? '{}')).toEqual({
        side: 'right',
        collapsed: false,
      })

      act(() => {
        toggleBtn!.click()
      })
      expect(toggleBtn?.getAttribute('aria-expanded')).toBe('false')
      expect(container.querySelector('aside')).toBeNull()
      expect(container.querySelector('[data-fc-inspector-side]')).toBeNull()
      expect(container.querySelectorAll('[data-fc-open-export]').length).toBe(1)
      expect(container.querySelector('header [data-fc-open-export]')).not.toBeNull()
      expect(JSON.parse(localStorage.getItem('dsh-card:insp') ?? '{}')).toEqual({
        side: 'right',
        collapsed: true,
      })

      act(() => {
        window.dispatchEvent(
          new KeyboardEvent('keydown', { key: '\\', metaKey: true, bubbles: true }),
        )
      })
      expect(toggleBtn?.getAttribute('aria-expanded')).toBe('true')
      expect(container.querySelector('aside')).not.toBeNull()
      expect(container.querySelectorAll('[data-fc-open-export]').length).toBe(1)

      act(() => {
        container.querySelector<HTMLButtonElement>('[data-fc-tab="layout"]')?.click()
      })
      const tplButtons = [...container.querySelectorAll<HTMLButtonElement>('[data-fc-template]')]
      expect(tplButtons).toHaveLength(7)
      expect(container.querySelector('[data-fc-template="code"]')).toBeNull()
      for (const btn of tplButtons) {
        expect(btn.querySelector('svg')).not.toBeNull()
      }
      const swapBtn = container.querySelector<HTMLButtonElement>('[data-fc-custom-swap]')!
      expect(swapBtn.querySelector('svg')).not.toBeNull()
      expect(swapBtn.textContent).not.toContain('⇄')

      for (const action of [
        'heading',
        'bold',
        'italic',
        'highlight',
        'quote',
        'list',
        'pageBreak',
      ] as const) {
        const btn = container.querySelector<HTMLButtonElement>(`[data-fc-fmt="${action}"]`)!
        const svg = btn.querySelector('svg')!
        expect(svg, `fmt ${action} svg`).not.toBeNull()
        expect(svg.getAttribute('width')).toBe('14')
        if (action !== 'list') {
          expect(svg.getAttribute('stroke-width')).toBe('1')
        }
      }
      expect(
        container.querySelector<HTMLButtonElement>('[data-fc-fmt="list"]')!.textContent,
      ).not.toContain('•≡')
      expect(container.querySelector('[data-fc-hl-bar]')?.getAttribute('fill')).toBe('#FACC15')

      const savedDelBtn = container.querySelector<HTMLButtonElement>('[data-fc-saved-size-del]')!
      expect(savedDelBtn.querySelector('svg')).not.toBeNull()
      expect(savedDelBtn.textContent).not.toContain('×')

      const thumbDelBtns = [
        ...container.querySelectorAll<HTMLButtonElement>('[data-fc-img-thumb] button'),
      ]
      expect(thumbDelBtns.length).toBe(2)
      for (const btn of thumbDelBtns) {
        expect(btn.querySelector('svg')).not.toBeNull()
        expect(btn.textContent).not.toContain('×')
      }

      const canvasImgDel = container.querySelector<HTMLButtonElement>('[data-fc-img-del]')!
      expect(canvasImgDel.querySelector('svg')).not.toBeNull()
      expect(canvasImgDel.textContent).not.toContain('×')

      const canvasImgGrip = container.querySelector<HTMLElement>('[data-fc-img-grip]')!
      expect(canvasImgGrip.querySelector('svg')).not.toBeNull()
      expect(canvasImgGrip.textContent).not.toContain('⋮⋮')

      const zoomOutBtn = container.querySelector<HTMLButtonElement>(
        `button[aria-label="${MESSAGES['zh-CN'].zoomOutLabel}"]`,
      )!
      const zoomInBtn = container.querySelector<HTMLButtonElement>(
        `button[aria-label="${MESSAGES['zh-CN'].zoomInLabel}"]`,
      )!
      expect(zoomOutBtn.querySelector('svg')?.getAttribute('width')).toBe('12')
      expect(zoomInBtn.querySelector('svg')?.getAttribute('width')).toBe('12')
      expect(zoomOutBtn.textContent?.trim()).toBe('')
      expect(zoomInBtn.textContent?.trim()).toBe('')

      for (const sel of [
        '[data-fc-add-page]',
        '[data-fc-dup-page]',
        '[data-fc-del-page]',
        '[data-fc-gallery-toggle]',
      ]) {
        expect(container.querySelector(`${sel} svg`)?.getAttribute('width')).toBe('14')
      }

      act(() => {
        container.querySelector<HTMLElement>('[data-fc-tab="text"]')?.closest('button')?.click()
      })
      act(() => {
        container.querySelector<HTMLButtonElement>('[data-fc-hl-color="pink"]')?.click()
      })
      expect(container.querySelector('[data-fc-hl-bar]')?.getAttribute('fill')).toBe('#F472B6')

      act(() => {
        container.querySelector<HTMLButtonElement>('[data-fc-gallery-toggle]')!.click()
      })
      const readGalleryCardWidth = () => {
        const item = container.querySelector<HTMLElement>('[data-fc-gallery-item="1"]')!
        const box = item.firstElementChild as HTMLElement
        return Number.parseInt(box.style.width, 10)
      }
      const baseW = readGalleryCardWidth()
      expect(baseW).toBeGreaterThanOrEqual(260)
      expect(baseW).toBeLessThanOrEqual(704)

      act(() => {
        zoomOutBtn.click()
      })
      const zoomedOutW = readGalleryCardWidth()
      expect(zoomedOutW).toBeLessThan(baseW)

      act(() => {
        zoomInBtn.click()
        zoomInBtn.click()
      })
      const zoomedInW = readGalleryCardWidth()
      expect(zoomedInW).toBeGreaterThan(baseW)
      expect(zoomedInW).toBeLessThanOrEqual(704)

      act(() => {
        root.render(
          <>
            <ActionErrorBanner visible={true} onDismiss={() => {}} />
            <AvatarControls
              mode="image"
              shape="circle"
              text="印"
              emoji="✨"
              imagePreview={imgSrc}
              onModeChange={() => {}}
              onShapeChange={() => {}}
              onTextChange={() => {}}
              onEmojiChange={() => {}}
              onUpload={() => {}}
              onClearImage={() => {}}
            />
          </>,
        )
      })
      const errClose = container.querySelector<HTMLButtonElement>('[data-fc-action-error] button')!
      const avatarClear = container.querySelector<HTMLButtonElement>(
        '[data-fc-brand-avatar-clear]',
      )!
      expect(errClose.querySelector('svg')).not.toBeNull()
      expect(errClose.textContent).not.toContain('×')
      expect(avatarClear.querySelector('svg')).not.toBeNull()
      expect(avatarClear.textContent).not.toContain('×')
    } finally {
      unmount()
      localStorage.removeItem('dsh-card:insp')
    }
  })

  it('guards Cmd/Ctrl+\\ against AltGraph, host modal/menu, outside targets, and defaultPrevented, and caps gallery zoom and short auto card frames', () => {
    setLocalePreference('zh-CN')
    localStorage.removeItem('dsh-card:insp')
    const { container, root, unmount } = mount()
    container.setAttribute('data-fc-studio', '')
    const outsideInput = document.createElement('input')
    document.body.appendChild(outsideInput)

    const card = createDefaultCard({
      id: 'c_guard_zoom',
      title: '快捷键与画廊边界',
      size: { preset: 'custom', customWidth: 1080, customHeight: 1440 },
      content: {
        markdown: '第一页',
        images: [],
        pages: [
          { id: 'p_1', title: '一', markdown: '第一页', images: [] },
          { id: 'p_2', title: '二', markdown: '第二页', images: [] },
        ],
      },
    })

    try {
      act(() => {
        root.render(
          <EditorView
            initialCard={card}
            settings={DEFAULT_SETTINGS}
            customThemes={[]}
            customFonts={[]}
            readOnly={false}
            dark={false}
            onBackHome={() => {}}
            onPersistCard={async () => ({ ok: true, readOnly: false })}
            onUpdateSettings={async () => {}}
          />,
        )
      })

      const toggleBtn = container.querySelector<HTMLButtonElement>('[data-fc-inspector-toggle]')!
      expect(toggleBtn.getAttribute('aria-expanded')).toBe('true')

      act(() => {
        window.dispatchEvent(
          new KeyboardEvent('keydown', { key: '\\', ctrlKey: true, altKey: true, bubbles: true }),
        )
      })
      expect(toggleBtn.getAttribute('aria-expanded')).toBe('true')

      const altGraphEv = new KeyboardEvent('keydown', {
        key: '\\',
        ctrlKey: true,
        bubbles: true,
      })
      Object.defineProperty(altGraphEv, 'getModifierState', {
        value: (mod: string) => mod === 'AltGraph',
      })
      act(() => {
        window.dispatchEvent(altGraphEv)
      })
      expect(toggleBtn.getAttribute('aria-expanded')).toBe('true')

      const hostModal = document.createElement('div')
      hostModal.setAttribute('role', 'dialog')
      hostModal.setAttribute('aria-modal', 'true')
      document.body.appendChild(hostModal)
      act(() => {
        window.dispatchEvent(
          new KeyboardEvent('keydown', { key: '\\', metaKey: true, bubbles: true }),
        )
      })
      expect(toggleBtn.getAttribute('aria-expanded')).toBe('true')
      hostModal.remove()

      act(() => {
        outsideInput.dispatchEvent(
          new KeyboardEvent('keydown', { key: '\\', metaKey: true, bubbles: true }),
        )
      })
      expect(toggleBtn.getAttribute('aria-expanded')).toBe('true')

      const preventedEv = new KeyboardEvent('keydown', {
        key: '\\',
        metaKey: true,
        bubbles: true,
        cancelable: true,
      })
      preventedEv.preventDefault()
      act(() => {
        window.dispatchEvent(preventedEv)
      })
      expect(toggleBtn.getAttribute('aria-expanded')).toBe('true')

      act(() => {
        window.dispatchEvent(
          new KeyboardEvent('keydown', { key: '\\', metaKey: true, bubbles: true }),
        )
      })
      expect(toggleBtn.getAttribute('aria-expanded')).toBe('false')
      expect(container.querySelector('header [data-fc-open-export]')?.className).toContain(
        'headerActionBtn',
      )

      act(() => {
        container.querySelector<HTMLButtonElement>('[data-fc-gallery-toggle]')!.click()
      })
      const zoomInBtn = container.querySelector<HTMLButtonElement>(
        `button[aria-label="${MESSAGES['zh-CN'].zoomInLabel}"]`,
      )!
      for (let i = 0; i < 4; i += 1) {
        act(() => {
          zoomInBtn.click()
        })
      }
      expect(zoomInBtn.disabled).toBe(true)
      const galleryBox1 = container.querySelector<HTMLElement>('[data-fc-gallery-item="1"]')!
        .firstElementChild as HTMLElement
      expect(Number.parseInt(galleryBox1.style.width, 10)).toBeLessThanOrEqual(
        Math.round(360 * 1.05),
      )
      expect(container.textContent).toContain('122%')

      const origGetRect = HTMLElement.prototype.getBoundingClientRect
      const origOffsetDesc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')
      try {
        HTMLElement.prototype.getBoundingClientRect = function () {
          if (this.hasAttribute('data-fc-stage-canvas')) {
            return {
              width: 420,
              height: 600,
              top: 0,
              left: 0,
              right: 420,
              bottom: 600,
              x: 0,
              y: 0,
              toJSON: () => ({}),
            } as DOMRect
          }
          return origGetRect.call(this)
        }
        Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
          configurable: true,
          get() {
            return this.hasAttribute('data-fc-card') ? 230 : 0
          },
        })

        const autoWideCard = createDefaultCard({
          id: 'c_auto_short',
          size: { preset: 'auto' },
          content: {
            markdown: '短内容',
            images: [],
            pages: [
              { id: 'pa_1', title: '一', markdown: '短内容', images: [] },
              { id: 'pa_2', title: '二', markdown: '短内容二', images: [] },
            ],
          },
        })
        act(() => {
          root.render(
            <EditorView
              key="auto-short"
              initialCard={autoWideCard}
              settings={DEFAULT_SETTINGS}
              customThemes={[]}
              customFonts={[]}
              readOnly={false}
              dark={false}
              onBackHome={() => {}}
              onPersistCard={async () => ({ ok: true, readOnly: false })}
              onUpdateSettings={async () => {}}
            />,
          )
        })
        act(() => {
          container.querySelector<HTMLButtonElement>('[data-fc-gallery-toggle]')!.click()
        })
        const autoBox = container.querySelector<HTMLElement>('[data-fc-gallery-item="1"]')!
          .firstElementChild as HTMLElement
        expect(Number.parseInt(autoBox.style.height, 10)).toBeLessThan(300)

        const wideCard = createDefaultCard({
          id: 'c_wide_cap',
          size: { preset: '16:9' },
          content: {
            markdown: '宽卡',
            images: [],
            pages: [
              { id: 'pw_1', title: '一', markdown: '宽卡', images: [] },
              { id: 'pw_2', title: '二', markdown: '宽卡二', images: [] },
            ],
          },
        })
        act(() => {
          root.render(
            <EditorView
              key="wide-cap"
              initialCard={wideCard}
              settings={DEFAULT_SETTINGS}
              customThemes={[]}
              customFonts={[]}
              readOnly={false}
              dark={false}
              onBackHome={() => {}}
              onPersistCard={async () => ({ ok: true, readOnly: false })}
              onUpdateSettings={async () => {}}
            />,
          )
        })
        act(() => {
          container.querySelector<HTMLButtonElement>('[data-fc-gallery-toggle]')!.click()
        })
        const wideZoomIn = container.querySelector<HTMLButtonElement>(
          `button[aria-label="${MESSAGES['zh-CN'].zoomInLabel}"]`,
        )!
        expect(wideZoomIn.disabled).toBe(true)
      } finally {
        HTMLElement.prototype.getBoundingClientRect = origGetRect
        if (origOffsetDesc) {
          Object.defineProperty(HTMLElement.prototype, 'offsetHeight', origOffsetDesc)
        } else {
          delete (HTMLElement.prototype as { offsetHeight?: number }).offsetHeight
        }
      }
    } finally {
      unmount()
      localStorage.removeItem('dsh-card:insp')
      outsideInput.remove()
    }
  })

  it('keeps DOM and state consistent across same-frame double Undo and Redo in EditorView', () => {
    const { container, root, unmount } = mount()
    const origRaf = globalThis.requestAnimationFrame
    const origCancelRaf = globalThis.cancelAnimationFrame
    const rafQueue = new Map<number, FrameRequestCallback>()
    let nextRafId = 1
    globalThis.requestAnimationFrame = (cb) => {
      const id = nextRafId++
      rafQueue.set(id, cb)
      return id
    }
    globalThis.cancelAnimationFrame = (id) => {
      rafQueue.delete(id)
    }
    const flushRaf = () => {
      const entries = [...rafQueue.entries()]
      rafQueue.clear()
      for (const [, cb] of entries) cb(performance.now())
    }
    try {
      const card = createDefaultCard({ id: 'c_c01', title: '撤销测试', markdown: '第一版' })
      act(() => {
        root.render(
          <EditorView
            initialCard={card}
            settings={DEFAULT_SETTINGS}
            customThemes={[]}
            customFonts={[]}
            readOnly={true}
            dark={false}
            onBackHome={() => {}}
            onPersistCard={async () => ({ ok: true, readOnly: true })}
            onUpdateSettings={async () => {}}
          />,
        )
      })
      const richBody = container.querySelector<HTMLElement>('[data-fc-rich-body]')!
      const sel = window.getSelection()!
      act(() => {
        richBody.focus()
        const r = document.createRange()
        r.selectNodeContents(richBody.firstElementChild!)
        r.collapse(false)
        sel.removeAllRanges()
        sel.addRange(r)
      })

      const pasteText = (text: string) => {
        const ev = new Event('paste', { bubbles: true, cancelable: true })
        Object.defineProperty(ev, 'clipboardData', {
          value: {
            items: [],
            files: [],
            getData: (t: string) => (t === 'text/plain' ? text : ''),
          },
        })
        act(() => {
          richBody.dispatchEvent(ev)
        })
      }
      let fakeNow = 10_000
      const origNow = Date.now
      Date.now = () => fakeNow
      try {
        pasteText(' 第二版')
        expect(serializeRichBodyToMarkdown(richBody)).toBe('第一版 第二版')
        fakeNow += 2_000
        pasteText(' 第三版')
        expect(serializeRichBodyToMarkdown(richBody)).toBe('第一版 第二版 第三版')

        act(() => {
          window.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true }),
          )
          window.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true }),
          )
        })
        act(() => {
          flushRaf()
        })
        expect(serializeRichBodyToMarkdown(richBody)).toBe('第一版')
        expect(container.querySelectorAll<HTMLElement>('[data-fc-card]')[1]!.textContent).toContain(
          '第一版',
        )
        expect(
          container.querySelectorAll<HTMLElement>('[data-fc-card]')[1]!.textContent,
        ).not.toContain('第二版')

        act(() => {
          window.dispatchEvent(
            new KeyboardEvent('keydown', {
              key: 'z',
              metaKey: true,
              shiftKey: true,
              bubbles: true,
            }),
          )
          window.dispatchEvent(
            new KeyboardEvent('keydown', {
              key: 'z',
              metaKey: true,
              shiftKey: true,
              bubbles: true,
            }),
          )
        })
        act(() => {
          flushRaf()
        })
        expect(serializeRichBodyToMarkdown(richBody)).toBe('第一版 第二版 第三版')

        fakeNow += 2_000
        act(() => {
          pasteText(' 第四版')
          window.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true }),
          )
        })
        act(() => {
          flushRaf()
        })
        expect(serializeRichBodyToMarkdown(richBody)).toBe('第一版 第二版 第三版')

        act(() => {
          window.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true }),
          )
          window.dispatchEvent(
            new KeyboardEvent('keydown', {
              key: 'z',
              metaKey: true,
              shiftKey: true,
              bubbles: true,
            }),
          )
        })
        act(() => {
          flushRaf()
        })
        expect(serializeRichBodyToMarkdown(richBody)).toBe('第一版 第二版 第三版')
      } finally {
        Date.now = origNow
      }

      const twoPageC01 = createDefaultCard({
        id: 'c_c01_pages',
        content: {
          pages: [
            { id: 'p_1', title: '一页', markdown: '一页初版', images: [] },
            { id: 'p_2', title: '二页', markdown: '二页初版', images: [] },
          ],
        },
      })
      act(() => {
        root.render(
          <EditorView
            key="c01-pages"
            initialCard={twoPageC01}
            settings={DEFAULT_SETTINGS}
            customThemes={[]}
            customFonts={[]}
            readOnly={true}
            dark={false}
            onBackHome={() => {}}
            onPersistCard={async () => ({ ok: true, readOnly: true })}
            onUpdateSettings={async () => {}}
          />,
        )
      })
      const p1Body = container.querySelector<HTMLElement>('[data-fc-rich-body]')!
      act(() => {
        p1Body.focus()
        p1Body.innerHTML = '<p data-fc-block="paragraph">一页修改</p>'
        p1Body.dispatchEvent(new Event('input', { bubbles: true }))
      })
      act(() => {
        container.querySelector<HTMLButtonElement>('[data-fc-footer-next]')?.click()
      })
      const p2Body = container.querySelector<HTMLElement>('[data-fc-rich-body]')!
      act(() => {
        p2Body.focus()
        p2Body.innerHTML = '<p data-fc-block="paragraph">二页修改</p>'
        p2Body.dispatchEvent(new Event('input', { bubbles: true }))
      })
      expect(container.querySelector('[data-fc-card]')?.getAttribute('data-page')).toBe('2')
      act(() => {
        window.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true }),
        )
        window.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true }),
        )
      })
      act(() => {
        flushRaf()
      })
      expect(container.querySelector('[data-fc-card]')?.getAttribute('data-page')).toBe('1')
      expect(serializeRichBodyToMarkdown(container.querySelector('[data-fc-rich-body]')!)).toBe(
        '一页初版',
      )
    } finally {
      unmount()
      globalThis.requestAnimationFrame = origRaf
      globalThis.cancelAnimationFrame = origCancelRaf
    }
  })

  it('preserves IME edits on blur/Escape, exports live unblurred title and clean zip filename, handles title image paste, gates shortcuts, separates undo steps, and measures offscreen auto height', async () => {
    expect(buildExportFileName(' .hello world.. ', 3, 'zip')).toBe('hello-world.zip')
    expect(buildExportFileName('  ..测试..  ', 2, 'png')).toBe('测试-02.png')
    const altGraphEv = new KeyboardEvent('keydown', { key: 'b', ctrlKey: true, bubbles: true })
    Object.defineProperty(altGraphEv, 'getModifierState', {
      value: (k: string) => k === 'AltGraph',
    })
    expect(matchRichFormatShortcut(altGraphEv)).toBeNull()

    const { container, root, unmount } = mount()
    const origClick = HTMLAnchorElement.prototype.click
    const origCreateObjectURL = URL.createObjectURL
    const origRevokeObjectURL = URL.revokeObjectURL
    const origImage = globalThis.Image
    const origCreateElement = document.createElement.bind(document)
    const origReader = globalThis.FileReader
    const origUpload = cardApi.uploadAsset
    const downloads: string[] = []

    class FakeImage {
      naturalWidth = 40
      naturalHeight = 40
      decoding = 'sync'
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      set src(_v: string) {
        queueMicrotask(() => this.onload?.())
      }
    }
    class FakeReader {
      result = 'data:image/png;base64,iVBORw0KGgo='
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      readAsDataURL() {
        queueMicrotask(() => this.onload?.())
      }
    }

    try {
      URL.createObjectURL = () => 'blob:mock'
      URL.revokeObjectURL = () => {}
      HTMLAnchorElement.prototype.click = function click() {
        downloads.push(this.download)
      }
      globalThis.Image = FakeImage as unknown as typeof Image
      globalThis.FileReader = FakeReader as unknown as typeof FileReader
      cardApi.uploadAsset = async () => ({
        ok: true,
        hash: 'img1',
        fileName: 'img1.png',
        urlPath: '/api/card-studio/assets/img1.png',
      })
      mockFetch(
        async () =>
          new Response(new Uint8Array([137, 80, 78, 71]), {
            status: 200,
            headers: { 'content-type': 'image/png' },
          }),
      )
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

      const baseCard = createDefaultCard({
        id: 'c_w3_editor',
        size: { preset: 'auto' },
        title: '旧标题',
        markdown: '- [ ] 任务项',
      })
      act(() => {
        root.render(
          <EditorView
            initialCard={baseCard}
            settings={DEFAULT_SETTINGS}
            customThemes={[]}
            customFonts={[]}
            readOnly={false}
            dark={false}
            onBackHome={() => {}}
            onPersistCard={async () => ({ ok: true, readOnly: false })}
            onUpdateSettings={async () => {}}
          />,
        )
      })

      const cardsInDom = container.querySelectorAll<HTMLElement>('[data-fc-card]')
      const stageCardEl = cardsInDom[0]!
      const offscreenCardEl = cardsInDom[1]!
      Object.defineProperty(stageCardEl, 'offsetHeight', { configurable: true, value: 700 })
      Object.defineProperty(offscreenCardEl, 'offsetHeight', { configurable: true, value: 900 })
      act(() => {
        container.querySelector<HTMLButtonElement>('[data-fc-open-export]')?.click()
      })
      expect(container.querySelector('[role="dialog"]')?.textContent).toContain('2700')
      act(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      })

      act(() => {
        container.querySelector<HTMLButtonElement>('[data-fc-tab="text"]')?.click()
      })
      act(() => {
        container.querySelector<HTMLButtonElement>('aside button[aria-expanded]')?.click()
      })
      const selectEl = container.querySelector<HTMLSelectElement>('aside select')!
      act(() => {
        selectEl.focus()
        selectEl.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true }))
      })
      expect(
        container
          .querySelector('[data-fc-tab="el"]')
          ?.closest('button')
          ?.getAttribute('aria-selected'),
      ).not.toBe('true')

      const inspectorBtn = container.querySelector<HTMLButtonElement>('aside button')!
      act(() => {
        inspectorBtn.focus()
        inspectorBtn.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'b', metaKey: true, bubbles: true }),
        )
      })
      expect(container.querySelector('[data-fc-format-bar]')?.getAttribute('data-fc-editing')).toBe(
        'false',
      )
      expect(container.querySelector('[data-fc-fmt="done"]')).toBeNull()
      expect(container.querySelector('[data-fc-rich-body] strong')).toBeNull()

      const richBody = container.querySelector<HTMLElement>('[data-fc-rich-body]')!
      act(() => {
        richBody.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
        richBody.focus()
        richBody.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
        richBody.querySelector('li')!.textContent = '拼音输入中'
        richBody.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
        )
      })
      expect(container.querySelector('[data-fc-format-bar]')?.getAttribute('data-fc-editing')).toBe(
        'true',
      )
      expect(container.querySelector('[data-fc-fmt="done"]')).toBeNull()

      act(() => {
        richBody.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
      })
      expect(richBody.textContent).toContain('拼音输入中')

      act(() => {
        richBody.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
        richBody.focus()
        richBody.innerHTML =
          '<p data-fc-block="paragraph">打字输入</p><ul data-fc-block="list"><li data-checked="false">任务</li></ul>'
        richBody.dispatchEvent(new Event('input', { bubbles: true }))
        const taskLi = richBody.querySelector<HTMLElement>('li[data-checked="false"]')!
        taskLi.dispatchEvent(
          new MouseEvent('click', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }),
        )
      })
      expect(serializeRichBodyToMarkdown(richBody)).toContain('- [x] 任务')
      act(() => {
        window.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true }),
        )
      })
      expect(serializeRichBodyToMarkdown(richBody)).toContain('- [ ] 任务')
      expect(serializeRichBodyToMarkdown(richBody)).toContain('打字输入')

      const titleEl = container.querySelector<HTMLElement>('[data-fc-card-title]')!
      const pasteImgFile = new File(['png'], 'clip.png', { type: 'image/png' })
      const titlePasteEv = new Event('paste', { bubbles: true, cancelable: true })
      Object.defineProperty(titlePasteEv, 'clipboardData', {
        value: {
          items: [{ kind: 'file', type: 'image/png', getAsFile: () => pasteImgFile }],
          files: [pasteImgFile],
          getData: () => '',
        },
      })
      await act(async () => {
        titleEl.focus()
        titleEl.dispatchEvent(titlePasteEv)
        await new Promise((r) => setTimeout(r, 20))
      })
      expect(container.querySelector('[data-fc-card-img]')).not.toBeNull()

      act(() => {
        titleEl.focus()
        titleEl.textContent = '未失焦导出标题'
        container.querySelector<HTMLButtonElement>('[data-fc-open-export]')?.click()
      })
      await act(async () => {
        container.querySelector<HTMLButtonElement>('[data-fc-export-action="download"]')?.click()
        await new Promise((r) => setTimeout(r, 80))
      })
      expect(downloads.some((name) => name.startsWith('未失焦导出标题-01.'))).toBe(true)
    } finally {
      unmount()
      HTMLAnchorElement.prototype.click = origClick
      URL.createObjectURL = origCreateObjectURL
      URL.revokeObjectURL = origRevokeObjectURL
      globalThis.Image = origImage
      globalThis.FileReader = origReader
      cardApi.uploadAsset = origUpload
      document.createElement = origCreateElement
    }
  })

  it('applies swatchActive on active recent color, measures stageCard height for auto wrap, hides autoSaved on save error, and reads liveCard after exitBodyEditing', async () => {
    const { container, root } = mount()
    setLocalePreference('zh-CN')
    const bgCard = createDefaultCard({
      id: 'c_w5_swatch',
      overrides: { background: { type: 'solid', color: '#3d7a5a' } },
    })
    act(() => {
      root.render(
        <EditorInspector
          tab="bg"
          card={bgCard}
          settings={{ ...DEFAULT_SETTINGS, recentColors: ['#C8452D', '#3D7A5A'] }}
          activeBrand={DEFAULT_BRAND}
          resolvedFootnote={resolveCardFootnote(bgCard, DEFAULT_BRAND, '扫码')}
          customThemes={[]}
          customFonts={[]}
          canvas={resolveCardCanvas(bgCard.size)}
          exportDims={{ width: 1080, height: 1440 }}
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
    const activeRecent = container.querySelector<HTMLButtonElement>(
      '[data-fc-recent-color="#3D7A5A"]',
    )!
    const inactiveRecent = container.querySelector<HTMLButtonElement>(
      '[data-fc-recent-color="#C8452D"]',
    )!
    expect(activeRecent.hasAttribute('data-active')).toBe(true)
    expect(activeRecent.className).toContain('swatchActive')
    expect(inactiveRecent.className).not.toContain('swatchActive')

    const autoCard = createDefaultCard({
      id: 'c_w5_e2e06c',
      size: { preset: 'auto' },
      title: '长卡高度',
      markdown: '测试内容',
    })
    let failPersist = false
    act(() => {
      root.render(
        <EditorView
          key="w5-e2e06c"
          initialCard={autoCard}
          settings={DEFAULT_SETTINGS}
          customThemes={[]}
          customFonts={[]}
          readOnly={false}
          dark={false}
          onBackHome={() => {}}
          onPersistCard={async () => ({ ok: !failPersist, readOnly: false })}
          onUpdateSettings={async () => {}}
        />,
      )
    })
    const cardsInDom = container.querySelectorAll<HTMLElement>('[data-fc-card]')
    const stageCardEl = cardsInDom[0]!
    const offscreenCardEl = cardsInDom[1]!
    Object.defineProperty(stageCardEl, 'offsetHeight', { configurable: true, value: 514 })
    Object.defineProperty(offscreenCardEl, 'offsetHeight', { configurable: true, value: 511 })
    act(() => {
      const titleEl = container.querySelector<HTMLElement>('[data-fc-card-title]')!
      titleEl.textContent = '长卡高度改'
      titleEl.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
    })
    expect(stageCardEl.parentElement?.style.height).toBe('556px')

    failPersist = true
    await act(async () => {
      container
        .querySelector<HTMLButtonElement>(`button[aria-label="${MESSAGES['zh-CN'].backHome}"]`)
        ?.click()
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(container.textContent).toContain(MESSAGES['zh-CN'].saveErrorBanner)
    expect(container.querySelector('[class*="topBarStatus"]')?.textContent).toBe('')

    const paraUnit = Array.from({ length: 18 }, (_, i) => `第${i + 1}段内容补充说明文字。`).join(
      '\n\n',
    )
    const extraUnit = Array.from({ length: 30 }, (_, i) => `扩展段落${i + 1}详细文本内容。`).join(
      '\n\n',
    )
    const overflowCard = createDefaultCard({
      id: 'c_w5_rmed2',
      size: { preset: '3:4' },
      paginate: false,
      title: '溢出刷新',
      markdown: paraUnit,
    })
    act(() => {
      root.render(
        <EditorView
          key="w5-rmed2"
          initialCard={overflowCard}
          settings={DEFAULT_SETTINGS}
          customThemes={[]}
          customFonts={[]}
          readOnly={true}
          dark={false}
          onBackHome={() => {}}
          onPersistCard={async () => ({ ok: true, readOnly: true })}
          onUpdateSettings={async () => {}}
        />,
      )
    })
    const ovRich = container.querySelector<HTMLElement>('[data-fc-rich-body]')!
    act(() => {
      ovRich.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
      ovRich.focus()
      ovRich.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
      buildRichBodyDom(ovRich, parseMarkdownBlocks(`${paraUnit}\n\n${extraUnit}`), {
        pageBreakLabel: '分页符',
        template: 'article',
      })
      container.querySelector<HTMLButtonElement>('[data-fc-overflow-split]')?.click()
    })
    expect(splitCardPageOnOverflow(overflowCard, 0).addedCount + 1).toBeLessThan(7)
    expect(container.querySelector('[data-fc-stage-toast]')?.textContent).toContain('7')
  })

  it('gates Cmd+1..4 tab shortcuts, allows Cmd+Z on range inputs, and guards ArrowLeft/ArrowRight on sliders', () => {
    const { container, root } = mount()
    setLocalePreference('zh-CN')
    const twoPageCard = createDefaultCard({
      id: 'c_v3_m08',
      title: '双页测试',
      markdown: '第一页\n\n---page---\n\n第二页',
    })
    act(() => {
      root.render(
        <EditorView
          key="v3-m08"
          initialCard={twoPageCard}
          settings={DEFAULT_SETTINGS}
          customThemes={[]}
          customFonts={[]}
          readOnly={true}
          dark={false}
          onBackHome={() => {}}
          onPersistCard={async () => ({ ok: true, readOnly: true })}
          onUpdateSettings={async () => {}}
        />,
      )
    })
    act(() => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: '2',
          metaKey: true,
          bubbles: true,
          cancelable: true,
        }),
      )
    })
    expect(
      container
        .querySelector('[data-fc-tab="bg"]')
        ?.closest('button')
        ?.getAttribute('aria-selected'),
    ).toBe('true')

    act(() => {
      container.querySelector<HTMLButtonElement>('[data-fc-tab="text"]')?.click()
    })
    const fontSizeSlider = container.querySelector<HTMLInputElement>('[data-fc-slider="fontSize"]')!
    const initialFontSize = fontSizeSlider.value
    const nextFontSize = initialFontSize === '24' ? '22' : '24'
    act(() => {
      fontSizeSlider.focus()
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
      setter.call(fontSizeSlider, nextFontSize)
      fontSizeSlider.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(fontSizeSlider.value).toBe(nextFontSize)

    act(() => {
      fontSizeSlider.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }),
      )
    })
    expect(container.querySelector('[data-fc-card]')?.getAttribute('data-page')).toBe('1')

    const customSlider = document.createElement('div')
    customSlider.setAttribute('role', 'slider')
    customSlider.tabIndex = 0
    container.firstElementChild!.appendChild(customSlider)
    act(() => {
      customSlider.focus()
      customSlider.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }),
      )
    })
    expect(container.querySelector('[data-fc-card]')?.getAttribute('data-page')).toBe('1')
    customSlider.remove()

    act(() => {
      fontSizeSlider.focus()
      fontSizeSlider.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'z',
          metaKey: true,
          bubbles: true,
          cancelable: true,
        }),
      )
    })
    expect(container.querySelector<HTMLInputElement>('[data-fc-slider="fontSize"]')?.value).toBe(
      initialFontSize,
    )
  })

  it('uses marginBlockStart on QA badge and runs EditorView unmount cleanup', () => {
    const { container, root, unmount } = mount()
    const origRaf = globalThis.requestAnimationFrame
    const origCancelRaf = globalThis.cancelAnimationFrame
    try {
      setLocalePreference('zh-CN')
      const qaStatic = createDefaultCard({
        id: 'c_v3_m11_qa',
        template: 'qa',
        title: '',
        markdown: '第一问\n\n第一答',
      })
      act(() => {
        root.render(<CardRenderer card={qaStatic} editable={false} />)
      })
      const qaBadge = container.querySelector<HTMLElement>('[data-fc-qa-q]')!
      expect(qaBadge.style.marginBlockStart).toBe('3px')
      expect(qaBadge.style.marginTop).toBe('')

      const rafQueue = new Map<number, FrameRequestCallback>()
      let rafSeq = 1
      globalThis.requestAnimationFrame = (cb: FrameRequestCallback) => {
        const id = rafSeq++
        rafQueue.set(id, cb)
        return id
      }
      globalThis.cancelAnimationFrame = (id: number) => {
        rafQueue.delete(id)
      }
      const unmountCard = createDefaultCard({
        id: 'c_v3_m11_unmount',
        title: '卸载清理',
        markdown: '初始',
      })
      act(() => {
        root.render(
          <EditorView
            key="v3-m11-unmount"
            initialCard={unmountCard}
            settings={DEFAULT_SETTINGS}
            customThemes={[]}
            customFonts={[]}
            readOnly={true}
            dark={false}
            onBackHome={() => {}}
            onPersistCard={async () => ({ ok: true, readOnly: true })}
            onUpdateSettings={async () => {}}
          />,
        )
      })
      const uRich = container.querySelector<HTMLElement>('[data-fc-rich-body]')!
      act(() => {
        uRich.focus()
        uRich.innerHTML = '<p data-fc-block="paragraph">改后</p>'
        uRich.dispatchEvent(new Event('input', { bubbles: true }))
      })
      act(() => {
        container.querySelector<HTMLButtonElement>('button[aria-label="撤销"]')?.click()
      })
      expect(rafQueue.size).toBe(1)
      act(() => {
        root.render(<div />)
      })
      expect(rafQueue.size).toBe(0)
    } finally {
      unmount()
      globalThis.requestAnimationFrame = origRaf
      globalThis.cancelAnimationFrame = origCancelRaf
    }
  })

  it('detects image posX/posY diffs in Undo page selection and blurs unblurred title on split/footer undo', () => {
    const { container, root } = mount()
    setLocalePreference('zh-CN')
    const panCard = createDefaultCard({
      id: 'c_v3_l06_pan',
      elements: { ...createDefaultCard().elements, imageFit: 'cover', imageAspect: '16:9' },
      content: {
        pages: [
          { id: 'p_1', title: '第一页', markdown: '一', images: [] },
          {
            id: 'p_2',
            title: '第二页',
            markdown: '二',
            images: [
              { id: 'img_1', src: 'data:image/png;base64,iVBORw0KGgo=', posX: 50, posY: 50 },
            ],
          },
        ],
      },
    })
    act(() => {
      root.render(
        <EditorView
          key="v3-l06-pan"
          initialCard={panCard}
          settings={DEFAULT_SETTINGS}
          customThemes={[]}
          customFonts={[]}
          readOnly={true}
          dark={false}
          onBackHome={() => {}}
          onPersistCard={async () => ({ ok: true, readOnly: true })}
          onUpdateSettings={async () => {}}
        />,
      )
    })
    act(() => {
      container.querySelector<HTMLButtonElement>('[data-fc-footer-next]')?.click()
    })
    expect(container.querySelector('[data-fc-card]')?.getAttribute('data-page')).toBe('2')
    const p2ImgWrap = container.querySelector<HTMLElement>('[data-fc-card-img="img_1"]')!
    const p2Img = p2ImgWrap.querySelector<HTMLImageElement>('img')!
    expect(p2Img.style.objectPosition).toBe('50% 50%')
    act(() => {
      p2ImgWrap.dispatchEvent(
        new PointerEvent('pointerdown', {
          bubbles: true,
          button: 0,
          pointerId: 1,
          clientX: 100,
          clientY: 100,
        }),
      )
      p2ImgWrap.dispatchEvent(
        new PointerEvent('pointermove', {
          bubbles: true,
          button: 0,
          pointerId: 1,
          clientX: 40,
          clientY: 100,
        }),
      )
      p2ImgWrap.dispatchEvent(
        new PointerEvent('pointerup', {
          bubbles: true,
          button: 0,
          pointerId: 1,
          clientX: 40,
          clientY: 100,
        }),
      )
    })
    expect(
      container.querySelector<HTMLImageElement>('[data-fc-card-img="img_1"] img')?.style
        .objectPosition,
    ).not.toBe('50% 50%')
    act(() => {
      container.querySelector<HTMLButtonElement>('[data-fc-footer-prev]')?.click()
    })
    expect(container.querySelector('[data-fc-card]')?.getAttribute('data-page')).toBe('1')
    act(() => {
      container.querySelector<HTMLButtonElement>('button[aria-label="撤销"]')?.click()
    })
    expect(container.querySelector('[data-fc-card]')?.getAttribute('data-page')).toBe('2')
    expect(
      container.querySelector<HTMLImageElement>('[data-fc-card-img="img_1"] img')?.style
        .objectPosition,
    ).toBe('50% 50%')

    const splitTitleCard = createDefaultCard({
      id: 'c_v3_l06_title',
      title: '原标题',
      markdown: '第一段',
    })
    act(() => {
      root.render(
        <EditorView
          key="v3-l06-title"
          initialCard={splitTitleCard}
          settings={DEFAULT_SETTINGS}
          customThemes={[]}
          customFonts={[]}
          readOnly={true}
          dark={false}
          onBackHome={() => {}}
          onPersistCard={async () => ({ ok: true, readOnly: true })}
          onUpdateSettings={async () => {}}
        />,
      )
    })
    const unblurredTitle = container.querySelector<HTMLElement>('[data-fc-card-title]')!
    act(() => {
      unblurredTitle.focus()
      unblurredTitle.textContent = '草稿标题'
      container.querySelector<HTMLButtonElement>('[data-fc-fmt="pageBreak"]')?.click()
    })
    expect(document.activeElement).not.toBe(unblurredTitle)
    act(() => {
      container.querySelector<HTMLButtonElement>('[data-fc-footer-prev]')?.click()
    })
    const p1Title = container.querySelector<HTMLElement>('[data-fc-card-title]')!
    expect(p1Title.textContent).toBe('草稿标题')
    const footerUndo = container.querySelector<HTMLButtonElement>('button[aria-label="撤销"]')!
    act(() => {
      p1Title.focus()
      p1Title.textContent = '未提交残留'
      footerUndo.click()
    })
    expect(document.activeElement).not.toBe(
      container.querySelector<HTMLElement>('[data-fc-card-title]'),
    )
    expect(container.querySelector<HTMLElement>('[data-fc-card-title]')?.textContent).toBe(
      '草稿标题',
    )
  })

  it('flushes pending 500ms autosave on unmount, serializes card writes per ID, and ignores stale save rejections', async () => {
    const origListCards = cardApi.listCards
    const origGetSettings = cardApi.getSettings
    const origListThemes = cardApi.listCustomThemes
    const origListFonts = cardApi.listFonts
    const origSaveCard = cardApi.saveCard
    const queueWs = `/tmp/v3-h07-queue-${Date.now()}`
    vi.useFakeTimers()
    const firstMount = mount()
    try {
      setLocalePreference('zh-CN')
      const persistedOnUnmount: CardDocument[] = []
      const initialCard = createDefaultCard({ id: 'c_v3_h07_unmount', title: '原标题' })
      act(() => {
        firstMount.root.render(
          <EditorView
            initialCard={initialCard}
            settings={DEFAULT_SETTINGS}
            customThemes={[]}
            customFonts={[]}
            readOnly={false}
            dark={false}
            onBackHome={() => {}}
            onPersistCard={async (card) => {
              persistedOnUnmount.push(card)
              return { ok: true, readOnly: false }
            }}
            onUpdateSettings={async () => {}}
          />,
        )
      })
      const titleEl = firstMount.container.querySelector<HTMLElement>('[data-fc-card-title]')!
      act(() => {
        titleEl.focus()
        titleEl.textContent = '未到500ms切换'
        titleEl.blur()
      })
      expect(persistedOnUnmount).toHaveLength(0)
      firstMount.unmount()
      expect(persistedOnUnmount).toHaveLength(1)
      expect(persistedOnUnmount[0]?.title).toBe('未到500ms切换')

      const secondMount = mount()
      try {
        let saveCallNum = 0
        let rejectFirst!: (err: Error) => void
        const card2 = createDefaultCard({ id: 'c_v3_h07_stale', title: '竞态卡' })
        act(() => {
          secondMount.root.render(
            <EditorView
              initialCard={card2}
              settings={DEFAULT_SETTINGS}
              customThemes={[]}
              customFonts={[]}
              readOnly={false}
              dark={false}
              onBackHome={() => {}}
              onPersistCard={() => {
                saveCallNum += 1
                if (saveCallNum === 1) {
                  return new Promise((_, rej) => {
                    rejectFirst = rej
                  })
                }
                return Promise.resolve({ ok: true, readOnly: false })
              }}
              onUpdateSettings={async () => {}}
            />,
          )
        })
        const title2 = secondMount.container.querySelector<HTMLElement>('[data-fc-card-title]')!
        act(() => {
          title2.focus()
          title2.textContent = '第一次编辑'
          title2.blur()
        })
        await act(async () => {
          await vi.advanceTimersByTimeAsync(540)
        })
        expect(saveCallNum).toBe(1)

        const title2b = secondMount.container.querySelector<HTMLElement>('[data-fc-card-title]')!
        act(() => {
          title2b.focus()
          title2b.textContent = '第二次编辑'
          title2b.blur()
        })
        await act(async () => {
          await vi.advanceTimersByTimeAsync(540)
        })
        expect(saveCallNum).toBe(2)
        expect(secondMount.container.textContent).toContain(MESSAGES['zh-CN'].autoSaved)

        await act(async () => {
          rejectFirst(new Error('stale write 1 failed'))
          await Promise.resolve()
          await Promise.resolve()
        })
        expect(secondMount.container.textContent).not.toContain(MESSAGES['zh-CN'].saveErrorBanner)
        expect(secondMount.container.textContent).toContain(MESSAGES['zh-CN'].autoSaved)
      } finally {
        secondMount.unmount()
      }

      const thirdMount = mount()
      try {
        stubHostBridge({
          getWorkspaceDir: () => queueWs,
        })
        const queueCard = createDefaultCard({ id: 'c_v3_h07_queue', title: '初始标题' })
        const events: string[] = []
        let resolveSave1!: (v: {
          readonly ok: true
          readonly card: CardDocument
          readonly path: string
          readonly relativePath: string
          readonly persisted: boolean
          readonly readOnly: boolean
        }) => void
        let saveCount = 0
        cardApi.listCards = async () => ({ ok: true, cards: [queueCard], readOnly: false })
        cardApi.getSettings = async () => ({
          ok: true,
          settings: { ...DEFAULT_SETTINGS, language: 'zh-CN' },
          readOnly: false,
        })
        cardApi.listCustomThemes = async () => ({ ok: true, themes: [] })
        cardApi.listFonts = async () => ({ ok: true, fonts: [], totalBytes: 0 })
        cardApi.saveCard = (c) => {
          saveCount += 1
          const label = c.title
          events.push(`start:${label}`)
          if (saveCount === 1) {
            return new Promise((res) => {
              resolveSave1 = (val) => {
                events.push(`end:${label}`)
                res(val)
              }
            })
          }
          events.push(`end:${label}`)
          return Promise.resolve({
            ok: true,
            card: c,
            path: '/tmp/q.json',
            relativePath: 'cards/q.json',
            persisted: true,
            readOnly: false,
          })
        }

        await act(async () => {
          thirdMount.root.render(<StudioApp key="v3-h07-queue" />)
          await vi.advanceTimersByTimeAsync(20)
        })
        act(() => {
          thirdMount.container.querySelector<HTMLElement>('[aria-label="初始标题"]')?.click()
        })
        const queueTitle = thirdMount.container.querySelector<HTMLElement>('[data-fc-card-title]')!
        act(() => {
          queueTitle.focus()
          queueTitle.textContent = 'V1'
          queueTitle.blur()
        })
        await act(async () => {
          await vi.advanceTimersByTimeAsync(540)
        })
        expect(events).toEqual(['start:V1'])

        const queueTitle2 = thirdMount.container.querySelector<HTMLElement>('[data-fc-card-title]')!
        act(() => {
          queueTitle2.focus()
          queueTitle2.textContent = 'V2'
          queueTitle2.blur()
        })
        act(() => {
          thirdMount.container
            .querySelector<HTMLButtonElement>('button[aria-label="返回首页"]')
            ?.click()
        })
        await act(async () => {
          await Promise.resolve()
        })
        expect(events).toEqual(['start:V1'])

        await act(async () => {
          resolveSave1({
            ok: true,
            card: { ...queueCard, title: 'V1' },
            path: '/tmp/q.json',
            relativePath: 'cards/q.json',
            persisted: true,
            readOnly: false,
          })
          await vi.advanceTimersByTimeAsync(25)
        })
        expect(events).toEqual(['start:V1', 'end:V1', 'start:V2', 'end:V2'])
      } finally {
        thirdMount.unmount()
      }
    } finally {
      firstMount.unmount()
      vi.useRealTimers()
      cardApi.listCards = origListCards
      cardApi.getSettings = origGetSettings
      cardApi.listCustomThemes = origListThemes
      cardApi.listFonts = origListFonts
      cardApi.saveCard = origSaveCard
    }
  })

  it('mounts only 1 idle offscreen card until export modal opens and uses 0 GETs on clean Back-Home navigation', async () => {
    const origListCards = cardApi.listCards
    const origGetSettings = cardApi.getSettings
    const origListThemes = cardApi.listCustomThemes
    const origListFonts = cardApi.listFonts
    const { container, root, unmount } = mount()
    try {
      setLocalePreference('zh-CN')
      const multiCard = createDefaultCard({
        id: 'c_wb_offscreen',
        title: '多页离屏测试',
        content: {
          pages: [
            { id: 'p_1', title: '多页离屏测试', markdown: 'P1', images: [] },
            { id: 'p_2', title: '第二页', markdown: 'P2', images: [] },
            { id: 'p_3', title: '第三页', markdown: 'P3', images: [] },
          ],
        },
      })

      act(() => {
        root.render(
          <EditorView
            initialCard={multiCard}
            settings={DEFAULT_SETTINGS}
            customThemes={[]}
            customFonts={[]}
            readOnly={false}
            dark={false}
            onBackHome={() => {}}
            onPersistCard={async () => ({ ok: true, readOnly: false })}
            onUpdateSettings={async () => {}}
          />,
        )
      })

      const offscreenCardsIdle = () => [
        ...container.querySelectorAll<HTMLElement>('[data-fc-offscreen-stage] [data-fc-card]'),
      ]
      expect(offscreenCardsIdle().map((n) => n.getAttribute('data-page'))).toEqual(['1'])

      act(() => {
        container.querySelector<HTMLButtonElement>('[data-fc-page-next]')!.click()
      })
      expect(offscreenCardsIdle().map((n) => n.getAttribute('data-page'))).toEqual(['2'])

      act(() => {
        container.querySelector<HTMLButtonElement>('[data-fc-open-export]')!.click()
      })
      expect(offscreenCardsIdle().map((n) => n.getAttribute('data-page'))).toEqual(['1', '2', '3'])

      act(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      })
      expect(offscreenCardsIdle().map((n) => n.getAttribute('data-page'))).toEqual(['2'])

      let listCardsCount = 0
      let getSettingsCount = 0
      let listThemesCount = 0
      let listFontsCount = 0
      const waveBWs = `/tmp/waveb-home-${Date.now()}`
      stubHostBridge({
        getWorkspaceDir: () => waveBWs,
      })
      cardApi.listCards = async () => {
        listCardsCount += 1
        return { ok: true, cards: [multiCard], readOnly: false }
      }
      cardApi.getSettings = async () => {
        getSettingsCount += 1
        return {
          ok: true,
          settings: { ...DEFAULT_SETTINGS, language: 'zh-CN' },
          readOnly: false,
        }
      }
      cardApi.listCustomThemes = async () => {
        listThemesCount += 1
        return { ok: true, themes: [] }
      }
      cardApi.listFonts = async () => {
        listFontsCount += 1
        return { ok: true, fonts: [], totalBytes: 0 }
      }

      await act(async () => {
        root.render(<StudioApp key="waveb-zero-get-home" />)
        await new Promise((r) => setTimeout(r, 20))
      })
      expect([listCardsCount, getSettingsCount, listThemesCount, listFontsCount]).toEqual([
        1, 1, 1, 1,
      ])

      act(() => {
        container.querySelector<HTMLElement>('[aria-label="多页离屏测试"]')?.click()
      })
      const backBtn = container.querySelector<HTMLButtonElement>('button[aria-label="返回首页"]')
      expect(backBtn).not.toBeNull()
      await act(async () => {
        backBtn!.click()
        await Promise.resolve()
      })
      expect(container.querySelector('[data-fc-home-card="c_wb_offscreen"]')).not.toBeNull()
      expect([listCardsCount, getSettingsCount, listThemesCount, listFontsCount]).toEqual([
        1, 1, 1, 1,
      ])
    } finally {
      unmount()
      cardApi.listCards = origListCards
      cardApi.getSettings = origGetSettings
      cardApi.listCustomThemes = origListThemes
      cardApi.listFonts = origListFonts
    }
  })

  it('renders EditorView banners below top header', () => {
    const { container, root } = mount()
    setLocalePreference('zh-CN')
    const vertCodeCard = createDefaultCard({
      id: 'c_w3_banner_pos',
      template: 'article',
      title: '只读横幅位置',
      markdown: '正文',
    })
    act(() => {
      root.render(
        <EditorView
          initialCard={vertCodeCard}
          settings={DEFAULT_SETTINGS}
          customThemes={[]}
          customFonts={[]}
          readOnly={true}
          dark={false}
          onBackHome={() => {}}
          onPersistCard={async () => ({ ok: true, readOnly: true })}
          onUpdateSettings={async () => {}}
        />,
      )
    })
    const header = container.querySelector('header')!
    const banner = container.querySelector('[data-fc-readonly-banner]')!
    expect(header).not.toBeNull()
    expect(banner).not.toBeNull()
    expect(header.compareDocumentPosition(banner) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
  })

  it('clamps vertical overflow scrolling, splits pasted page breaks, fixes qa leading hr and quote/signature visibility, removes nested gallery buttons, and supports window paste', async () => {
    const { container, root } = mount()
    container.setAttribute('data-fc-studio', '')
    setLocalePreference('zh-CN')

    const vCard = createDefaultCard({
      id: 'c_w3_v01',
      template: 'article',
      typography: { ...DEFAULT_TYPOGRAPHY, direction: 'vertical' },
      markdown: '第一段竖排正文内容。\n\n第二段竖排正文内容。',
    })

    act(() => {
      root.render(
        <CardRenderer card={vCard} editable={true} bodyEditing={false} onBodyEdit={() => {}} />,
      )
    })
    const vRichClosed = container.querySelector<HTMLElement>('[data-fc-rich-body]')!
    expect(vRichClosed.getAttribute('data-fc-editing')).toBeNull()
    expect(vRichClosed.parentElement!.style.maxWidth).toBe('100%')

    act(() => {
      root.render(
        <CardRenderer card={vCard} editable={true} bodyEditing={true} onBodyEdit={() => {}} />,
      )
    })
    const vRichOpen = container.querySelector<HTMLElement>('[data-fc-rich-body]')!
    expect(vRichOpen.getAttribute('data-fc-editing')).toBe('true')
    expect(vRichOpen.getAttribute('data-fc-scroll-x')).toBeNull()
    expect(vRichOpen.parentElement!.style.maxWidth).toBe('100%')
    expect(container.querySelector<HTMLElement>('[data-fc-card-body]')!.style.overflowX).toBe(
      'hidden',
    )

    act(() => {
      root.render(
        <CardRenderer
          card={vCard}
          editable={true}
          bodyEditing={true}
          overflowDetected={true}
          onBodyEdit={() => {}}
        />,
      )
    })
    const vRichOverflow = container.querySelector<HTMLElement>('[data-fc-rich-body]')!
    expect(vRichOverflow.getAttribute('data-fc-editing')).toBe('true')
    expect(vRichOverflow.getAttribute('data-fc-scroll-x')).toBe('true')
    expect(vRichOverflow.parentElement!.style.maxWidth).toBe('')
    expect(container.querySelector<HTMLElement>('[data-fc-card-body]')!.style.overflowX).toBe(
      'auto',
    )

    const qaHrCard = createDefaultCard({
      id: 'c_w3_f10',
      template: 'qa',
      title: '',
      markdown: '***\n\n回答正文段落',
    })
    act(() => {
      root.render(<CardRenderer card={qaHrCard} editable={true} onBodyEdit={() => {}} />)
    })
    expect(container.querySelector('[data-fc-qa-q]')).toBeNull()
    expect(
      container.querySelector<HTMLElement>('[data-fc-rich-body]')!.dataset.fcQaFallbackQ,
    ).toBeUndefined()

    act(() => {
      root.render(<CardRenderer card={qaHrCard} editable={false} />)
    })
    expect(container.querySelector('[data-fc-qa-q]')).toBeNull()
    const qaHrRich = container.querySelector<HTMLElement>('[data-fc-rich-body]')!
    expect(qaHrRich.hasAttribute('data-fc-qa-a')).toBe(true)
    expect(qaHrRich.dataset.fcQaFallbackQ).toBeUndefined()
    expect(qaHrRich.firstElementChild?.getAttribute('data-fc-block')).toBe('hr')
    expect(qaHrRich.lastElementChild?.textContent).toBe('回答正文段落')

    const noSigCard = createDefaultCard({
      id: 'c_w3_f11_sig',
      markdown: '正文',
      elements: {
        showFooter: true,
        signature: false,
        timestamp: 'off',
        pageNumber: 'off',
        qrcode: null,
        footnote: { footnoteText: '应被隐藏的脚注' },
      },
    })
    act(() => {
      root.render(<CardRenderer card={noSigCard} editable={false} />)
    })
    expect(container.textContent).not.toContain('应被隐藏的脚注')

    const dupQuote = createDefaultCard({
      id: 'c_w3_f11_quote',
      template: 'quote',
      title: '相同引用语',
      markdown: '相同引用语',
    })
    act(() => {
      root.render(
        <CardRenderer
          card={dupQuote}
          editable={true}
          onTitleEdit={() => {}}
          onBodyEdit={() => {}}
        />,
      )
    })
    expect(container.querySelector('[data-fc-card-title]')).toBeNull()
    const revealQuoteTitle = container.querySelector<HTMLButtonElement>('[data-fc-add-page-title]')
    expect(revealQuoteTitle).not.toBeNull()
    act(() => {
      revealQuoteTitle!.click()
    })
    expect(container.querySelector('[data-fc-card-title]')?.textContent).toBe('相同引用语')
    act(() => {
      root.render(<CardRenderer card={dupQuote} editable={false} />)
    })
    expect(container.querySelector('[data-fc-card-title]')).toBeNull()
    expect(container.querySelector('[data-fc-add-page-title]')).toBeNull()

    expect(splitMarkdownByExplicitBreaks('A\n\n---page---\n\nB')).toEqual(['A', 'B'])

    const persisted: CardDocument[] = []
    const pasteCard = createDefaultCard({
      id: 'c_w3_f09_f12',
      title: '粘贴分页',
      markdown: 'Hello World',
    })
    act(() => {
      root.render(
        <EditorView
          initialCard={pasteCard}
          settings={DEFAULT_SETTINGS}
          customThemes={[]}
          customFonts={[]}
          readOnly={true}
          dark={false}
          onBackHome={() => {}}
          onPersistCard={async (c) => {
            persisted.push(c)
            return { ok: true, readOnly: true }
          }}
          onUpdateSettings={async () => {}}
        />,
      )
    })
    const makePasteEv = (plain: string) => {
      const ev = new Event('paste', { bubbles: true, cancelable: true })
      Object.defineProperty(ev, 'clipboardData', {
        value: {
          items: [],
          files: [],
          getData: (t: string) => (t === 'text/plain' ? plain : ''),
        },
      })
      return ev
    }

    const richBody = container.querySelector<HTMLElement>('[data-fc-rich-body]')!
    const sel = window.getSelection()!
    const helloText = richBody.querySelector('p')!.firstChild!
    const selWorld = document.createRange()
    selWorld.setStart(helloText, 6)
    selWorld.setEnd(helloText, 11)
    sel.removeAllRanges()
    sel.addRange(selWorld)
    act(() => {
      richBody.dispatchEvent(makePasteEv('---page---\n\nPage 2'))
    })
    expect(container.querySelector('[data-fc-card]')?.getAttribute('data-page')).toBe('2')
    expect(container.querySelector('[data-fc-rich-body]')?.textContent).toBe('Page 2')
    act(() => {
      container.querySelector<HTMLButtonElement>('[data-fc-footer-prev]')!.click()
    })
    expect(container.querySelector('[data-fc-card]')?.getAttribute('data-page')).toBe('1')
    expect(container.querySelector('[data-fc-rich-body]')?.textContent).toBe('Hello')

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true }))
    })
    expect(container.querySelector('[data-fc-card]')?.getAttribute('data-page')).toBe('1')
    expect(container.querySelector('[data-fc-rich-body]')?.textContent).toBe('Hello World')

    const midText = richBody.querySelector('p')!.firstChild!
    const midCaret = document.createRange()
    midCaret.setStart(midText, 6)
    midCaret.collapse(true)
    sel.removeAllRanges()
    sel.addRange(midCaret)
    act(() => {
      richBody.dispatchEvent(makePasteEv('A\n\n---page---\n\nB'))
    })
    expect(container.querySelector('[data-fc-card]')?.getAttribute('data-page')).toBe('2')
    expect(container.querySelector('[data-fc-rich-body]')?.textContent).toContain('B')
    expect(container.querySelector('[data-fc-rich-body]')?.textContent).toContain('World')
    act(() => {
      container.querySelector<HTMLButtonElement>('[data-fc-footer-prev]')!.click()
    })
    expect(container.querySelector('[data-fc-card]')?.getAttribute('data-page')).toBe('1')
    expect(container.querySelector('[data-fc-rich-body]')?.textContent).toBe('Hello A')

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true }))
    })
    expect(container.querySelector('[data-fc-card]')?.getAttribute('data-page')).toBe('1')
    expect(container.querySelector('[data-fc-rich-body]')?.textContent).toBe('Hello World')

    const fullRng = document.createRange()
    fullRng.selectNodeContents(richBody.firstElementChild!)
    sel.removeAllRanges()
    sel.addRange(fullRng)
    act(() => {
      richBody.dispatchEvent(makePasteEv('A\n\n---page---\n\nB'))
    })
    expect(container.querySelector('[data-fc-card]')?.getAttribute('data-page')).toBe('2')
    expect(container.querySelector('[data-fc-rich-body]')?.textContent).toBe('B')
    act(() => {
      container.querySelector<HTMLButtonElement>('[data-fc-footer-prev]')!.click()
    })
    expect(container.querySelector('[data-fc-card]')?.getAttribute('data-page')).toBe('1')
    expect(container.querySelector('[data-fc-rich-body]')?.textContent).toBe('A')

    act(() => {
      container.querySelector<HTMLButtonElement>('[data-fc-gallery-toggle]')!.click()
    })
    const galleryItems = container.querySelectorAll<HTMLElement>('[data-fc-gallery-item]')
    expect(galleryItems).toHaveLength(2)
    for (const item of galleryItems) {
      expect(item.getAttribute('role')).toBeNull()
      expect(item.getAttribute('tabindex')).toBeNull()
    }
    expect(container.querySelectorAll('[role="button"] button, button button')).toHaveLength(0)

    act(() => {
      galleryItems[1]!.click()
    })
    expect(container.querySelectorAll('[data-fc-gallery-item]')).toHaveLength(0)
    expect(container.querySelector('[data-fc-card]')?.getAttribute('data-page')).toBe('2')

    const origReader = globalThis.FileReader
    const origImage = globalThis.Image
    globalThis.FileReader = class MockWinPasteReader {
      result = 'data:image/png;base64,AAAA'
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      readAsDataURL() {
        queueMicrotask(() => this.onload?.())
      }
    } as unknown as typeof FileReader
    globalThis.Image = class MockWinPasteImg {
      naturalWidth = 400
      naturalHeight = 300
      decoding = ''
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      set src(_v: string) {
        queueMicrotask(() => this.onload?.())
      }
    } as unknown as typeof Image

    try {
      const imgFile = new File(['png'], 'win.png', { type: 'image/png' })
      const winPasteEv = new Event('paste', { bubbles: true, cancelable: true })
      Object.defineProperty(winPasteEv, 'clipboardData', {
        value: {
          items: [{ kind: 'file', type: 'image/png', getAsFile: () => imgFile }],
          files: [imgFile],
          getData: () => '',
        },
      })
      await act(async () => {
        window.dispatchEvent(winPasteEv)
        await new Promise((r) => setTimeout(r, 25))
      })
      expect(container.querySelectorAll('[data-fc-stage-canvas] [data-fc-card-img]')).toHaveLength(
        1,
      )

      act(() => {
        container.querySelector<HTMLElement>('[data-fc-tab="el"]')!.closest('button')!.click()
      })
      const inputEl = container.querySelector<HTMLInputElement>('[data-fc-footnote-author]')!
      expect(inputEl).not.toBeNull()
      const inputPasteEv = new Event('paste', { bubbles: true, cancelable: true })
      Object.defineProperty(inputPasteEv, 'clipboardData', {
        value: {
          items: [{ kind: 'file', type: 'image/png', getAsFile: () => imgFile }],
          files: [imgFile],
          getData: () => '',
        },
      })
      await act(async () => {
        inputEl.dispatchEvent(inputPasteEv)
        await new Promise((r) => setTimeout(r, 25))
      })
      expect(container.querySelectorAll('[data-fc-stage-canvas] [data-fc-card-img]')).toHaveLength(
        1,
      )
    } finally {
      globalThis.FileReader = origReader
      globalThis.Image = origImage
    }
    expect(persisted.length).toBeGreaterThanOrEqual(0)
  })

  it('sets aria-label and title on gallery toggle in both single-page and gallery states', () => {
    const { container, root } = mount()
    const multiCard = createDefaultCard({
      id: 'c_c03_gallery_a11y',
      content: {
        pages: [
          { id: 'p_1', title: '一', markdown: '第一页', images: [] },
          { id: 'p_2', title: '二', markdown: '第二页', images: [] },
        ],
      },
    })

    setLocalePreference('zh-CN')
    act(() => {
      root.render(
        <EditorView
          initialCard={multiCard}
          settings={DEFAULT_SETTINGS}
          customThemes={[]}
          customFonts={[]}
          readOnly={false}
          dark={false}
          onBackHome={() => {}}
          onPersistCard={async () => ({ ok: true, readOnly: false })}
          onUpdateSettings={async () => {}}
        />,
      )
    })

    const galleryBtn = container.querySelector<HTMLButtonElement>('[data-fc-gallery-toggle]')!
    const gridLabel = MESSAGES['zh-CN'].multiPageGridCount(2)
    expect(galleryBtn.getAttribute('aria-label')).toBe(gridLabel)
    expect(galleryBtn.getAttribute('title')).toBe(gridLabel)

    act(() => {
      galleryBtn.click()
    })
    const galleryBtnOn = container.querySelector<HTMLButtonElement>('[data-fc-gallery-toggle]')!
    const singleLabel = MESSAGES['zh-CN'].singlePageViewBtn
    expect(galleryBtnOn.getAttribute('aria-label')).toBe(singleLabel)
    expect(galleryBtnOn.getAttribute('title')).toBe(singleLabel)
  })

  it('sets role="alert" on save error banner when auto-save fails', async () => {
    const { container, root } = mount()
    const card = createDefaultCard({
      id: 'c_save_err_alert',
      title: '初始标题',
      markdown: '正文',
    })

    setLocalePreference('zh-CN')
    act(() => {
      root.render(
        <EditorView
          initialCard={card}
          settings={DEFAULT_SETTINGS}
          customThemes={[]}
          customFonts={[]}
          readOnly={false}
          dark={false}
          onBackHome={() => {}}
          onPersistCard={async () => ({ ok: false, readOnly: false })}
          onUpdateSettings={async () => {}}
        />,
      )
    })

    act(() => {
      const titleEl = container.querySelector<HTMLElement>('[data-fc-card-title]')!
      titleEl.textContent = '触发脏标记'
      titleEl.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
    })
    await act(async () => {
      container
        .querySelector<HTMLButtonElement>(`button[aria-label="${MESSAGES['zh-CN'].backHome}"]`)
        ?.click()
      await Promise.resolve()
      await Promise.resolve()
    })

    const errorBanner = [...container.querySelectorAll<HTMLElement>('div')].find(
      (el) => el.textContent === MESSAGES['zh-CN'].saveErrorBanner,
    )
    expect(errorBanner?.getAttribute('role')).toBe('alert')
  })

  it('keeps measuredHeightPx in EditorExportModal when undo drops card from gallery back to 1 page', () => {
    const { container, root, unmount } = mount()
    const origOffsetDesc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')

    try {
      setLocalePreference('zh-CN')
      Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
        configurable: true,
        get() {
          return this.hasAttribute('data-fc-card') ? 520 : 0
        },
      })

      const autoCard = createDefaultCard({
        id: 'c_n08_undo_gallery',
        size: { preset: 'auto' },
        markdown: '单页自适应测量高度测试',
      })
      act(() => {
        root.render(
          <EditorView
            initialCard={autoCard}
            settings={DEFAULT_SETTINGS}
            customThemes={[]}
            customFonts={[]}
            readOnly={false}
            dark={false}
            onBackHome={() => {}}
            onPersistCard={async () => ({ ok: true, readOnly: false })}
            onUpdateSettings={async () => {}}
          />,
        )
      })

      act(() => {
        container.querySelector<HTMLButtonElement>('[data-fc-add-page]')!.click()
      })
      expect(container.querySelector('[data-fc-gallery-toggle]')).not.toBeNull()

      act(() => {
        container.querySelector<HTMLButtonElement>('[data-fc-gallery-toggle]')!.click()
      })
      expect(container.querySelectorAll('[data-fc-gallery-item]')).toHaveLength(2)

      act(() => {
        window.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true }),
        )
      })
      expect(container.querySelectorAll('[data-fc-gallery-item]')).toHaveLength(0)

      act(() => {
        container.querySelector<HTMLButtonElement>('[data-fc-open-export]')!.click()
      })
      expect(container.textContent).toContain('1080 × 1560 像素')
    } finally {
      unmount()
      if (origOffsetDesc) {
        Object.defineProperty(HTMLElement.prototype, 'offsetHeight', origOffsetDesc)
      } else {
        delete (HTMLElement.prototype as { offsetHeight?: number }).offsetHeight
      }
    }
  })

  it('restores format bar, Cmd+B shortcut, and clears stale galleryMode when undo drops to 1 page', () => {
    const { container, root } = mount()

    setLocalePreference('zh-CN')
    const card = createDefaultCard({
      id: 'c_n08_followup_gallery',
      markdown: '单页正文格式化测试',
    })
    act(() => {
      root.render(
        <EditorView
          initialCard={card}
          settings={DEFAULT_SETTINGS}
          customThemes={[]}
          customFonts={[]}
          readOnly={false}
          dark={false}
          onBackHome={() => {}}
          onPersistCard={async () => ({ ok: true, readOnly: false })}
          onUpdateSettings={async () => {}}
        />,
      )
    })

    act(() => {
      container.querySelector<HTMLButtonElement>('[data-fc-add-page]')!.click()
    })
    expect(container.querySelector('[data-fc-gallery-toggle]')).not.toBeNull()

    act(() => {
      container.querySelector<HTMLButtonElement>('[data-fc-gallery-toggle]')!.click()
    })
    expect(container.querySelectorAll('[data-fc-gallery-item]')).toHaveLength(2)

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true }))
    })
    expect(container.querySelectorAll('[data-fc-gallery-item]')).toHaveLength(0)
    expect(container.querySelector('[data-fc-format-bar]')).not.toBeNull()

    act(() => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'z', metaKey: true, shiftKey: true, bubbles: true }),
      )
    })
    expect(container.querySelectorAll('[data-fc-gallery-item]')).toHaveLength(0)

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true }))
    })
    expect(container.querySelector('[data-fc-format-bar]')).not.toBeNull()

    const richBody = container.querySelector<HTMLElement>('[data-fc-rich-body]')!
    act(() => {
      richBody.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
      richBody.focus()
      const pText = richBody.querySelector('p')?.firstChild
      expect(pText).not.toBeNull()
      const range = document.createRange()
      range.setStart(pText!, 0)
      range.setEnd(pText!, pText!.textContent?.length ?? 0)
      const sel = window.getSelection()!
      sel.removeAllRanges()
      sel.addRange(range)
    })

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', metaKey: true, bubbles: true }))
    })
    expect(richBody.querySelector('strong')?.textContent).toBe('单页正文格式化测试')
  })

  it('targets captured pageId on async image add and flushes title before export readiness check', async () => {
    const { container, root, unmount } = mount()
    const origReader = globalThis.FileReader
    const origImage = globalThis.Image
    const origUpload = cardApi.uploadAsset
    const origGetContext = HTMLCanvasElement.prototype.getContext
    const origToBlob = HTMLCanvasElement.prototype.toBlob
    const origClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
    const origClipboardItem = (globalThis as { ClipboardItem?: unknown }).ClipboardItem
    const savedCards: CardDocument[] = []
    const capturedSvgs: string[] = []

    try {
      setLocalePreference('zh-CN')

      class FakePngReader {
        result = 'data:image/png;base64,iVBORw0KGgo='
        onload: (() => void) | null = null
        readAsDataURL() {
          queueMicrotask(() => this.onload?.())
        }
      }
      class FakeImg {
        naturalWidth = 32
        naturalHeight = 32
        decoding = ''
        onload: (() => void) | null = null
        onerror: (() => void) | null = null
        set src(v: string) {
          if (v.startsWith('data:image/svg+xml')) capturedSvgs.push(v)
          queueMicrotask(() => this.onload?.())
        }
      }
      globalThis.FileReader = FakePngReader as unknown as typeof FileReader
      globalThis.Image = FakeImg as unknown as typeof Image

      let resolveUpload!: (res: {
        readonly ok: true
        readonly hash: string
        readonly fileName: string
        readonly urlPath: string
      }) => void
      cardApi.uploadAsset = () =>
        new Promise((r) => {
          resolveUpload = r
        })

      const multiCard = createDefaultCard({
        id: 'c_unit2_img_race',
        content: {
          pages: [
            { id: 'p_first', title: '一页', markdown: '第一页', images: [] },
            { id: 'p_second', title: '二页', markdown: '第二页', images: [] },
          ],
        },
      })

      act(() => {
        root.render(
          <EditorView
            key="u2-img-race"
            initialCard={multiCard}
            settings={DEFAULT_SETTINGS}
            customThemes={[]}
            customFonts={[]}
            readOnly={false}
            dark={false}
            onBackHome={() => {}}
            onPersistCard={async (c) => {
              savedCards.push(c)
              return { ok: true, readOnly: false }
            }}
            onUpdateSettings={async () => {}}
          />,
        )
      })

      const dropHost =
        container.querySelector<HTMLElement>('[data-fc-stage-canvas]')!.parentElement!
      const dropFile = new File(['png'], 'drop.png', { type: 'image/png' })
      const dropEv = new Event('drop', { bubbles: true, cancelable: true })
      Object.defineProperty(dropEv, 'dataTransfer', {
        value: { types: ['Files'], files: [dropFile] },
      })
      act(() => {
        dropHost.dispatchEvent(dropEv)
      })

      await flush(15)
      const nextBtn = container.querySelector<HTMLButtonElement>('[data-fc-page-next]')!
      act(() => {
        nextBtn.click()
      })

      await act(async () => {
        resolveUpload({
          ok: true,
          hash: 'u2img',
          fileName: 'u2img.png',
          urlPath: '/api/card-studio/assets/u2img.png',
        })
        await new Promise((r) => setTimeout(r, 15))
      })

      const backBtn = container.querySelector<HTMLButtonElement>('button[aria-label="返回首页"]')!
      await act(async () => {
        backBtn.click()
        await Promise.resolve()
      })
      const latestSaved = savedCards[savedCards.length - 1]!
      expect(latestSaved.content.pages[0]?.images).toHaveLength(1)
      expect(latestSaved.content.pages[0]?.images[0]?.src).toBe('/api/card-studio/assets/u2img.png')
      expect(latestSaved.content.pages[1]?.images).toHaveLength(0)

      const orphanFile = new File(['png'], 'orphan.png', { type: 'image/png' })
      const orphanEv = new Event('drop', { bubbles: true, cancelable: true })
      Object.defineProperty(orphanEv, 'dataTransfer', {
        value: { types: ['Files'], files: [orphanFile] },
      })
      act(() => {
        dropHost.dispatchEvent(orphanEv)
      })
      await flush(15)
      const delPageBtn = container.querySelector<HTMLButtonElement>('[data-fc-del-page]')!
      act(() => {
        delPageBtn.click()
      })
      await act(async () => {
        resolveUpload({
          ok: true,
          hash: 'u2orphan',
          fileName: 'u2orphan.png',
          urlPath: '/api/card-studio/assets/u2orphan.png',
        })
        await new Promise((r) => setTimeout(r, 15))
      })
      await act(async () => {
        backBtn.click()
        await Promise.resolve()
      })
      const afterDeleteSaved = savedCards[savedCards.length - 1]!
      expect(afterDeleteSaved.content.pages).toHaveLength(1)
      expect(afterDeleteSaved.content.pages[0]?.images.map((im) => im.src)).toEqual([
        '/api/card-studio/assets/u2img.png',
      ])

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
      ;(globalThis as { ClipboardItem?: unknown }).ClipboardItem = class {
        readonly items: Record<string, Blob>
        constructor(items: Record<string, Blob>) {
          this.items = items
        }
      }
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { write: async () => {} },
      })

      const exportCard = createDefaultCard({
        id: 'c_unit2_flush_title',
        title: 'OldTitle',
        markdown: 'Body',
      })
      act(() => {
        root.render(
          <EditorView
            key="u2-flush-title"
            initialCard={exportCard}
            settings={DEFAULT_SETTINGS}
            customThemes={[]}
            customFonts={[]}
            readOnly={true}
            dark={false}
            onBackHome={() => {}}
            onPersistCard={async () => ({ ok: true, readOnly: true })}
            onUpdateSettings={async () => {}}
          />,
        )
      })
      const titleEl = container.querySelector<HTMLElement>('[data-fc-card-title]')!
      act(() => {
        titleEl.focus()
        titleEl.textContent = 'FlushedLiveTitle'
      })
      expect(document.activeElement).toBe(titleEl)
      act(() => {
        window.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: 'c',
            ctrlKey: true,
            shiftKey: true,
            bubbles: true,
            cancelable: true,
          }),
        )
      })
      await act(async () => {
        await new Promise((r) => setTimeout(r, 120))
      })
      expect(capturedSvgs.length).toBeGreaterThan(0)
      const svgText = decodeURIComponent(capturedSvgs[capturedSvgs.length - 1]!)
      expect(svgText).toContain('FlushedLiveTitle')
    } finally {
      unmount()
      globalThis.FileReader = origReader
      globalThis.Image = origImage
      cardApi.uploadAsset = origUpload
      HTMLCanvasElement.prototype.getContext = origGetContext
      HTMLCanvasElement.prototype.toBlob = origToBlob
      if (origClipboard) {
        Object.defineProperty(navigator, 'clipboard', origClipboard)
      } else {
        Reflect.deleteProperty(navigator, 'clipboard')
      }
      if (origClipboardItem !== undefined) {
        ;(globalThis as { ClipboardItem?: unknown }).ClipboardItem = origClipboardItem
      } else {
        Reflect.deleteProperty(globalThis, 'ClipboardItem')
      }
    }
  })

  it('R2-P2-02: skips redundant persist on Back after autosave already succeeded', async () => {
    vi.useFakeTimers()
    const { container, root, unmount } = mount()
    try {
      setLocalePreference('zh-CN')
      let persistCalls = 0
      let backCalls = 0
      const savedCards: CardDocument[] = []
      const initialCard = createDefaultCard({
        id: 'c_r2_p2_02_autosave',
        title: '初始标题',
        markdown: '初始正文',
      })

      act(() => {
        root.render(
          <EditorView
            initialCard={initialCard}
            settings={DEFAULT_SETTINGS}
            customThemes={[]}
            customFonts={[]}
            readOnly={false}
            dark={false}
            onBackHome={() => {
              backCalls += 1
            }}
            onPersistCard={async (nextCard) => {
              persistCalls += 1
              savedCards.push(nextCard)
              return { ok: true, readOnly: false }
            }}
            onUpdateSettings={async () => {}}
          />,
        )
      })

      const titleEl = container.querySelector<HTMLElement>('[data-fc-card-title]')!
      act(() => {
        titleEl.focus()
        titleEl.textContent = '已自动保存标题'
        titleEl.blur()
      })
      expect(persistCalls).toBe(0)

      await act(async () => {
        await vi.advanceTimersByTimeAsync(540)
      })
      expect(persistCalls).toBe(1)
      expect(savedCards[0]?.title).toBe('已自动保存标题')

      const backBtn = container.querySelector<HTMLButtonElement>('button[aria-label="返回首页"]')!
      await act(async () => {
        backBtn.click()
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(persistCalls).toBe(1)
      expect(backCalls).toBe(1)
    } finally {
      unmount()
      vi.useRealTimers()
    }
  })

  it('R4-P2-01: supports React StrictMode edit and Back without sticking on Saving or leaking act warnings, and clears copy feedback on Escape close', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const origClipboardDesc = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
    const origSaveExport = cardApi.saveExport
    const origImage = globalThis.Image
    const origGetContext = HTMLCanvasElement.prototype.getContext
    const origToBlob = HTMLCanvasElement.prototype.toBlob
    const { container, root, unmount } = mount()
    try {
      setLocalePreference('zh-CN')
      let persistCalls = 0
      let backCalls = 0
      const savedCards: CardDocument[] = []
      const initialCard = createDefaultCard({
        id: 'c_r4_p2_01_strict',
        title: '初始严格标题',
        markdown: '初始正文',
      })

      act(() => {
        root.render(
          <StrictMode>
            <EditorView
              initialCard={initialCard}
              settings={{ ...DEFAULT_SETTINGS, storageMode: 'workspace' }}
              customThemes={[]}
              customFonts={[]}
              readOnly={false}
              dark={false}
              workspaceDir="/Users/x/workspace"
              onBackHome={() => {
                backCalls += 1
              }}
              onPersistCard={async (nextCard) => {
                persistCalls += 1
                await Promise.resolve()
                savedCards.push(nextCard)
                return { ok: true, readOnly: false }
              }}
              onUpdateSettings={async () => {}}
            />
          </StrictMode>,
        )
      })

      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: async () => {},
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
        path: '/Users/x/workspace/cards/exports/strict-card-01.png',
        relativePath: 'cards/exports/strict-card-01.png',
        bytes: 3,
      })

      act(() => {
        container.querySelector<HTMLButtonElement>('[data-fc-open-export]')?.click()
      })
      const saveWsBtn = document.querySelector<HTMLButtonElement>(
        '[data-fc-export-action="workspace"]',
      )!
      await act(async () => {
        saveWsBtn.click()
        await new Promise((r) => setTimeout(r, 80))
      })
      const copyPathBtn = document.querySelector<HTMLButtonElement>('[data-fc-export-copy-path]')!
      await act(async () => {
        copyPathBtn.click()
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(copyPathBtn.getAttribute('data-fc-copy-state')).toBe('copied')

      act(() => {
        window.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
        )
      })
      expect(document.querySelector('[role="dialog"]')).toBeNull()

      act(() => {
        container.querySelector<HTMLButtonElement>('[data-fc-open-export]')?.click()
      })
      expect(document.querySelector('[data-fc-export-status]')).toBeNull()
      await act(async () => {
        document.querySelector<HTMLButtonElement>('[data-fc-export-action="workspace"]')?.click()
        await new Promise((r) => setTimeout(r, 80))
      })
      expect(
        document.querySelector('[data-fc-export-copy-path]')?.getAttribute('data-fc-copy-state'),
      ).toBe('idle')

      act(() => {
        window.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
        )
      })

      const titleEl = container.querySelector<HTMLElement>('[data-fc-card-title]')!
      act(() => {
        titleEl.focus()
        titleEl.textContent = '严格模式已编辑标题'
        titleEl.blur()
      })

      const backBtn = container.querySelector<HTMLButtonElement>('button[aria-label="返回首页"]')!
      await act(async () => {
        backBtn.click()
        await Promise.resolve()
        await Promise.resolve()
      })

      expect(persistCalls).toBe(1)
      expect(savedCards[0]?.title).toBe('严格模式已编辑标题')
      expect(backCalls).toBe(1)
      expect(container.textContent).not.toContain(MESSAGES['zh-CN'].saving)
      expect(errorSpy).not.toHaveBeenCalled()
    } finally {
      errorSpy.mockRestore()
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
})
