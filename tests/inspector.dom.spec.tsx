import { act } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { cardApi } from '../src/client/api-client.ts'
import { setLocalePreference } from '../src/client/i18n.ts'
import { CardRenderer } from '../src/client/studio/CardRenderer.tsx'
import { EditorInspector } from '../src/client/studio/EditorInspector.tsx'
import { EditorView } from '../src/client/studio/EditorView.tsx'
import studioCss from '../src/client/studio/Studio.module.css'
import { StudioApp } from '../src/client/studio/StudioApp.tsx'
import { resolveCardCanvas } from '../src/shared/constants.ts'
import { MESSAGES } from '../src/shared/i18n.ts'
import { formatCardTimestamp } from '../src/shared/lunar.ts'
import {
  type CardDocument,
  type CustomFontEntry,
  createDefaultCard,
  DEFAULT_BRAND,
  DEFAULT_SETTINGS,
  DEFAULT_TYPOGRAPHY,
  resolveCardFootnote,
  type ThemeDefinition,
  type UserSettings,
} from '../src/shared/schema.ts'
import { flush, mount, setupDomHarness, stubHostBridge } from './helpers/dom-harness.ts'

describe('EditorInspector tabs, backdrops, custom gradients, layout sizes, typography, and footnotes', () => {
  setupDomHarness()

  it('supports 40px fontSize ceiling, slider double-click reset, and recent solid colors in EditorInspector', () => {
    const { container, root } = mount()
    let currentCard: CardDocument = createDefaultCard({
      title: '大字号与色板测试',
      markdown: '测试正文内容',
      typography: {
        ...DEFAULT_TYPOGRAPHY,
        fontSize: 34,
        letterSpacing: 0.12,
        lineHeight: 2.1,
        paragraphSpacing: 1.4,
      },
      overrides: {
        background: { type: 'solid', color: '#2F4B6E' },
      },
    })
    const settingsUpdates: Partial<UserSettings>[] = []
    const renderInspector = (tab: 'text' | 'bg') => {
      const canvas = resolveCardCanvas(currentCard.size)
      act(() => {
        root.render(
          <EditorInspector
            tab={tab}
            card={currentCard}
            settings={DEFAULT_SETTINGS}
            activeBrand={DEFAULT_BRAND}
            resolvedFootnote={resolveCardFootnote(currentCard, DEFAULT_BRAND, '扫码')}
            customThemes={[]}
            customFonts={[]}
            canvas={canvas}
            exportDims={{ width: 1080, height: 1440 }}
            pageCount={1}
            activePageIndex={0}
            activePageOverflow={false}
            commit={(updater) => {
              currentCard = updater(currentCard)
            }}
            onAddImages={() => {}}
            onSplitOverflowPage={() => {}}
            onUpdateSettings={async (patch) => {
              settingsUpdates.push(patch)
            }}
          />,
        )
      })
    }

    renderInspector('text')
    const fontSlider = container.querySelector<HTMLInputElement>('[data-fc-slider="fontSize"]')
    expect(fontSlider?.max).toBe('40')
    expect(fontSlider?.value).toBe('34')
    act(() => {
      fontSlider?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    })
    expect(currentCard.typography.fontSize).toBe(DEFAULT_TYPOGRAPHY.fontSize)

    for (const [key, expected] of [
      ['letterSpacing', DEFAULT_TYPOGRAPHY.letterSpacing],
      ['lineHeight', DEFAULT_TYPOGRAPHY.lineHeight],
      ['paragraphSpacing', DEFAULT_TYPOGRAPHY.paragraphSpacing],
    ] as const) {
      const slider = container.querySelector<HTMLInputElement>(`[data-fc-slider="${key}"]`)
      act(() => {
        slider?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
      })
      expect(currentCard.typography[key]).toBe(expected)
    }

    renderInspector('bg')
    const recentSwatches = container.querySelectorAll('[data-fc-recent-color]')
    expect(recentSwatches).toHaveLength(6)
    const secondRecent = container.querySelector<HTMLButtonElement>(
      '[data-fc-recent-color="#3D7A5A"]',
    )
    act(() => {
      secondRecent?.click()
    })
    expect(currentCard.overrides?.background).toEqual({ type: 'solid', color: '#3D7A5A' })
    expect(settingsUpdates.at(-1)?.recentColors?.[0]).toBe('#3D7A5A')

    renderInspector('text')
    const hlButtons = container.querySelectorAll('[data-fc-hl-color]')
    expect(hlButtons).toHaveLength(6)
    const pinkBtn = container.querySelector<HTMLButtonElement>('[data-fc-hl-color="pink"]')
    act(() => {
      pinkBtn?.click()
    })
    expect(currentCard.overrides?.highlightColor).toBe('#F472B6')

    const hlCard = createDefaultCard({
      title: '高亮测试',
      markdown: '这里有==樱粉高亮==文本',
      overrides: { highlightColor: '#F472B6' },
    })
    act(() => {
      root.render(<CardRenderer card={hlCard} editable={false} />)
    })
    const markEl = container.querySelector('mark')
    expect(markEl).not.toBeNull()
    expect(markEl?.textContent).toBe('樱粉高亮')
    const hlRich = container.querySelector<HTMLElement>('[data-fc-rich-body]')
    expect(hlRich?.style.getPropertyValue('--mb')).toContain('244, 114, 182')
  })

  it('clears locked timestampText when switching timestamp to off without leaving undefined properties', () => {
    const { container, root } = mount()
    setLocalePreference('zh-CN')
    let latestCard = createDefaultCard({
      id: 'c_ts_off_clear',
      elements: {
        timestamp: 'date',
        timestampText: '2025.03.12 · 写于上海',
        signature: true,
        showFooter: true,
      },
    })
    const renderElTab = () => {
      act(() => {
        root.render(
          <EditorInspector
            tab="el"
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

    renderElTab()
    expect(container.querySelector<HTMLInputElement>('[data-fc-ts-custom]')?.value).toBe(
      '2025.03.12 · 写于上海',
    )

    const beforeActiveClick = latestCard
    act(() => {
      container.querySelector<HTMLElement>('[data-fc-ts="date"]')?.click()
    })
    expect(latestCard).toBe(beforeActiveClick)
    expect(latestCard.elements.timestampText).toBe('2025.03.12 · 写于上海')

    act(() => {
      container.querySelector<HTMLElement>('[data-fc-ts="off"]')?.click()
    })
    renderElTab()
    expect(latestCard.elements.timestamp).toBe('off')
    expect('timestampText' in latestCard.elements).toBe(false)
    expect(JSON.parse(JSON.stringify(latestCard))).toStrictEqual(latestCard)
    expect(container.querySelector('[data-fc-ts-custom]')).toBeNull()

    act(() => {
      container.querySelector<HTMLElement>('[data-fc-ts="lunar"]')?.click()
    })
    expect(latestCard.elements.timestamp).toBe('lunar')
    expect('timestampText' in latestCard.elements).toBe(false)
  })

  it('shows natural localized date format labels with live formatted preview meta', () => {
    expect(MESSAGES['zh-CN'].elTimestamp).toBe('日期格式')
    expect(MESSAGES['zh-TW'].elTimestamp).toBe('日期格式')
    expect(MESSAGES.en.elTimestamp).toBe('Date Format')
    expect([
      MESSAGES['zh-CN'].tsOffLabel,
      MESSAGES['zh-CN'].tsTimeDateLabel,
      MESSAGES['zh-CN'].tsDateLabel,
      MESSAGES['zh-CN'].tsLocaleDateLabel,
      MESSAGES['zh-CN'].tsLunarLabel,
    ]).toEqual(['关', '含时间', '短日期', '年月日', '农历'])
    expect([
      MESSAGES['zh-TW'].tsOffLabel,
      MESSAGES['zh-TW'].tsTimeDateLabel,
      MESSAGES['zh-TW'].tsDateLabel,
      MESSAGES['zh-TW'].tsLocaleDateLabel,
      MESSAGES['zh-TW'].tsLunarLabel,
    ]).toEqual(['關', '含時間', '短日期', '年月日', '農曆'])
    expect([
      MESSAGES.en.tsOffLabel,
      MESSAGES.en.tsTimeDateLabel,
      MESSAGES.en.tsDateLabel,
      MESSAGES.en.tsLocaleDateLabel,
      MESSAGES.en.tsLunarLabel,
    ]).toEqual(['Off', 'Full', 'Short', 'Long', 'Lunar'])

    const { container, root } = mount()
    const updatedAt = '2025-03-12T08:30:00.000Z'
    setLocalePreference('zh-CN')
    const renderCard = (card: CardDocument) => {
      act(() => {
        root.render(
          <EditorInspector
            tab="el"
            card={card}
            settings={DEFAULT_SETTINGS}
            activeBrand={DEFAULT_BRAND}
            resolvedFootnote={resolveCardFootnote(card, DEFAULT_BRAND, '扫码')}
            customThemes={[]}
            customFonts={[]}
            canvas={resolveCardCanvas(card.size)}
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
    }

    const liveCard = createDefaultCard({
      id: 'c_ts_preview_live',
      updatedAt,
      elements: { timestamp: 'locale-date' },
    })
    renderCard(liveCard)
    expect(container.textContent).toContain('日期格式')
    expect(container.textContent).toContain(formatCardTimestamp(updatedAt, 'locale-date', 'zh-CN'))

    const lockedCard = createDefaultCard({
      id: 'c_ts_preview_locked',
      updatedAt,
      elements: { timestamp: 'date', timestampText: '2025.03.12 · 上海' },
    })
    renderCard(lockedCard)
    expect(container.textContent).toContain('2025.03.12 · 上海')

    const offCard = createDefaultCard({
      id: 'c_ts_preview_off',
      updatedAt,
      elements: { timestamp: 'off' },
    })
    renderCard(offCard)
    expect(container.textContent).not.toContain(formatCardTimestamp(updatedAt, 'date', 'zh-CN'))
  })

  it('clears per-card avatar preview, shows save-default when signature is off, and limits task checkbox hits on both axes', () => {
    const { container, root } = mount()
    let inspCard = createDefaultCard({
      id: 'c_m09_m10',
      elements: {
        signature: true,
        timestamp: 'lunar',
        footnote: { avatarMode: 'image', avatarImage: 'data:image/png;base64,AAA' },
      },
    })
    const patches: Array<Partial<UserSettings>> = []
    const renderInsp = () => {
      act(() => {
        root.render(
          <EditorInspector
            tab="el"
            card={inspCard}
            settings={DEFAULT_SETTINGS}
            activeBrand={DEFAULT_BRAND}
            resolvedFootnote={resolveCardFootnote(inspCard, DEFAULT_BRAND, '扫码')}
            customThemes={[]}
            customFonts={[]}
            canvas={resolveCardCanvas(inspCard.size)}
            exportDims={{ width: 1080, height: 1440 }}
            pageCount={1}
            activePageIndex={0}
            activePageOverflow={false}
            commit={(updater) => {
              inspCard = updater(inspCard)
              renderInsp()
            }}
            onAddImages={() => {}}
            onSplitOverflowPage={() => {}}
            onUpdateSettings={async (p) => {
              patches.push(p)
            }}
          />,
        )
      })
    }
    renderInsp()
    expect(container.querySelector('[data-fc-brand-avatar-preview]')).not.toBeNull()
    act(() => {
      container.querySelector<HTMLButtonElement>('[data-fc-brand-avatar-clear]')?.click()
    })
    expect(inspCard.elements.footnote?.avatarImage).toBeNull()
    expect(container.querySelector('[data-fc-brand-avatar-preview]')).toBeNull()

    inspCard = { ...inspCard, elements: { ...inspCard.elements, signature: false } }
    renderInsp()
    const saveDefaultBtn = container.querySelector<HTMLButtonElement>(
      '[data-fc-footnote-save-default]',
    )
    expect(saveDefaultBtn).not.toBeNull()
    act(() => {
      saveDefaultBtn!.click()
    })
    expect(patches[patches.length - 1]?.defaultTimestamp).toBe('lunar')

    let taskMd = '- [ ] 换行待办项'
    const taskCard = createDefaultCard({
      id: 'c_m11_task',
      typography: { ...DEFAULT_TYPOGRAPHY, fontSize: 16, lineHeight: 1.5 },
      markdown: taskMd,
    })
    act(() => {
      root.render(
        <CardRenderer
          card={taskCard}
          editable={true}
          scale={1}
          onBodyEdit={(next) => {
            taskMd = next
          }}
        />,
      )
    })
    const li = container.querySelector<HTMLElement>('li[data-checked="false"]')!
    li.getBoundingClientRect = () =>
      ({
        left: 100,
        top: 100,
        right: 300,
        bottom: 180,
        width: 200,
        height: 80,
        x: 100,
        y: 100,
        toJSON() {},
      }) as DOMRect
    act(() => {
      li.dispatchEvent(
        new MouseEvent('click', { bubbles: true, cancelable: true, clientX: 112, clientY: 165 }),
      )
    })
    expect(li.dataset.checked).toBe('false')
    expect(taskMd).toBe('- [ ] 换行待办项')

    const vTaskCard = createDefaultCard({
      id: 'c_m11_vtask',
      typography: { ...DEFAULT_TYPOGRAPHY, fontSize: 16, lineHeight: 1.5, direction: 'vertical' },
      markdown: '- [ ] 竖排换行待办',
    })
    act(() => {
      root.render(
        <CardRenderer
          card={vTaskCard}
          editable={true}
          scale={1}
          onBodyEdit={(next) => {
            taskMd = next
          }}
        />,
      )
    })
    const vLi = container.querySelector<HTMLElement>('li[data-checked="false"]')!
    vLi.getBoundingClientRect = () =>
      ({
        left: 100,
        top: 100,
        right: 260,
        bottom: 260,
        width: 160,
        height: 160,
        x: 100,
        y: 100,
        toJSON() {},
      }) as DOMRect
    act(() => {
      vLi.dispatchEvent(
        new MouseEvent('click', { bubbles: true, cancelable: true, clientX: 140, clientY: 112 }),
      )
    })
    expect(vLi.dataset.checked).toBe('false')
    act(() => {
      vLi.dispatchEvent(
        new MouseEvent('click', { bubbles: true, cancelable: true, clientX: 248, clientY: 112 }),
      )
    })
    expect(vLi.dataset.checked).toBe('true')
  })

  it('locks ratio from active draft dimensions, resets image blur to 10, and skips no-op slider dblclick', () => {
    const { container, root } = mount()
    setLocalePreference('zh-CN')
    const customCard = createDefaultCard({
      id: 'c_v3_l07_custom',
      size: { preset: 'custom', customWidth: 1080, customHeight: 1440 },
      overrides: {
        background: {
          type: 'image',
          dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
          blur: 18,
          dim: 0.42,
        },
      },
    })
    let latestCustomCard = customCard
    const commitSpy = vi.fn((updater: (prev: CardDocument) => CardDocument) => {
      latestCustomCard = updater(latestCustomCard)
    })
    const renderCustomInsp = (inspTab: 'layout' | 'bg' | 'text') => {
      act(() => {
        root.render(
          <EditorInspector
            tab={inspTab}
            card={latestCustomCard}
            settings={DEFAULT_SETTINGS}
            activeBrand={DEFAULT_BRAND}
            resolvedFootnote={resolveCardFootnote(latestCustomCard, DEFAULT_BRAND, '扫码')}
            customThemes={[]}
            customFonts={[]}
            canvas={resolveCardCanvas(latestCustomCard.size)}
            exportDims={{ width: 1080, height: 1440 }}
            pageCount={1}
            activePageIndex={0}
            activePageOverflow={false}
            commit={commitSpy}
            onAddImages={() => {}}
            onSplitOverflowPage={() => {}}
            onUpdateSettings={async () => {}}
          />,
        )
      })
    }
    renderCustomInsp('layout')
    const customW = container.querySelector<HTMLInputElement>('[data-fc-custom-w]')!
    const customH = container.querySelector<HTMLInputElement>('[data-fc-custom-h]')!
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    act(() => {
      setter.call(customW, '1200')
      customW.dispatchEvent(new Event('input', { bubbles: true }))
    })
    act(() => {
      container.querySelector<HTMLButtonElement>('[data-fc-custom-lock]')?.click()
    })
    act(() => {
      setter.call(customH, '720')
      customH.dispatchEvent(new Event('input', { bubbles: true }))
      customH.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
    })
    expect(latestCustomCard.size).toEqual({
      preset: 'custom',
      customWidth: 600,
      customHeight: 720,
    })

    renderCustomInsp('bg')
    const blurSlider = container.querySelector<HTMLInputElement>(
      `input[aria-label="${MESSAGES['zh-CN'].imageBlur}"]`,
    )!
    act(() => {
      blurSlider.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    })
    expect(latestCustomCard.overrides?.background).toMatchObject({ type: 'image', blur: 10 })

    commitSpy.mockClear()
    renderCustomInsp('text')
    act(() => {
      container
        .querySelector<HTMLInputElement>('[data-fc-slider="fontSize"]')
        ?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    })
    expect(commitSpy).not.toHaveBeenCalled()
  })

  it('displays custom solid override #HEX in Backdrop summary pill instead of stale theme name', () => {
    const { container, root } = mount()
    setLocalePreference('zh-CN')
    const solidCard = createDefaultCard({
      id: 'c_v3_l12',
      theme: 'tianguang/chenwu',
      overrides: { background: { type: 'solid', color: '#112233' } },
    })
    act(() => {
      root.render(
        <EditorInspector
          tab="bg"
          card={solidCard}
          settings={DEFAULT_SETTINGS}
          activeBrand={DEFAULT_BRAND}
          resolvedFootnote={resolveCardFootnote(solidCard, DEFAULT_BRAND, '扫码')}
          customThemes={[]}
          customFonts={[]}
          canvas={resolveCardCanvas(solidCard.size)}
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
    expect(container.textContent).toContain('#112233')
    expect(container.textContent).not.toContain('晨雾')
  })

  it('checks symmetric prop keys in EditorInspector memo comparator when optional props are added on rerender', async () => {
    const origUploadAsset = cardApi.uploadAsset
    const origFileReader = globalThis.FileReader
    const origImage = globalThis.Image
    const { container, root, unmount } = mount()
    try {
      setLocalePreference('zh-CN')
      const inspectorCard = createDefaultCard({
        id: 'c_wc_insp',
        title: 'Inspector',
        overrides: {
          background: {
            type: 'image',
            dataUrl: 'https://example.invalid/bg.png',
            blur: 0,
            dim: 0,
          },
        },
      })
      const inspectorCanvas = resolveCardCanvas(inspectorCard.size)
      const inspectorFootnote = resolveCardFootnote(inspectorCard, DEFAULT_BRAND, '扫码查看')
      const emptyThemes: readonly ThemeDefinition[] = []
      const emptyFonts: readonly CustomFontEntry[] = []
      const exportDims = { width: 1080, height: 1440 } as const
      const noop = () => {}
      const noopAsync = async () => {}

      act(() => {
        root.render(
          <EditorInspector
            tab="text"
            card={inspectorCard}
            settings={DEFAULT_SETTINGS}
            activeBrand={DEFAULT_BRAND}
            resolvedFootnote={inspectorFootnote}
            customThemes={emptyThemes}
            customFonts={emptyFonts}
            canvas={inspectorCanvas}
            exportDims={exportDims}
            pageCount={1}
            activePageIndex={0}
            activePageOverflow={false}
            commit={noop}
            onAddImages={noop}
            onSplitOverflowPage={noop}
            onUpdateSettings={noopAsync}
          />,
        )
      })
      expect(container.querySelector('[data-fc-open-font-settings]')).toBeNull()

      act(() => {
        root.render(
          <EditorInspector
            tab="text"
            card={inspectorCard}
            settings={DEFAULT_SETTINGS}
            activeBrand={DEFAULT_BRAND}
            resolvedFootnote={inspectorFootnote}
            customThemes={emptyThemes}
            customFonts={emptyFonts}
            canvas={inspectorCanvas}
            exportDims={exportDims}
            pageCount={1}
            activePageIndex={0}
            activePageOverflow={false}
            commit={noop}
            onAddImages={noop}
            onSplitOverflowPage={noop}
            onUpdateSettings={noopAsync}
            onOpenFontSettings={noop}
          />,
        )
      })
      expect(container.querySelector('[data-fc-open-font-settings]')).not.toBeNull()

      class FakeReader {
        result = 'data:image/png;base64,iVBORw0KGgo='
        onload: (() => void) | null = null
        onerror: (() => void) | null = null
        readAsDataURL() {
          queueMicrotask(() => this.onload?.())
        }
      }
      class FakeImage {
        naturalWidth = 100
        naturalHeight = 100
        onload: (() => void) | null = null
        onerror: (() => void) | null = null
        set src(_v: string) {
          queueMicrotask(() => this.onload?.())
        }
      }
      globalThis.FileReader = FakeReader as unknown as typeof FileReader
      globalThis.Image = FakeImage as unknown as typeof Image
      let uploadCalls = 0
      cardApi.uploadAsset = async () => {
        uploadCalls += 1
        return { ok: true, hash: 'h', fileName: 'h.png', urlPath: '/api/card-studio/assets/h.png' }
      }

      act(() => {
        root.render(
          <EditorInspector
            tab="bg"
            card={inspectorCard}
            settings={DEFAULT_SETTINGS}
            activeBrand={DEFAULT_BRAND}
            resolvedFootnote={inspectorFootnote}
            customThemes={emptyThemes}
            customFonts={emptyFonts}
            canvas={inspectorCanvas}
            exportDims={exportDims}
            pageCount={1}
            activePageIndex={0}
            activePageOverflow={false}
            commit={noop}
            onAddImages={noop}
            onSplitOverflowPage={noop}
            onUpdateSettings={noopAsync}
          />,
        )
      })
      act(() => {
        root.render(
          <EditorInspector
            tab="bg"
            card={inspectorCard}
            settings={DEFAULT_SETTINGS}
            activeBrand={DEFAULT_BRAND}
            resolvedFootnote={inspectorFootnote}
            customThemes={emptyThemes}
            customFonts={emptyFonts}
            canvas={inspectorCanvas}
            exportDims={exportDims}
            pageCount={1}
            activePageIndex={0}
            activePageOverflow={false}
            readOnly={true}
            commit={noop}
            onAddImages={noop}
            onSplitOverflowPage={noop}
            onUpdateSettings={noopAsync}
          />,
        )
      })
      const bgFileInput = container.querySelector<HTMLInputElement>('input[accept="image/*"]')!
      const pngFile = new File(['png'], 'bg.png', { type: 'image/png' })
      Object.defineProperty(bgFileInput, 'files', { configurable: true, value: [pngFile] })
      await act(async () => {
        bgFileInput.dispatchEvent(new Event('change', { bubbles: true }))
        await new Promise((r) => setTimeout(r, 15))
      })
      expect(uploadCalls).toBe(0)
    } finally {
      unmount()
      cardApi.uploadAsset = origUploadAsset
      globalThis.FileReader = origFileReader
      globalThis.Image = origImage
    }
  })

  it('edits 2-3 custom gradient stops, angle, and reverse in EditorInspector, saves favorite to My Backdrops, and deletes while preserving card gradient', async () => {
    const { container, root } = mount()
    setLocalePreference('zh-CN')
    let latestCard = createDefaultCard({
      id: 'c_custom_grad',
      theme: 'tianguang/chenwu',
      markdown: '自定义渐变测试',
    })
    let savedThemes: ThemeDefinition[] = []
    const toasts: string[] = []
    const renderInsp = () => {
      act(() => {
        root.render(
          <EditorInspector
            tab="bg"
            card={latestCard}
            settings={DEFAULT_SETTINGS}
            activeBrand={DEFAULT_BRAND}
            resolvedFootnote={resolveCardFootnote(latestCard, DEFAULT_BRAND, '扫码')}
            customThemes={savedThemes}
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
            onSaveTheme={async (theme) => {
              savedThemes = [theme, ...savedThemes]
              return theme
            }}
            onDeleteTheme={async (id) => {
              savedThemes = savedThemes.filter((t) => t.id !== id)
            }}
            onShowToast={(text) => toasts.push(text)}
          />,
        )
      })
    }

    renderInsp()
    const stop0 = container.querySelector<HTMLInputElement>('[data-fc-grad-stop="0"]')!
    expect(stop0).not.toBeNull()
    expect(stop0.value.toUpperCase()).toBe('#DDD4F6')
    expect(container.querySelectorAll('[data-fc-grad-stop]')).toHaveLength(3)

    const delMid = container.querySelector<HTMLButtonElement>('[data-fc-grad-del-stop]')!
    expect(delMid).not.toBeNull()
    act(() => {
      delMid.click()
    })
    renderInsp()
    expect(latestCard.overrides?.background).toEqual({
      type: 'linear',
      angle: 135,
      stops: ['#DDD4F6', '#F9F1CF'],
    })
    expect(container.querySelectorAll('[data-fc-grad-stop]')).toHaveLength(2)

    const addMid = container.querySelector<HTMLButtonElement>('[data-fc-grad-add-stop]')!
    expect(addMid).not.toBeNull()
    act(() => {
      addMid.click()
    })
    renderInsp()
    expect(latestCard.overrides?.background?.type).toBe('linear')
    if (latestCard.overrides?.background?.type === 'linear') {
      expect(latestCard.overrides.background.stops).toHaveLength(3)
    }

    const stopsBeforeReverse =
      latestCard.overrides?.background?.type === 'linear'
        ? [...latestCard.overrides.background.stops]
        : []
    const revBtn = container.querySelector<HTMLButtonElement>('[data-fc-grad-reverse]')!
    act(() => {
      revBtn.click()
    })
    renderInsp()
    if (latestCard.overrides?.background?.type === 'linear') {
      expect(latestCard.overrides.background.stops).toEqual([...stopsBeforeReverse].reverse())
    }

    const angle90 = container.querySelector<HTMLButtonElement>('[data-fc-grad-angle="90"]')!
    act(() => {
      angle90.click()
    })
    renderInsp()
    if (latestCard.overrides?.background?.type === 'linear') {
      expect(latestCard.overrides.background.angle).toBe(90)
    }

    const saveBtn = container.querySelector<HTMLButtonElement>('[data-fc-grad-save]')!
    expect(saveBtn.disabled).toBe(false)
    await act(async () => {
      saveBtn.click()
    })
    renderInsp()
    expect(savedThemes).toHaveLength(1)
    expect(latestCard.theme).toBe(savedThemes[0]!.id)
    expect(latestCard.overrides?.background).toBeUndefined()
    expect(toasts.some((t) => t.includes('我的背景'))).toBe(true)

    const saveBtnAfter = container.querySelector<HTMLButtonElement>('[data-fc-grad-save]')!
    expect(saveBtnAfter.disabled).toBe(true)

    const savedId = savedThemes[0]!.id
    const savedBg = savedThemes[0]!.background
    const delFavBtn = container.querySelector<HTMLButtonElement>(
      `[data-fc-custom-theme-del="${savedId}"]`,
    )!
    expect(delFavBtn).not.toBeNull()
    await act(async () => {
      delFavBtn.click()
    })
    renderInsp()
    expect(savedThemes).toHaveLength(0)
    expect(latestCard.overrides?.background).toEqual(savedBg)
  })

  it('preserves React list keys on custom theme swatches when readOnly or onDeleteTheme is absent', () => {
    const { root, unmount } = mount()
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const customTheme: ThemeDefinition = {
      schema: 1,
      id: 'custom/c01_ro',
      name: { 'zh-CN': '只读自定', 'zh-TW': '唯讀自訂', en: 'ReadOnly Custom' },
      series: 'custom',
      background: { type: 'linear', angle: 120, stops: ['#112233', '#445566'] },
      tone: 'dark',
      ink: '#F4F4F5',
      inkMuted: '#A1A1AA',
      accent: '#60A5FA',
      surface: { fill: '#18181B', opacity: 0.88 },
    }
    const card = createDefaultCard({ id: 'c_c01_ro', theme: customTheme.id, markdown: '只读主题' })

    try {
      setLocalePreference('zh-CN')
      act(() => {
        root.render(
          <EditorInspector
            tab="bg"
            card={card}
            settings={DEFAULT_SETTINGS}
            activeBrand={DEFAULT_BRAND}
            resolvedFootnote={resolveCardFootnote(card, DEFAULT_BRAND, '扫码')}
            customThemes={[customTheme]}
            customFonts={[]}
            canvas={resolveCardCanvas(card.size)}
            exportDims={{ width: 1080, height: 1440 }}
            pageCount={1}
            activePageIndex={0}
            activePageOverflow={false}
            readOnly={true}
            commit={() => {}}
            onAddImages={() => {}}
            onSplitOverflowPage={() => {}}
            onUpdateSettings={async () => {}}
            onDeleteTheme={async () => true}
          />,
        )
      })

      act(() => {
        root.render(
          <EditorInspector
            tab="bg"
            card={card}
            settings={DEFAULT_SETTINGS}
            activeBrand={DEFAULT_BRAND}
            resolvedFootnote={resolveCardFootnote(card, DEFAULT_BRAND, '扫码')}
            customThemes={[customTheme]}
            customFonts={[]}
            canvas={resolveCardCanvas(card.size)}
            exportDims={{ width: 1080, height: 1440 }}
            pageCount={1}
            activePageIndex={0}
            activePageOverflow={false}
            readOnly={false}
            commit={() => {}}
            onAddImages={() => {}}
            onSplitOverflowPage={() => {}}
            onUpdateSettings={async () => {}}
          />,
        )
      })

      const keyWarnings = errSpy.mock.calls.filter((args) =>
        args.some((a) => typeof a === 'string' && /unique "key" prop/.test(a)),
      )
      expect(keyWarnings).toEqual([])
    } finally {
      unmount()
      errSpy.mockRestore()
    }
  })

  it('guards failed/override theme delete, syncs StudioApp/EditorView and scrubs Undo history, caps gradAngle at 355, locks double save, and disables save on solid', async () => {
    const { container, root, unmount } = mount()
    container.setAttribute('data-fc-studio', '')
    const origListCards = cardApi.listCards
    const origGetSettings = cardApi.getSettings
    const origListThemes = cardApi.listCustomThemes
    const origListFonts = cardApi.listFonts
    const origDeleteTheme = cardApi.deleteCustomTheme
    const origSaveCard = cardApi.saveCard

    const customGradBg = {
      type: 'linear' as const,
      angle: 120,
      stops: ['#112233', '#445566'],
    }
    const customTheme: ThemeDefinition = {
      schema: 1,
      id: 'custom/w3_grad',
      name: { 'zh-CN': 'Wave3 渐变', 'zh-TW': 'Wave3 漸變', en: 'Wave3 Grad' },
      series: 'custom',
      background: customGradBg,
      tone: 'dark',
      ink: '#F4F4F5',
      inkMuted: '#A1A1AA',
      accent: '#60A5FA',
      surface: { fill: '#18181B', opacity: 0.88 },
    }
    const overrideSolidBg = { type: 'solid' as const, color: '#ABCDEF' }

    try {
      setLocalePreference('zh-CN')
      let inspCard = createDefaultCard({
        id: 'c_w3_insp_f01',
        theme: customTheme.id,
        markdown: '自定义主题删除保护',
      })
      const failToasts: string[] = []
      let resolveDoubleSave!: (t: ThemeDefinition | null) => void
      let saveCallCount = 0

      const renderInsp = (
        onDelete: (id: string) => Promise<boolean>,
        onSave?: (t: ThemeDefinition) => Promise<ThemeDefinition | null>,
      ) => {
        act(() => {
          root.render(
            <EditorInspector
              tab="bg"
              card={inspCard}
              settings={DEFAULT_SETTINGS}
              activeBrand={DEFAULT_BRAND}
              resolvedFootnote={resolveCardFootnote(inspCard, DEFAULT_BRAND, '扫码')}
              customThemes={[customTheme]}
              customFonts={[]}
              canvas={resolveCardCanvas(inspCard.size)}
              exportDims={{ width: 1080, height: 1440 }}
              pageCount={1}
              activePageIndex={0}
              activePageOverflow={false}
              commit={(updater) => {
                inspCard = updater(inspCard)
              }}
              onAddImages={() => {}}
              onSplitOverflowPage={() => {}}
              onUpdateSettings={async () => {}}
              onSaveTheme={onSave}
              onDeleteTheme={onDelete}
              onShowToast={(text) => failToasts.push(text)}
            />,
          )
        })
      }

      renderInsp(async () => false)
      const angleSlider = container.querySelector<HTMLInputElement>(
        'input[type="range"][data-fc-slider="gradAngle"]',
      )!
      expect(angleSlider.max).toBe('355')

      await act(async () => {
        container
          .querySelector<HTMLButtonElement>(`[data-fc-custom-theme-del="${customTheme.id}"]`)!
          .click()
      })
      expect(inspCard.theme).toBe(customTheme.id)
      expect(inspCard.overrides?.background).toBeUndefined()
      expect(failToasts).toContain(MESSAGES['zh-CN'].actionFailed)

      inspCard = createDefaultCard({
        id: 'c_w3_solid_over_linear',
        theme: 'tianguang/chenwu',
        overrides: { background: { type: 'solid', color: '#225588' } },
      })
      renderInsp(async () => true)
      const gradTabOnBuiltIn =
        container.querySelector<HTMLButtonElement>('[data-fc-bgmode="grad"]')!
      act(() => {
        gradTabOnBuiltIn.click()
      })
      expect(container.querySelector<HTMLButtonElement>('[data-fc-grad-save]')!.disabled).toBe(true)

      inspCard = {
        ...inspCard,
        theme: customTheme.id,
        overrides: { background: overrideSolidBg },
      }
      renderInsp(
        async () => true,
        () => {
          saveCallCount += 1
          return new Promise<ThemeDefinition | null>((res) => {
            resolveDoubleSave = res
          })
        },
      )

      const gradTabBtn = container.querySelector<HTMLButtonElement>('[data-fc-bgmode="grad"]')!
      act(() => {
        gradTabBtn.click()
      })
      const saveOnSolid = container.querySelector<HTMLButtonElement>('[data-fc-grad-save]')!
      expect(saveOnSolid.disabled).toBe(true)

      await act(async () => {
        container
          .querySelector<HTMLButtonElement>(`[data-fc-custom-theme-del="${customTheme.id}"]`)!
          .click()
      })
      expect(inspCard.theme).toBe('mose/yantai')
      expect(inspCard.overrides?.background).toEqual(overrideSolidBg)

      inspCard = createDefaultCard({
        id: 'c_w3_double_save',
        theme: 'tianguang/chenwu',
        overrides: { background: { type: 'linear', angle: 45, stops: ['#AA1122', '#334455'] } },
      })
      renderInsp(
        async () => true,
        () => {
          saveCallCount += 1
          return new Promise<ThemeDefinition | null>((res) => {
            resolveDoubleSave = res
          })
        },
      )
      const saveGradBtn = container.querySelector<HTMLButtonElement>('[data-fc-grad-save]')!
      expect(saveGradBtn.disabled).toBe(false)
      act(() => {
        saveGradBtn.click()
        saveGradBtn.click()
      })
      expect(saveCallCount).toBe(1)
      await act(async () => {
        resolveDoubleSave(null)
        await Promise.resolve()
      })

      stubHostBridge({
        getWorkspaceDir: () => `/tmp/w3-f01-${Date.now()}`,
      })
      const studioCard = createDefaultCard({
        id: 'c_w3_studio_f01',
        title: '主题跨视图同步',
        theme: 'tianguang/chenwu',
        markdown: '初始正文',
      })
      let serverCards = [studioCard]
      let serverThemes = [customTheme]
      cardApi.listCards = async () => ({ ok: true, cards: serverCards, readOnly: false })
      cardApi.getSettings = async () => ({
        ok: true,
        settings: { ...DEFAULT_SETTINGS, storageMode: 'workspace', language: 'zh-CN' },
        readOnly: false,
      })
      cardApi.listCustomThemes = async () => ({ ok: true, themes: serverThemes })
      cardApi.listFonts = async () => ({ ok: true, fonts: [], totalBytes: 0 })
      cardApi.saveCard = async (c) => {
        serverCards = [c, ...serverCards.filter((x) => x.id !== c.id)]
        return {
          ok: true,
          card: c,
          path: `/tmp/${c.id}.json`,
          relativePath: `${c.id}.json`,
          persisted: true,
          readOnly: false,
        }
      }
      cardApi.deleteCustomTheme = async (id) => {
        serverThemes = serverThemes.filter((t) => t.id !== id)
        return { ok: true, themes: serverThemes }
      }

      await act(async () => {
        root.render(<StudioApp key="w3-f01-studio" />)
        await new Promise((r) => setTimeout(r, 30))
      })
      act(() => {
        container
          .querySelector<HTMLElement>('[data-fc-home-card="c_w3_studio_f01"] [role="button"]')!
          .click()
      })
      act(() => {
        container
          .querySelector<HTMLButtonElement>(`[data-fc-theme-swatch="${customTheme.id}"]`)!
          .click()
      })
      const cardEl = container.querySelector<HTMLElement>('[data-fc-card="c_w3_studio_f01"]')!
      expect(cardEl.style.backgroundImage).toContain('120deg')

      act(() => {
        container.querySelector<HTMLElement>('[data-fc-tab="layout"]')!.closest('button')!.click()
      })
      act(() => {
        container.querySelector<HTMLButtonElement>('[data-fc-template="note"]')!.click()
      })
      expect(cardEl.getAttribute('data-template')).toBe('note')

      act(() => {
        window.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true }),
        )
      })
      expect(cardEl.getAttribute('data-template')).toBe('article')
      expect(cardEl.style.backgroundImage).toContain('120deg')

      act(() => {
        container.querySelector<HTMLElement>('[data-fc-tab="text"]')!.closest('button')!.click()
      })
      await act(async () => {
        container.querySelector<HTMLButtonElement>('[data-fc-open-font-settings]')!.click()
        await new Promise((r) => setTimeout(r, 20))
      })
      const settingsDeleteBtn = [
        ...container.querySelectorAll<HTMLButtonElement>(
          `button[aria-label="${MESSAGES['zh-CN'].deleteCard}"]`,
        ),
      ].find((b) => !b.closest('[hidden]'))!
      await act(async () => {
        settingsDeleteBtn.click()
        await new Promise((r) => setTimeout(r, 20))
      })
      const settingsBackBtn = [
        ...container.querySelectorAll<HTMLButtonElement>('header button'),
      ].find((b) => !b.closest('[hidden]'))!
      act(() => {
        settingsBackBtn.click()
      })
      const restoredCard = container.querySelector<HTMLElement>('[data-fc-card="c_w3_studio_f01"]')!
      expect(restoredCard.style.backgroundImage).toContain('120deg')
      expect(restoredCard.getAttribute('data-template')).toBe('article')
      expect(serverCards[0]!.theme).toBe('mose/yantai')
      expect(serverCards[0]!.overrides?.background).toEqual(customGradBg)

      act(() => {
        window.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true }),
        )
      })
      const afterUndoCard = container.querySelector<HTMLElement>(
        '[data-fc-card="c_w3_studio_f01"]',
      )!
      expect(afterUndoCard.style.backgroundImage).toContain('135deg')
      expect(afterUndoCard.style.backgroundImage).not.toContain('120deg')

      act(() => {
        window.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: 'z',
            metaKey: true,
            shiftKey: true,
            bubbles: true,
          }),
        )
      })
      expect(afterUndoCard.style.backgroundImage).toContain('120deg')
      expect(afterUndoCard.getAttribute('data-template')).toBe('article')

      act(() => {
        window.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: 'z',
            metaKey: true,
            shiftKey: true,
            bubbles: true,
          }),
        )
      })
      expect(afterUndoCard.style.backgroundImage).toContain('120deg')
      expect(afterUndoCard.getAttribute('data-template')).toBe('note')
      expect(container.querySelector(`[data-fc-theme-swatch="${customTheme.id}"]`)).toBeNull()

      const deletedRef: { current: ((theme: ThemeDefinition) => void) | null } = { current: null }
      const persistedOnDelete: CardDocument[] = []
      act(() => {
        root.render(
          <EditorView
            key="w3-f01-persist"
            initialCard={createDefaultCard({
              id: 'c_w3_f01_persist',
              theme: customTheme.id,
              markdown: '删除自定义主题持久化',
            })}
            settings={DEFAULT_SETTINGS}
            customThemes={[customTheme]}
            customFonts={[]}
            readOnly={false}
            dark={false}
            onBackHome={() => {}}
            onPersistCard={async (c) => {
              persistedOnDelete.push(c)
              return { ok: true, readOnly: false }
            }}
            onUpdateSettings={async () => {}}
            onThemeDeletedRef={deletedRef}
          />,
        )
      })
      act(() => {
        deletedRef.current!(customTheme)
      })
      await act(async () => {
        container
          .querySelector<HTMLButtonElement>(`button[aria-label="${MESSAGES['zh-CN'].backHome}"]`)!
          .click()
        await Promise.resolve()
      })
      expect(persistedOnDelete).toHaveLength(1)
      expect(persistedOnDelete[0]!.theme).toBe('mose/yantai')
      expect(persistedOnDelete[0]!.overrides?.background).toEqual(customGradBg)
    } finally {
      unmount()
      await flush(20)
      cardApi.listCards = origListCards
      cardApi.getSettings = origGetSettings
      cardApi.listCustomThemes = origListThemes
      cardApi.listFonts = origListFonts
      cardApi.deleteCustomTheme = origDeleteTheme
      cardApi.saveCard = origSaveCard
    }
  })

  it('displays photo backdrop label and swatch in EditorInspector when background override is an image', () => {
    const { container, root } = mount()
    const bgDataUrl = 'data:image/png;base64,AAA'

    setLocalePreference('zh-CN')
    const photoCard = createDefaultCard({
      id: 'c_n05',
      theme: 'tianguang/chenwu',
      overrides: {
        background: { type: 'image', dataUrl: bgDataUrl, blur: 10, dim: 0.42 },
      },
    })
    act(() => {
      root.render(
        <EditorInspector
          tab="bg"
          card={photoCard}
          settings={DEFAULT_SETTINGS}
          activeBrand={DEFAULT_BRAND}
          resolvedFootnote={resolveCardFootnote(photoCard, DEFAULT_BRAND, '扫码')}
          customThemes={[]}
          customFonts={[]}
          canvas={resolveCardCanvas(photoCard.size)}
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
    const summaryBar = container.querySelector<HTMLElement>(`.${studioCss.iTb}`)!
    const summarySwatch = summaryBar.querySelector<HTMLElement>('div > span:first-child')!
    const summaryLabel = summaryBar.querySelector<HTMLElement>('div > span:last-child')!
    expect(summaryLabel.textContent).toBe(MESSAGES['zh-CN'].bgImage)
    expect(summarySwatch.style.backgroundImage).toContain(bgDataUrl)
    expect(summarySwatch.style.backgroundSize).toBe('cover')
  })

  it('sets non-empty aria-labels reusing existing captions on footnote, QR, and hex color inputs in EditorInspector', () => {
    const { container, root } = mount()

    setLocalePreference('zh-CN')
    const card = createDefaultCard({
      id: 'c_n07',
      elements: {
        signature: true,
        qrcode: 'https://deepseek.com',
      },
    })

    const renderInsp = (tab: 'bg' | 'el') => {
      act(() => {
        root.render(
          <EditorInspector
            tab={tab}
            card={card}
            settings={DEFAULT_SETTINGS}
            activeBrand={DEFAULT_BRAND}
            resolvedFootnote={resolveCardFootnote(card, DEFAULT_BRAND, '扫码')}
            customThemes={[]}
            customFonts={[]}
            canvas={resolveCardCanvas(card.size)}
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
    }

    renderInsp('el')
    expect(
      container
        .querySelector<HTMLInputElement>('[data-fc-footnote-author]')
        ?.getAttribute('aria-label'),
    ).toBe(MESSAGES['zh-CN'].settingsBrandAuthor)
    expect(
      container
        .querySelector<HTMLInputElement>('[data-fc-footnote-handle]')
        ?.getAttribute('aria-label'),
    ).toBe(MESSAGES['zh-CN'].settingsBrandHandle)
    expect(
      container
        .querySelector<HTMLInputElement>('[data-fc-footnote-text]')
        ?.getAttribute('aria-label'),
    ).toBe(MESSAGES['zh-CN'].footnoteTextLabel)
    expect(
      container.querySelector<HTMLInputElement>('[data-fc-qr-input]')?.getAttribute('aria-label'),
    ).toBe(MESSAGES['zh-CN'].elQrCode)
    expect(
      container.querySelector<HTMLInputElement>('[data-fc-qr-label]')?.getAttribute('aria-label'),
    ).toBe(MESSAGES['zh-CN'].footnoteQrLabel)

    renderInsp('bg')
    act(() => {
      container.querySelector<HTMLButtonElement>('[data-fc-bgmode="solid"]')!.click()
    })
    expect(
      container.querySelector<HTMLInputElement>('[data-fc-hex-input]')?.getAttribute('aria-label'),
    ).toBe(MESSAGES['zh-CN'].customHexLabel)
  })

  it('clears pending InspectorElementsTab and InspectorBackdropTab timers on unmount', async () => {
    vi.useFakeTimers()
    const elMount = mount()
    const bgMount = mount()
    const elContainer = elMount.container
    const bgContainer = bgMount.container
    const elRoot = elMount.root
    const bgRoot = bgMount.root

    try {
      setLocalePreference('zh-CN')
      const elCard = createDefaultCard({
        id: 'c_r2_p1_02_el',
        elements: { signature: true, timestamp: 'date' },
      })
      const elUpdates: Array<Partial<UserSettings>> = []
      act(() => {
        elRoot.render(
          <EditorInspector
            tab="el"
            card={elCard}
            settings={DEFAULT_SETTINGS}
            activeBrand={DEFAULT_BRAND}
            resolvedFootnote={resolveCardFootnote(elCard, DEFAULT_BRAND, '扫码')}
            customThemes={[]}
            customFonts={[]}
            canvas={resolveCardCanvas(elCard.size)}
            exportDims={{ width: 1080, height: 1440 }}
            pageCount={1}
            activePageIndex={0}
            activePageOverflow={false}
            commit={() => {}}
            onAddImages={() => {}}
            onSplitOverflowPage={() => {}}
            onUpdateSettings={async (patch) => {
              elUpdates.push(patch)
            }}
          />,
        )
      })

      const timersBeforeEl = vi.getTimerCount()
      const saveDefaultBtn = elContainer.querySelector<HTMLButtonElement>(
        '[data-fc-footnote-save-default]',
      )!
      act(() => {
        saveDefaultBtn.click()
      })
      expect(elUpdates).toHaveLength(1)
      expect(saveDefaultBtn.textContent).toBe(MESSAGES['zh-CN'].footnoteSavedToast)
      expect(vi.getTimerCount()).toBe(timersBeforeEl + 1)

      elMount.unmount()
      expect(vi.getTimerCount()).toBe(timersBeforeEl)
      await vi.advanceTimersByTimeAsync(2500)
      expect(elUpdates).toHaveLength(1)

      const solidCard = createDefaultCard({
        id: 'c_r2_p1_02_bg',
        overrides: { background: { type: 'solid', color: '#112233' } },
      })
      const bgUpdates: Array<Partial<UserSettings>> = []
      act(() => {
        bgRoot.render(
          <EditorInspector
            tab="bg"
            card={solidCard}
            settings={{ ...DEFAULT_SETTINGS, recentColors: ['#C8452D'] }}
            activeBrand={DEFAULT_BRAND}
            resolvedFootnote={resolveCardFootnote(solidCard, DEFAULT_BRAND, '扫码')}
            customThemes={[]}
            customFonts={[]}
            canvas={resolveCardCanvas(solidCard.size)}
            exportDims={{ width: 1080, height: 1440 }}
            pageCount={1}
            activePageIndex={0}
            activePageOverflow={false}
            commit={() => {}}
            onAddImages={() => {}}
            onSplitOverflowPage={() => {}}
            onUpdateSettings={async (patch) => {
              bgUpdates.push(patch)
            }}
          />,
        )
      })

      const timersBeforeBg = vi.getTimerCount()
      const colorInput = bgContainer.querySelector<HTMLInputElement>('input[type="color"]')!
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
      act(() => {
        setter.call(colorInput, '#445566')
        colorInput.dispatchEvent(new Event('input', { bubbles: true }))
      })
      expect(bgUpdates).toHaveLength(0)
      expect(vi.getTimerCount()).toBe(timersBeforeBg + 1)

      bgMount.unmount()
      expect(vi.getTimerCount()).toBe(timersBeforeBg)
      await vi.advanceTimersByTimeAsync(500)
      expect(bgUpdates).toHaveLength(0)
    } finally {
      elMount.unmount()
      bgMount.unmount()
      vi.useRealTimers()
    }
  })
})
