import { Modal, SegmentedTabs, Tag } from '@deepseek-ai/dsh-client-ui-primitives'
import { act, StrictMode } from 'react'
import type { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'
import { cardApi } from '../src/client/api-client.ts'
import { useDebouncedCallback } from '../src/client/dom-hooks.ts'
import { setLocalePreference } from '../src/client/i18n.ts'
import { apply as applyClientPlugin } from '../src/client/index.ts'
import { BrandSealIcon } from '../src/client/shell/BrandIcon.tsx'
import { LazySettingsSection } from '../src/client/shell/LazySettingsSection.tsx'
import { CardRenderer } from '../src/client/studio/CardRenderer.tsx'
import { EditorExportModal } from '../src/client/studio/EditorExportModal.tsx'
import { EditorInspector } from '../src/client/studio/EditorInspector.tsx'
import { EditorView } from '../src/client/studio/EditorView.tsx'
import { buildExportFileName, rasterizeCardElement } from '../src/client/studio/exporter.ts'
import { ensureCustomFontFaces } from '../src/client/studio/font-loader.ts'
import { HomeView } from '../src/client/studio/HomeView.tsx'
import { processAndUploadImage } from '../src/client/studio/image-upload.ts'
import { SettingsView } from '../src/client/studio/SettingsView.tsx'
import studioCss from '../src/client/studio/Studio.module.css'
import {
  EmbeddedSettingsSection,
  runSettingsUpdate,
  StudioApp,
} from '../src/client/studio/StudioApp.tsx'
import { localizeExportError } from '../src/client/studio/studio-utils.ts'
import { ColorWell, dshSvg, StudioTopBar } from '../src/client/studio/ui-kit.tsx'
import {
  getHostBridge,
  getSettingsVersionSnapshot,
  notifySettingsChanged,
  setHostBridge,
  useForeignSettingsVersion,
} from '../src/client/studio-bus.ts'
import { API_ROUTES, resolveCardCanvas } from '../src/shared/constants.ts'
import { MESSAGES } from '../src/shared/i18n.ts'
import {
  type CardDocument,
  type CustomFontEntry,
  createDefaultCard,
  DEFAULT_BRAND,
  DEFAULT_SETTINGS,
  resolveCardFootnote,
  type ThemeDefinition,
  type UserSettings,
} from '../src/shared/schema.ts'
import { mount, setupDomHarness, stubHostBridge } from './helpers/dom-harness.ts'

describe('HomeView, SettingsView, embedded settings, brand profiles, API client, and studio bus', () => {
  setupDomHarness()

  it('renders zh-TW font pairing names and SettingsView 2-step delete confirmations', () => {
    const { container, root } = mount()
    setLocalePreference('zh-TW')
    const card = createDefaultCard({ title: '繁體測試', markdown: '內文' })
    act(() => {
      root.render(
        <EditorInspector
          tab="text"
          card={card}
          settings={DEFAULT_SETTINGS}
          activeBrand={DEFAULT_BRAND}
          resolvedFootnote={resolveCardFootnote(card, DEFAULT_BRAND, '掃碼')}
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
    const heijianBtn = container.querySelector('[data-fc-font="heijian"]')
    expect(heijianBtn?.textContent).toContain('黑簡')
    expect(container.querySelector('[data-fc-font="fangsong"]')?.textContent).toContain(
      '書卷 · 古韻',
    )

    const twoBrands: UserSettings = {
      ...DEFAULT_SETTINGS,
      brands: [
        { ...DEFAULT_BRAND, id: 'b1', name: 'A', author: '' },
        { ...DEFAULT_BRAND, id: 'b2', name: 'B', author: '作者' },
      ],
      activeBrandId: 'b1',
    }
    let deleted = 0
    act(() => {
      root.render(
        <SettingsView
          settings={twoBrands}
          customThemes={[]}
          customFonts={[
            {
              id: 'f1',
              family: 'MyFont',
              fileName: 'myfont.woff2',
              format: 'woff2',
              sizeBytes: 2048,
              addedAt: '2026-01-01T00:00:00.000Z',
            },
          ]}
          fontTotalBytes={2048}
          actionError={true}
          onUpdateSettings={async () => {
            deleted += 1
          }}
          onDeleteTheme={async () => {}}
          onRefreshFonts={async () => {}}
        />,
      )
    })
    expect(container.querySelector('[role="alert"]')).not.toBeNull()
    expect(container.textContent).not.toContain('A ()')

    act(() => {
      container.querySelector<HTMLButtonElement>('[data-fc-brand-delete]')?.click()
    })
    expect(deleted).toBe(0)
    expect(container.querySelector('[data-fc-brand-delete-confirm]')).not.toBeNull()

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    })
    expect(container.querySelector('[data-fc-brand-delete-confirm]')).toBeNull()

    act(() => {
      container.querySelector<HTMLButtonElement>('[data-fc-font-clear]')?.click()
    })
    expect(container.querySelector('[data-fc-font-clear-confirm]')).not.toBeNull()
  })

  it('scopes seal color to text mode, handles Settings avatar preview/clear/invalid upload, groups themes, and shows font preview and delete errors', async () => {
    const { container, root, unmount } = mount()
    const origDeleteFont = cardApi.deleteFont
    const patches: Partial<UserSettings>[] = []
    const customTheme: ThemeDefinition = {
      schema: 1,
      id: 'custom/demo',
      name: { 'zh-CN': '自建暮色', 'zh-TW': '自建暮色', en: 'Custom Dusk' },
      series: 'custom',
      background: { type: 'solid', color: '#223344' },
      tone: 'dark',
      ink: '#F4F1EA',
      inkMuted: 'rgba(244,241,234,0.72)',
      accent: '#F0A08C',
      surface: { fill: '#1F1E1B', opacity: 0.28 },
    }
    const fontEntry: CustomFontEntry = {
      id: 'f_preview',
      family: 'PreviewSans',
      fileName: 'previewsans.woff2',
      format: 'woff2',
      sizeBytes: 4096,
      addedAt: '2026-01-01T00:00:00.000Z',
    }
    const renderSettings = (
      brandPatch: Partial<typeof DEFAULT_BRAND>,
      themes: readonly ThemeDefinition[] = [],
    ) => {
      const nextSettings: UserSettings = {
        ...DEFAULT_SETTINGS,
        brands: [{ ...DEFAULT_BRAND, ...brandPatch }],
        activeBrandId: DEFAULT_BRAND.id,
      }
      act(() => {
        root.render(
          <SettingsView
            settings={nextSettings}
            customThemes={themes}
            customFonts={[fontEntry]}
            fontTotalBytes={4096}
            onUpdateSettings={async (patch) => {
              patches.push(patch)
            }}
            onDeleteTheme={async () => {}}
            onRefreshFonts={async () => {}}
          />,
        )
      })
    }
    try {
      expect('importCustomTheme' in cardApi).toBe(false)
      setLocalePreference('zh-CN')
      renderSettings({ avatarMode: 'text', avatarShape: 'circle' })
      expect(container.querySelector('input[type="color"][aria-label="印章底色"]')).not.toBeNull()
      expect(container.querySelector('[role="tablist"][aria-label="头像形状"]')).not.toBeNull()
      expect(container.querySelector('[role="tablist"][aria-label="shape"]')).toBeNull()

      const themeSelect = container.querySelector<HTMLSelectElement>('select[aria-label="背景"]')!
      expect(themeSelect.querySelectorAll('optgroup').length).toBe(5)

      renderSettings(
        {
          avatarMode: 'image',
          avatarShape: 'circle',
          avatarImage: 'data:image/png;base64,AAAA',
        },
        [customTheme],
      )
      expect(container.querySelector('input[type="color"]')).toBeNull()
      expect(container.querySelectorAll('select[aria-label="背景"] optgroup').length).toBe(6)
      const previewCircle = container.querySelector<HTMLImageElement>(
        '[data-fc-brand-avatar-preview]',
      )!
      expect(previewCircle.getAttribute('src')).toBe('data:image/png;base64,AAAA')
      expect(previewCircle.style.borderRadius).toBe('50%')

      renderSettings({
        avatarMode: 'image',
        avatarShape: 'rounded',
        avatarImage: 'data:image/png;base64,AAAA',
      })
      expect(
        container.querySelector<HTMLImageElement>('[data-fc-brand-avatar-preview]')?.style
          .borderRadius,
      ).toBe('6px')

      renderSettings({
        avatarMode: 'image',
        avatarShape: 'square',
        avatarImage: 'data:image/png;base64,AAAA',
      })
      expect(
        container.querySelector<HTMLImageElement>('[data-fc-brand-avatar-preview]')?.style
          .borderRadius,
      ).toBe('2px')

      act(() => {
        container.querySelector<HTMLButtonElement>('[data-fc-brand-avatar-clear]')?.click()
      })
      expect(patches[patches.length - 1]?.brands?.[0]?.avatarImage).toBeNull()
      expect(patches[patches.length - 1]?.brands?.[0]?.avatarMode).toBe('image')

      renderSettings({
        avatarMode: undefined,
        avatarShape: 'circle',
        avatarImage: 'data:image/png;base64,AAAA',
      })
      act(() => {
        container.querySelector<HTMLButtonElement>('[data-fc-brand-avatar-clear]')?.click()
      })
      expect(patches[patches.length - 1]?.brands?.[0]?.avatarImage).toBeNull()
      expect(patches[patches.length - 1]?.brands?.[0]?.avatarMode).toBe('image')

      const patchCountBeforeInvalid = patches.length
      const avatarInput = container.querySelector<HTMLInputElement>(
        'input[type="file"][accept="image/*"]',
      )!
      const badFile = new File(['<svg/>'], 'bad.svg', { type: 'image/svg+xml' })
      Object.defineProperty(avatarInput, 'files', { value: [badFile], configurable: true })
      await act(async () => {
        avatarInput.dispatchEvent(new Event('change', { bubbles: true }))
        await Promise.resolve()
      })
      const feedback = container.querySelector('[data-fc-avatar-feedback]')
      expect(feedback?.getAttribute('role')).toBe('alert')
      expect(feedback?.textContent).toBe('图片格式不支持或读取失败')
      expect(patches.length).toBe(patchCountBeforeInvalid)

      const avatarGroup = container.querySelector('[role="tablist"][aria-label="头像来源与形状"]')!
      const emojiRadio = [
        ...avatarGroup.querySelectorAll<HTMLButtonElement>('button[role="tab"]'),
      ].find((b) => b.textContent === '表情')
      act(() => {
        emojiRadio?.click()
      })
      expect(container.querySelector('[data-fc-avatar-feedback]')).toBeNull()

      const fontsSection = container.querySelector('[data-fc-settings-fonts]')!
      const fontChipLabel = [...fontsSection.querySelectorAll<HTMLSpanElement>('span')].find(
        (el) => el.children.length === 0 && el.textContent === 'PreviewSans (4 KB)',
      )
      expect(fontChipLabel?.style.fontFamily).toContain('PreviewSans')

      cardApi.deleteFont = async () => {
        throw new Error('Font delete failed')
      }
      const removeFontBtn = fontsSection.querySelector<HTMLButtonElement>(
        'button[aria-label="删除"]',
      )!
      await act(async () => {
        removeFontBtn.click()
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(fontsSection.textContent).toContain('Font delete failed')
      expect(fontsSection.querySelector('[role="status"]')?.textContent).toBe('Font delete failed')

      let resolveDeleteAll!: () => void
      cardApi.deleteFont = () =>
        new Promise((resolve) => {
          resolveDeleteAll = () => resolve({ ok: true, fonts: [], totalBytes: 0 })
        })
      act(() => {
        fontsSection.querySelector<HTMLButtonElement>('[data-fc-font-clear]')?.click()
      })
      act(() => {
        fontsSection.querySelector<HTMLButtonElement>('[data-fc-font-clear-confirm]')?.click()
      })
      expect(fontsSection.querySelector('[role="status"]')).toBeNull()
      await act(async () => {
        resolveDeleteAll()
        await Promise.resolve()
        await Promise.resolve()
      })

      act(() => {
        setLocalePreference('en')
      })
      renderSettings({ avatarMode: 'text' })
      expect(container.querySelector('input[type="color"][aria-label="Seal Color"]')).not.toBeNull()
      expect(container.querySelector('[role="tablist"][aria-label="Avatar shape"]')).not.toBeNull()
      renderSettings({ avatarMode: 'none' })
      expect(container.querySelector('input[type="color"]')).toBeNull()
    } finally {
      unmount()
      cardApi.deleteFont = origDeleteFont
    }
  })

  it('flushes dirty edits when jumping from Editor text tab to Settings fonts and returns to Editor on Back', async () => {
    const { container, root, unmount } = mount()
    const origListCards = cardApi.listCards
    const origGetSettings = cardApi.getSettings
    const origListThemes = cardApi.listCustomThemes
    const origListFonts = cardApi.listFonts
    const origSaveCard = cardApi.saveCard
    const origUpdateSettings = cardApi.updateSettings
    const origScrollIntoView = HTMLElement.prototype.scrollIntoView
    const scrolledNodes: HTMLElement[] = []
    HTMLElement.prototype.scrollIntoView = function () {
      scrolledNodes.push(this)
    }

    const baseCard = createDefaultCard({ title: '初始标题', markdown: '正文内容' })
    const savedCards: CardDocument[] = []
    let currentSettings: UserSettings = { ...DEFAULT_SETTINGS, language: 'zh-CN' }
    let failSave = true

    try {
      setLocalePreference('zh-CN')
      stubHostBridge({
        getWorkspaceDir: () => `/tmp/font-jump-${Date.now()}`,
      })
      cardApi.listCards = async () => ({ ok: true, cards: [baseCard], readOnly: false })
      cardApi.getSettings = async () => ({
        ok: true,
        settings: currentSettings,
        readOnly: false,
      })
      cardApi.listCustomThemes = async () => ({ ok: true, themes: [] })
      cardApi.listFonts = async () => ({ ok: true, fonts: [], totalBytes: 0 })
      cardApi.updateSettings = async (patch) => {
        currentSettings = { ...currentSettings, ...patch }
        return { ok: true, settings: currentSettings }
      }
      cardApi.saveCard = async (c) => {
        if (failSave) throw new Error('disk full')
        savedCards.push(c)
        return {
          ok: true,
          card: c,
          path: '/tmp/c.json',
          relativePath: 'c.json',
          persisted: true,
          readOnly: false,
        }
      }

      await act(async () => {
        root.render(<StudioApp />)
        await Promise.resolve()
        await Promise.resolve()
      })

      const cardTile = container.querySelector<HTMLElement>('[aria-label="初始标题"]')!
      act(() => {
        cardTile.click()
      })
      act(() => {
        container.querySelector<HTMLElement>('[data-fc-tab="text"]')?.closest('button')?.click()
      })

      const titleEl = container.querySelector<HTMLElement>('[data-fc-card-title]')!
      act(() => {
        titleEl.focus()
      })
      titleEl.textContent = '已更新未失焦标题'

      await act(async () => {
        container.querySelector<HTMLButtonElement>('[data-fc-open-font-settings]')?.click()
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(container.querySelector('[data-fc-settings-fonts]')).toBeNull()
      expect(container.querySelector('[data-fc-open-font-settings]')).not.toBeNull()

      failSave = false
      act(() => {
        titleEl.focus()
      })
      titleEl.textContent = '已更新未失焦标题'
      await act(async () => {
        const btn = container.querySelector<HTMLButtonElement>('[data-fc-open-font-settings]')
        btn?.click()
        btn?.click()
        await Promise.resolve()
        await Promise.resolve()
      })

      expect(savedCards.length).toBe(1)
      expect(savedCards[0]?.title).toBe('已更新未失焦标题')
      const fontsWrap = container.querySelector<HTMLElement>('[data-fc-settings-fonts]')
      expect(fontsWrap).not.toBeNull()
      expect(scrolledNodes).toContain(fontsWrap!)

      const hiddenEditor = container
        .querySelector<HTMLElement>('[data-fc-stage-canvas]')
        ?.closest<HTMLElement>('[hidden]')
      expect(hiddenEditor).not.toBeNull()
      expect(hiddenEditor?.style.display).toBe('none')

      act(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: '2', bubbles: true }))
      })

      const backEditorBtn = container.querySelector<HTMLButtonElement>(
        'button[aria-label="返回编辑"]',
      )
      expect(backEditorBtn).not.toBeNull()
      act(() => {
        backEditorBtn?.click()
      })
      expect(container.querySelector('[data-fc-settings-fonts]')).toBeNull()
      expect(
        container
          .querySelector<HTMLElement>('[data-fc-stage-canvas]')
          ?.closest<HTMLElement>('[hidden]'),
      ).toBeNull()
      expect(container.querySelector('[data-fc-open-font-settings]')).not.toBeNull()
      expect(container.querySelector<HTMLElement>('[data-fc-card-title]')?.textContent).toBe(
        '已更新未失焦标题',
      )

      act(() => {
        window.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true }),
        )
      })
      expect(container.querySelector<HTMLElement>('[data-fc-card-title]')?.textContent).toBe(
        '初始标题',
      )

      await act(async () => {
        container.querySelector<HTMLButtonElement>('[data-fc-open-font-settings]')?.click()
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(container.querySelector('button[aria-label="返回编辑"]')).not.toBeNull()

      const storageGroup = container.querySelector('[role="tablist"][aria-label="存储位置"]')!
      const globalRadio = [
        ...storageGroup.querySelectorAll<HTMLButtonElement>('button[role="tab"]'),
      ].find((b) => b.textContent === '全局默认目录')
      act(() => {
        globalRadio?.click()
      })
      const switchOnlyBtn = [...container.querySelectorAll<HTMLButtonElement>('button')].find(
        (b) => b.textContent === '仅切换',
      )
      await act(async () => {
        switchOnlyBtn?.click()
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(container.querySelector('button[aria-label="返回编辑"]')).toBeNull()
      expect(container.querySelector('button[aria-label="返回首页"]')).not.toBeNull()
      expect(container.querySelector('[data-fc-stage-canvas]')).toBeNull()
    } finally {
      unmount()
      HTMLElement.prototype.scrollIntoView = origScrollIntoView
      cardApi.listCards = origListCards
      cardApi.getSettings = origGetSettings
      cardApi.listCustomThemes = origListThemes
      cardApi.listFonts = origListFonts
      cardApi.saveCard = origSaveCard
      cardApi.updateSettings = origUpdateSettings
    }
  })

  it('quotes custom font family in FontFace, omits content-type on GET/DELETE, and normalizes ColorWell fallback', async () => {
    const origFontFace = globalThis.FontFace
    const origDocumentFonts = Object.getOwnPropertyDescriptor(document, 'fonts')
    const origFetch = globalThis.fetch
    const seenFontFamilies: string[] = []
    const fetchCalls: Array<{ readonly url: string; readonly init?: RequestInit }> = []
    const { container, root, unmount } = mount()

    try {
      class MockFontFace {
        readonly family: string
        constructor(family: string) {
          this.family = family
          seenFontFamilies.push(family)
        }
        load() {
          return Promise.resolve(this)
        }
      }
      globalThis.FontFace = MockFontFace as unknown as typeof FontFace
      Object.defineProperty(document, 'fonts', {
        configurable: true,
        value: { add: () => {} },
      })

      ensureCustomFontFaces([
        {
          id: 'font_inter_40',
          family: 'Inter-4.0',
          fileName: 'Inter-4.0.woff2',
          format: 'woff2',
          sizeBytes: 1024,
          addedAt: '2026-01-01T00:00:00.000Z',
        },
      ])
      await Promise.resolve()
      expect(seenFontFamilies).toEqual(["'Inter-4.0'"])

      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        fetchCalls.push({ url: String(input), init })
        return {
          ok: true,
          status: 200,
          json: async () => ({ ok: true, fonts: [], totalBytes: 0 }),
        } as Response
      }) as typeof fetch

      await cardApi.listFonts()
      await cardApi.deleteFont('font_inter_40')
      expect(fetchCalls).toHaveLength(2)
      for (const call of fetchCalls) {
        const hdrs = call.init?.headers as Record<string, string> | undefined
        expect(hdrs?.['content-type']).toBeUndefined()
      }

      act(() => {
        root.render(<ColorWell color="#12" fallback="#E8DEC8" label="背景色" onChange={() => {}} />)
      })
      const wellDiv = container.firstElementChild as HTMLElement
      const colorInput = container.querySelector<HTMLInputElement>('input[type="color"]')!
      expect(wellDiv.style.backgroundColor).toBe('#E8DEC8')
      expect(colorInput.value).toBe('#e8dec8')

      act(() => {
        root.render(
          <ColorWell color="#abc" fallback="#E8DEC8" label="背景色" onChange={() => {}} />,
        )
      })
      expect(wellDiv.style.backgroundColor).toBe('#AABBCC')
      expect(colorInput.value).toBe('#aabbcc')
    } finally {
      unmount()
      globalThis.FontFace = origFontFace
      if (origDocumentFonts) {
        Object.defineProperty(document, 'fonts', origDocumentFonts)
      } else {
        Reflect.deleteProperty(document, 'fonts')
      }
      globalThis.fetch = origFetch
    }
  })

  it('prevents self-originated settings storm, serializes settings writes, handles theme/load errors, and avoids avatar upload race', async () => {
    const origListCards = cardApi.listCards
    const origGetSettings = cardApi.getSettings
    const origListThemes = cardApi.listCustomThemes
    const origListFonts = cardApi.listFonts
    const origUpdateSettings = cardApi.updateSettings
    const origDeleteTheme = cardApi.deleteCustomTheme
    const origUploadAsset = cardApi.uploadAsset
    const origFileReader = globalThis.FileReader
    const origImage = globalThis.Image
    const { container, root, unmount } = mount()

    try {
      let listCardsCalls = 0
      const customTheme: ThemeDefinition = {
        schema: 1,
        id: 'custom/t1',
        series: 'custom',
        name: { 'zh-CN': '自定', en: 'Custom1' },
        tone: 'light',
        background: { type: 'solid', color: '#EEEEEE' },
        ink: '#111111',
        inkMuted: '#666666',
        accent: '#C8452D',
        surface: { fill: '#FFFFFF', opacity: 0.94 },
      }
      let activeSettings: UserSettings = {
        ...DEFAULT_SETTINGS,
        brands: [
          { ...DEFAULT_BRAND, id: 'b1', name: '品牌一', author: '作者一' },
          { ...DEFAULT_BRAND, id: 'b2', name: '品牌二', author: '作者二' },
        ],
        activeBrandId: 'b1',
      }
      cardApi.listCards = async () => {
        listCardsCalls += 1
        return { ok: true, cards: [], readOnly: false }
      }
      cardApi.getSettings = async () => ({ ok: true, settings: activeSettings, readOnly: false })
      cardApi.listCustomThemes = async () => ({ ok: true, themes: [customTheme] })
      cardApi.listFonts = async () => ({ ok: true, fonts: [], totalBytes: 0 })
      cardApi.updateSettings = async (patch) => {
        activeSettings = { ...activeSettings, ...patch }
        return { ok: true, settings: activeSettings }
      }
      cardApi.deleteCustomTheme = async () => {
        throw new Error('delete theme failed')
      }

      await act(async () => {
        root.render(<StudioApp />)
        await new Promise((r) => setTimeout(r, 15))
      })
      expect(listCardsCalls).toBe(1)

      act(() => {
        container.querySelector<HTMLButtonElement>('[data-fc-nav="settings"]')?.click()
      })

      const enRadio = [...container.querySelectorAll<HTMLButtonElement>('button[role="tab"]')].find(
        (b) => b.textContent === 'EN',
      )!
      await act(async () => {
        enRadio.click()
        await new Promise((r) => setTimeout(r, 15))
      })
      expect(listCardsCalls).toBe(1)

      const delThemeBtn = container.querySelector<HTMLButtonElement>(
        `button[aria-label="${MESSAGES.en.deleteCard}"]`,
      )!
      await act(async () => {
        delThemeBtn.click()
        await new Promise((r) => setTimeout(r, 15))
      })
      expect(container.querySelector('[data-fc-action-error]')).not.toBeNull()

      act(() => {
        root.render(<div />)
      })
      setLocalePreference('zh-CN')
      let updateCalls = 0
      let resolveFirst!: (v: { readonly ok: true; readonly settings: UserSettings }) => void
      let resolveSecond!: (v: { readonly ok: true; readonly settings: UserSettings }) => void
      cardApi.updateSettings = () => {
        updateCalls += 1
        if (updateCalls === 1) {
          return new Promise((r) => {
            resolveFirst = r
          })
        }
        return new Promise((r) => {
          resolveSecond = r
        })
      }
      const seqRef = { current: 0 }
      let sState = activeSettings
      const p1 = runSettingsUpdate({
        reqSeqRef: seqRef,
        patch: { defaultSize: '1:1' },
        migrateCards: false,
        ws: undefined,
        prevSettings: sState,
        setSettings: (n) => {
          sState = n
        },
        setError: () => {},
        source: 'test-seq',
      })
      const p2 = runSettingsUpdate({
        reqSeqRef: seqRef,
        patch: { defaultSize: '16:9' },
        migrateCards: false,
        ws: undefined,
        prevSettings: sState,
        setSettings: (n) => {
          sState = n
        },
        setError: () => {},
        source: 'test-seq',
      })
      expect(updateCalls).toBe(1)
      resolveFirst({ ok: true, settings: { ...sState, defaultSize: '1:1' } })
      await p1
      expect(updateCalls).toBe(2)
      resolveSecond({ ok: true, settings: { ...sState, defaultSize: '16:9' } })
      await p2

      class FakeReader {
        result = 'data:image/png;base64,iVBORw0KGgo='
        onload: (() => void) | null = null
        onerror: (() => void) | null = null
        readAsDataURL() {
          queueMicrotask(() => this.onload?.())
        }
      }
      class FakeImage {
        naturalWidth = 64
        naturalHeight = 64
        decoding = 'sync'
        onload: (() => void) | null = null
        onerror: (() => void) | null = null
        set src(_v: string) {
          queueMicrotask(() => this.onload?.())
        }
      }
      globalThis.FileReader = FakeReader as unknown as typeof FileReader
      globalThis.Image = FakeImage as unknown as typeof Image
      let resolveUpload!: (v: {
        readonly ok: true
        readonly hash: string
        readonly fileName: string
        readonly urlPath: string
      }) => void
      let uploadCalls = 0
      cardApi.uploadAsset = () => {
        uploadCalls += 1
        return new Promise((r) => {
          resolveUpload = r
        })
      }

      let raceSettings: UserSettings = {
        ...DEFAULT_SETTINGS,
        brands: [
          { ...DEFAULT_BRAND, id: 'b1', name: '品牌一', author: '甲', avatarMode: 'image' },
          { ...DEFAULT_BRAND, id: 'b2', name: '品牌二', author: '乙', avatarMode: 'text' },
        ],
        activeBrandId: 'b1',
      }
      const renderRaceSettings = () => {
        act(() => {
          root.render(
            <SettingsView
              settings={raceSettings}
              customThemes={[]}
              customFonts={[]}
              fontTotalBytes={0}
              readOnly={false}
              onUpdateSettings={async (patch) => {
                raceSettings = { ...raceSettings, ...patch }
                renderRaceSettings()
              }}
              onDeleteTheme={async () => {}}
              onRefreshFonts={async () => {}}
            />,
          )
        })
      }
      renderRaceSettings()
      const avatarInput = container.querySelector<HTMLInputElement>('input[accept="image/*"]')!
      const avatarFile = new File(['png'], 'avatar.png', { type: 'image/png' })
      Object.defineProperty(avatarInput, 'files', { configurable: true, value: [avatarFile] })
      await act(async () => {
        avatarInput.dispatchEvent(new Event('change', { bubbles: true }))
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(uploadCalls).toBe(1)

      const b2Pill = [...container.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
        b.textContent?.includes('品牌二'),
      )!
      act(() => {
        b2Pill.click()
      })
      const authorInput = container.querySelector<HTMLInputElement>('[data-fc-brand-author]')!
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
        setter.call(authorInput, '乙改')
        authorInput.dispatchEvent(new Event('input', { bubbles: true }))
        authorInput.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
        await new Promise((r) => setTimeout(r, 0))
      })
      await act(async () => {
        resolveUpload({
          ok: true,
          hash: 'h1',
          fileName: 'h1.png',
          urlPath: '/api/card-studio/assets/h1.png',
        })
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(raceSettings.brands.find((b) => b.id === 'b1')?.avatarImage).toBe(
        '/api/card-studio/assets/h1.png',
      )
      expect(raceSettings.brands.find((b) => b.id === 'b2')?.author).toBe('乙改')

      let roUploads = 0
      cardApi.uploadAsset = async () => {
        roUploads += 1
        return { ok: true, hash: 'x', fileName: 'x.png', urlPath: '/api/card-studio/assets/x.png' }
      }
      act(() => {
        root.render(
          <SettingsView
            settings={{ ...raceSettings, activeBrandId: 'b1' }}
            customThemes={[]}
            customFonts={[]}
            fontTotalBytes={0}
            readOnly={true}
            onUpdateSettings={async () => {}}
            onDeleteTheme={async () => {}}
            onRefreshFonts={async () => {}}
          />,
        )
      })
      const roInput = container.querySelector<HTMLInputElement>('input[accept="image/*"]')!
      Object.defineProperty(roInput, 'files', { configurable: true, value: [avatarFile] })
      await act(async () => {
        roInput.dispatchEvent(new Event('change', { bubbles: true }))
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(roUploads).toBe(0)

      cardApi.getSettings = async () => {
        throw new Error('settings load fail')
      }
      await act(async () => {
        root.render(<EmbeddedSettingsSection />)
        await new Promise((r) => setTimeout(r, 15))
      })
      expect(container.querySelector('[data-fc-action-error]')).not.toBeNull()
    } finally {
      unmount()
      cardApi.listCards = origListCards
      cardApi.getSettings = origGetSettings
      cardApi.listCustomThemes = origListThemes
      cardApi.listFonts = origListFonts
      cardApi.updateSettings = origUpdateSettings
      cardApi.deleteCustomTheme = origDeleteTheme
      cardApi.uploadAsset = origUploadAsset
      globalThis.FileReader = origFileReader
      globalThis.Image = origImage
    }
  })

  it('rejects undecodable images and HTTP 400/413 upload errors without returning data URLs', async () => {
    const origReader = globalThis.FileReader
    const origImage = globalThis.Image
    const origUpload = cardApi.uploadAsset
    class FakePngReader {
      result = 'data:image/png;base64,CORRUPT'
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      readAsDataURL() {
        queueMicrotask(() => this.onload?.())
      }
    }
    class ErrorImage {
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      set src(_v: string) {
        queueMicrotask(() => this.onerror?.())
      }
    }
    class ValidImage {
      naturalWidth = 64
      naturalHeight = 64
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      set src(_v: string) {
        queueMicrotask(() => this.onload?.())
      }
    }
    try {
      globalThis.FileReader = FakePngReader as unknown as typeof FileReader
      globalThis.Image = ErrorImage as unknown as typeof Image
      const file = new File(['bad'], 'bad.png', { type: 'image/png' })
      expect(await processAndUploadImage(file, { maxEdge: 1800, readOnly: true })).toBe('')

      globalThis.Image = ValidImage as unknown as typeof Image
      cardApi.uploadAsset = async () => {
        throw new Error('HTTP 413')
      }
      expect(await processAndUploadImage(file, { maxEdge: 1800, readOnly: false })).toBe('')

      cardApi.uploadAsset = async () => {
        throw new TypeError('Failed to fetch')
      }
      expect(await processAndUploadImage(file, { maxEdge: 1800, readOnly: false })).toBe(
        'data:image/png;base64,CORRUPT',
      )
    } finally {
      globalThis.FileReader = origReader
      globalThis.Image = origImage
      cardApi.uploadAsset = origUpload
    }
  })

  it('preserves session edits on Back in read-only mode', async () => {
    const origListCards = cardApi.listCards
    const origGetSettings = cardApi.getSettings
    const origListThemes = cardApi.listCustomThemes
    const origListFonts = cardApi.listFonts
    const origSaveCard = cardApi.saveCard
    const { container, root, unmount } = mount()
    try {
      setLocalePreference('zh-CN')
      stubHostBridge({
        getWorkspaceDir: () => `/tmp/w4-h06-${Date.now()}`,
      })
      const roBaseCard = createDefaultCard({
        id: 'c_w4_ro_back',
        title: '只读原标题',
        markdown: '初始内容',
      })
      let memCards: CardDocument[] = [roBaseCard]
      let saveCallsInRo = 0
      cardApi.listCards = async () => ({ ok: true, cards: memCards, readOnly: true })
      cardApi.getSettings = async () => ({
        ok: true,
        settings: { ...DEFAULT_SETTINGS, language: 'zh-CN' },
        readOnly: true,
      })
      cardApi.listCustomThemes = async () => ({ ok: true, themes: [] })
      cardApi.listFonts = async () => ({ ok: true, fonts: [], totalBytes: 0 })
      cardApi.saveCard = async (card) => {
        saveCallsInRo += 1
        memCards = [card, ...memCards.filter((c) => c.id !== card.id)]
        return {
          ok: true,
          card,
          path: '/ro/card.json',
          relativePath: 'cards/card.json',
          persisted: false,
          readOnly: true,
        }
      }

      await act(async () => {
        root.render(<StudioApp key="w4-h06" />)
        await new Promise((r) => setTimeout(r, 20))
      })
      act(() => {
        container.querySelector<HTMLElement>('[aria-label="只读原标题"]')?.click()
      })
      const roTitle = container.querySelector<HTMLElement>('[data-fc-card-title]')!
      act(() => {
        roTitle.focus()
        roTitle.textContent = '只读会话保留标题'
        roTitle.blur()
      })
      await act(async () => {
        container.querySelector<HTMLButtonElement>('button[aria-label="返回首页"]')?.click()
        await new Promise((r) => setTimeout(r, 20))
      })
      expect(saveCallsInRo).toBeGreaterThanOrEqual(1)
      expect(container.textContent).toContain('只读会话保留标题')
    } finally {
      unmount()
      cardApi.listCards = origListCards
      cardApi.getSettings = origGetSettings
      cardApi.listCustomThemes = origListThemes
      cardApi.listFonts = origListFonts
      cardApi.saveCard = origSaveCard
    }
  })

  it('preserves or applies active draft typing when adding or deleting brand profiles', () => {
    const { container, root } = mount()
    setLocalePreference('zh-CN')
    const brandUpdates: Array<Partial<UserSettings>> = []
    const twoBrandsSettings: UserSettings = {
      ...DEFAULT_SETTINGS,
      brands: [
        { ...DEFAULT_BRAND, id: 'b1', name: '品牌一', author: '甲' },
        { ...DEFAULT_BRAND, id: 'b2', name: '品牌二', author: '乙' },
      ],
      activeBrandId: 'b1',
    }
    act(() => {
      root.render(
        <SettingsView
          settings={twoBrandsSettings}
          customThemes={[]}
          customFonts={[]}
          fontTotalBytes={0}
          onUpdateSettings={async (patch) => {
            brandUpdates.push(patch)
          }}
          onDeleteTheme={async () => {}}
          onRefreshFonts={async () => {}}
        />,
      )
    })
    const nameWrap = container.querySelector('[data-fc-brand-name]')!
    const nameInput = nameWrap.querySelector('input') ?? (nameWrap as HTMLInputElement)
    const valSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    act(() => {
      valSetter.call(nameInput, '草稿品牌')
      nameInput.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const addBrandBtn = [...container.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
      b.textContent?.includes('新建品牌预设'),
    )!
    act(() => {
      addBrandBtn.click()
    })
    const addedPatch = brandUpdates.at(-1)!
    expect(addedPatch.brands).toHaveLength(3)
    expect(addedPatch.brands?.[0]?.name).toBe('草稿品牌')

    act(() => {
      valSetter.call(nameInput, '准备删除')
      nameInput.dispatchEvent(new Event('input', { bubbles: true }))
      container.querySelector<HTMLButtonElement>('[data-fc-brand-delete]')?.click()
    })
    act(() => {
      container.querySelector<HTMLButtonElement>('[data-fc-brand-delete-confirm]')?.click()
    })
    const deletedPatch = brandUpdates.at(-1)!
    expect(deletedPatch.brands).toHaveLength(1)
    expect(deletedPatch.activeBrandId).toBe('b2')
  })

  it('renders SegmentedControl stub with tablist/tab/aria-selected and skips noop click on selected tab', () => {
    const { container, root } = mount()
    setLocalePreference('zh-CN')
    const updates: Array<Partial<UserSettings>> = []
    act(() => {
      root.render(
        <SettingsView
          settings={{ ...DEFAULT_SETTINGS, language: 'zh-CN' }}
          customThemes={[]}
          customFonts={[]}
          fontTotalBytes={0}
          onUpdateSettings={async (patch) => {
            updates.push(patch)
          }}
          onDeleteTheme={async () => {}}
          onRefreshFonts={async () => {}}
        />,
      )
    })
    expect(container.querySelector('[role="tablist"][aria-label="界面语言"]')).not.toBeNull()
    const langTabs = container.querySelectorAll<HTMLButtonElement>(
      '[role="tablist"][aria-label="界面语言"] [role="tab"]',
    )
    expect(langTabs.length).toBe(4)
    const autoTab = [...langTabs].find((b) => b.getAttribute('aria-selected') === 'true')!
    act(() => {
      autoTab.click()
    })
    expect(updates).toHaveLength(0)
  })

  it('enforces brand aria-labels, blank brand fallback, emoji debounce, Escape stopPropagation, and readOnly font guard', async () => {
    vi.useFakeTimers()
    const origImportFont = cardApi.importFont
    const { container, root, unmount } = mount()
    try {
      setLocalePreference('zh-CN')
      const updates: Array<Partial<UserSettings>> = []
      let curSettings: UserSettings = {
        ...DEFAULT_SETTINGS,
        language: 'zh-CN',
        brands: [
          { ...DEFAULT_BRAND, id: 'b1', name: '品牌一', author: '甲' },
          { ...DEFAULT_BRAND, id: 'b2', name: '品牌二', author: '乙' },
        ],
        activeBrandId: 'b1',
      }
      const renderSettingsUnderTest = (ro = false) => {
        act(() => {
          root.render(
            <SettingsView
              settings={curSettings}
              customThemes={[]}
              customFonts={[]}
              fontTotalBytes={0}
              readOnly={ro}
              onUpdateSettings={async (patch) => {
                updates.push(patch)
                curSettings = { ...curSettings, ...patch }
                renderSettingsUnderTest(ro)
              }}
              onDeleteTheme={async () => {}}
              onRefreshFonts={async () => {}}
            />,
          )
        })
      }
      renderSettingsUnderTest()
      const nameWrap = container.querySelector('[data-fc-brand-name]')!
      const nameInput = nameWrap.querySelector('input') ?? (nameWrap as HTMLInputElement)
      const valSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
      expect(nameInput.getAttribute('aria-label')).toBeTruthy()
      const authorInput = container.querySelector<HTMLInputElement>(
        '[data-fc-brand-author] input, input[data-fc-brand-author]',
      )!
      expect(authorInput.getAttribute('aria-label')).toBeTruthy()
      const handleInput = container.querySelector<HTMLInputElement>(
        '[data-fc-brand-handle] input, input[data-fc-brand-handle]',
      )!
      expect(handleInput.getAttribute('aria-label')).toBeTruthy()
      const footnoteInput = container.querySelector<HTMLInputElement>(
        '[data-fc-brand-footnote] input, input[data-fc-brand-footnote]',
      )!
      expect(footnoteInput.getAttribute('aria-label')).toBeTruthy()

      act(() => {
        valSetter.call(nameInput, '   ')
        nameInput.dispatchEvent(new Event('input', { bubbles: true }))
      })
      const activeBrandPill = container.querySelector<HTMLButtonElement>(
        'button[aria-pressed="true"]',
      )!
      expect(activeBrandPill.textContent?.trim()).toContain(DEFAULT_BRAND.name)

      const emojiModeBtn = [...container.querySelectorAll<HTMLButtonElement>('button')].find(
        (b) => b.textContent === '表情',
      )!
      act(() => {
        emojiModeBtn.click()
      })
      const updatesBeforeEmoji = updates.length
      const settingsEmojiInput = container.querySelector<HTMLInputElement>('input[maxlength="4"]')!
      act(() => {
        valSetter.call(settingsEmojiInput, '🔥')
        settingsEmojiInput.dispatchEvent(new Event('input', { bubbles: true }))
      })
      expect(updates.length).toBe(updatesBeforeEmoji)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(190)
      })
      expect(updates.length).toBe(updatesBeforeEmoji + 1)

      act(() => {
        container.querySelector<HTMLButtonElement>('[data-fc-brand-delete]')?.click()
      })
      expect(container.querySelector('[data-fc-brand-delete-confirm]')).not.toBeNull()
      let docEscSeen = 0
      const docEscSpy = (e: KeyboardEvent) => {
        if (e.key === 'Escape') docEscSeen += 1
      }
      document.addEventListener('keydown', docEscSpy)
      try {
        const escEv = new KeyboardEvent('keydown', {
          key: 'Escape',
          bubbles: true,
          cancelable: true,
        })
        act(() => {
          container.dispatchEvent(escEv)
        })
        expect(escEv.defaultPrevented).toBe(true)
        expect(docEscSeen).toBe(0)
        expect(container.querySelector('[data-fc-brand-delete-confirm]')).toBeNull()
      } finally {
        document.removeEventListener('keydown', docEscSpy)
      }

      let fontArrayBufferReads = 0
      const sampleFont: CustomFontEntry = {
        id: 'font_ro_1',
        family: 'ReadOnlyFont',
        fileName: 'ro.woff2',
        format: 'woff2',
        sizeBytes: 2048,
        addedAt: '2026-01-01T00:00:00.000Z',
      }
      act(() => {
        root.render(
          <SettingsView
            settings={DEFAULT_SETTINGS}
            customThemes={[]}
            customFonts={[sampleFont]}
            fontTotalBytes={2048}
            readOnly={true}
            onUpdateSettings={async () => {}}
            onDeleteTheme={async () => {}}
            onRefreshFonts={async () => {}}
          />,
        )
      })
      const fontsWrap = container.querySelector('[data-fc-settings-fonts]')!
      const fontFileInput = fontsWrap.querySelector<HTMLInputElement>('input[type="file"]')!
      expect(fontFileInput.disabled).toBe(true)
      expect(fontsWrap.querySelector<HTMLButtonElement>('[data-fc-font-clear]')?.disabled).toBe(
        true,
      )
      expect(
        fontsWrap.querySelector<HTMLButtonElement>('button[aria-label="删除"]')?.disabled,
      ).toBe(true)
      const fakeRoFontFile = {
        name: 'big.ttf',
        size: 1024,
        arrayBuffer: async () => {
          fontArrayBufferReads += 1
          return new ArrayBuffer(8)
        },
      } as unknown as File
      Object.defineProperty(fontFileInput, 'files', { configurable: true, value: [fakeRoFontFile] })
      await act(async () => {
        fontFileInput.dispatchEvent(new Event('change', { bubbles: true }))
        await Promise.resolve()
      })
      expect(fontArrayBufferReads).toBe(0)

      let importedFamily = ''
      cardApi.importFont = async (payload) => {
        importedFamily = payload.family
        return {
          ok: true,
          font: {
            id: 'font_dot',
            family: payload.family,
            fileName: 'font_dot.ttf',
            format: 'truetype',
            sizeBytes: 8,
            addedAt: '2026-01-01T00:00:00.000Z',
          },
          fonts: [],
          totalBytes: 8,
        }
      }
      act(() => {
        root.render(
          <SettingsView
            settings={DEFAULT_SETTINGS}
            customThemes={[]}
            customFonts={[]}
            fontTotalBytes={0}
            readOnly={false}
            onUpdateSettings={async () => {}}
            onDeleteTheme={async () => {}}
            onRefreshFonts={async () => {}}
          />,
        )
      })
      const rwFontInput = container
        .querySelector('[data-fc-settings-fonts]')!
        .querySelector<HTMLInputElement>('input[type="file"]')!
      const dotFontFile = {
        name: '.ttf',
        size: 8,
        arrayBuffer: async () => new Uint8Array([0, 1, 0, 0, 0, 0, 0, 0]).buffer,
      } as unknown as File
      Object.defineProperty(rwFontInput, 'files', { configurable: true, value: [dotFontFile] })
      await act(async () => {
        rwFontInput.dispatchEvent(new Event('change', { bubbles: true }))
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(importedFamily).toBe('自定义字体')
    } finally {
      unmount()
      vi.useRealTimers()
      cardApi.importFont = origImportFont
    }
  })

  it('rolls back failed queued updates to server-confirmed state, reloads on superseded or foreign storageMode switch, and isolates delete rollback', async () => {
    const origListCards = cardApi.listCards
    const origGetSettings = cardApi.getSettings
    const origListThemes = cardApi.listCustomThemes
    const origListFonts = cardApi.listFonts
    const origDeleteCard = cardApi.deleteCard
    const origUpdateSettings = cardApi.updateSettings
    const origImportFont = cardApi.importFont
    let activeMount = mount()
    try {
      setLocalePreference('zh-CN')
      stubHostBridge({
        getWorkspaceDir: () => `/tmp/w4-h09-${Date.now()}`,
      })
      const seqRef = { current: 0 }
      const committedRef: { current: UserSettings } = {
        current: { ...DEFAULT_SETTINGS, defaultSize: '3:4' },
      }
      let uiSettings: UserSettings = committedRef.current
      let modeChangeTriggers = 0
      cardApi.updateSettings = async () => {
        throw new Error('fail')
      }
      const fail1 = runSettingsUpdate({
        reqSeqRef: seqRef,
        committedRef,
        patch: { defaultSize: '1:1' },
        migrateCards: false,
        ws: undefined,
        prevSettings: uiSettings,
        setSettings: (s) => {
          uiSettings = s
        },
        setError: () => {},
      })
      const fail2 = runSettingsUpdate({
        reqSeqRef: seqRef,
        committedRef,
        patch: { defaultSize: '9:16' },
        migrateCards: false,
        ws: undefined,
        prevSettings: uiSettings,
        setSettings: (s) => {
          uiSettings = s
        },
        setError: () => {},
      })
      await Promise.all([fail1, fail2])
      expect(uiSettings.defaultSize).toBe('3:4')

      let resolveMode!: (v: { readonly ok: true; readonly settings: UserSettings }) => void
      let resolveLang!: (v: { readonly ok: true; readonly settings: UserSettings }) => void
      let updCall = 0
      cardApi.updateSettings = () => {
        updCall += 1
        if (updCall === 1) {
          return new Promise((r) => {
            resolveMode = r
          })
        }
        return new Promise((r) => {
          resolveLang = r
        })
      }
      const pMode = runSettingsUpdate({
        reqSeqRef: seqRef,
        committedRef,
        patch: { storageMode: 'global' },
        migrateCards: false,
        ws: undefined,
        prevSettings: uiSettings,
        setSettings: (s) => {
          uiSettings = s
        },
        setError: () => {},
        onStorageModeChanged: () => {
          modeChangeTriggers += 1
        },
      })
      const pLang = runSettingsUpdate({
        reqSeqRef: seqRef,
        committedRef,
        patch: { language: 'en' },
        migrateCards: false,
        ws: undefined,
        prevSettings: uiSettings,
        setSettings: (s) => {
          uiSettings = s
        },
        setError: () => {},
        onStorageModeChanged: () => {
          modeChangeTriggers += 1
        },
      })
      resolveMode({ ok: true, settings: { ...committedRef.current, storageMode: 'global' } })
      await pMode
      expect(modeChangeTriggers).toBe(1)
      resolveLang({
        ok: true,
        settings: { ...committedRef.current, storageMode: 'global', language: 'en' },
      })
      await pLang

      let wsMode: 'workspace' | 'global' = 'workspace'
      let wsCards: CardDocument[] = [
        createDefaultCard({ id: 'c_del_1', title: '待删一' }),
        createDefaultCard({ id: 'c_del_2', title: '待删二' }),
      ]
      let rejectDel1!: (e: Error) => void
      let resolveDel2!: (v: { readonly ok: true; readonly deleted: boolean }) => void
      cardApi.listCards = async () => ({
        ok: true,
        cards: wsMode === 'workspace' ? wsCards : [],
        readOnly: false,
      })
      cardApi.getSettings = async () => ({
        ok: true,
        settings: { ...DEFAULT_SETTINGS, storageMode: wsMode },
        readOnly: false,
      })
      cardApi.listCustomThemes = async () => ({ ok: true, themes: [] })
      cardApi.listFonts = async () => ({ ok: true, fonts: [], totalBytes: 0 })
      cardApi.deleteCard = (id) => {
        if (id === 'c_del_1') {
          return new Promise((_, rej) => {
            rejectDel1 = rej
          })
        }
        return new Promise((res) => {
          resolveDel2 = res
        })
      }
      await act(async () => {
        activeMount.root.render(<StudioApp key="w4-studio-del" />)
        await new Promise((r) => setTimeout(r, 20))
      })
      act(() => {
        activeMount.container
          .querySelector('[data-fc-home-card="c_del_1"]')!
          .querySelector<HTMLButtonElement>('[data-fc-card-del]')!
          .click()
      })
      act(() => {
        activeMount.container
          .querySelector('[data-fc-home-card="c_del_1"]')!
          .querySelector<HTMLButtonElement>('[data-fc-confirm-delete]')!
          .click()
      })
      act(() => {
        activeMount.container
          .querySelector('[data-fc-home-card="c_del_2"]')!
          .querySelector<HTMLButtonElement>('[data-fc-card-del]')!
          .click()
      })
      act(() => {
        activeMount.container
          .querySelector('[data-fc-home-card="c_del_2"]')!
          .querySelector<HTMLButtonElement>('[data-fc-confirm-delete]')!
          .click()
      })
      await act(async () => {
        resolveDel2({ ok: true, deleted: true })
        await Promise.resolve()
      })
      await act(async () => {
        rejectDel1(new Error('delete c1 failed'))
        await Promise.resolve()
      })
      expect(activeMount.container.querySelector('[data-fc-home-card="c_del_1"]')).not.toBeNull()
      expect(activeMount.container.querySelector('[data-fc-home-card="c_del_2"]')).toBeNull()

      activeMount.unmount()
      stubHostBridge({
        getWorkspaceDir: () => `/tmp/w4-h09-mode-${Date.now()}`,
      })
      wsCards = [createDefaultCard({ id: 'c_ws_only', title: '仅工作区卡片' })]
      activeMount = mount()
      await act(async () => {
        activeMount.root.render(<StudioApp key="w4-studio-mode" />)
        await new Promise((r) => setTimeout(r, 20))
      })
      act(() => {
        activeMount.container.querySelector<HTMLElement>('[aria-label="仅工作区卡片"]')?.click()
      })
      expect(activeMount.container.querySelector('[data-fc-stage-canvas]')).not.toBeNull()
      wsMode = 'global'
      await act(async () => {
        notifySettingsChanged('embedded')
        await new Promise((r) => setTimeout(r, 25))
      })
      expect(activeMount.container.querySelector('[data-fc-stage-canvas]')).toBeNull()
      expect(activeMount.container.querySelector('[data-fc-entry="custom"]')).not.toBeNull()

      act(() => {
        activeMount.container.querySelector<HTMLButtonElement>('[data-fc-nav="settings"]')?.click()
      })
      cardApi.importFont = async (payload) => ({
        ok: true,
        font: {
          id: 'font_ok',
          family: payload.family,
          fileName: 'ok.ttf',
          format: 'truetype',
          sizeBytes: 8,
          addedAt: '2026-01-01T00:00:00.000Z',
        },
        fonts: [],
        totalBytes: 8,
      })
      cardApi.listFonts = async () => {
        throw new Error('refresh fonts fail')
      }
      const settingsFontInput = activeMount.container
        .querySelector('[data-fc-settings-fonts]')!
        .querySelector<HTMLInputElement>('input[type="file"]')!
      const okFontFile = {
        name: 'GoodFont.ttf',
        size: 8,
        arrayBuffer: async () => new Uint8Array([0, 1, 0, 0, 0, 0, 0, 0]).buffer,
      } as unknown as File
      Object.defineProperty(settingsFontInput, 'files', { configurable: true, value: [okFontFile] })
      await act(async () => {
        settingsFontInput.dispatchEvent(new Event('change', { bubbles: true }))
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(activeMount.container.querySelector('[data-fc-action-error]')).not.toBeNull()
      expect(
        activeMount.container.querySelector('[data-fc-settings-fonts] [role="status"]')
          ?.textContent,
      ).toContain('GoodFont')
    } finally {
      activeMount.unmount()
      cardApi.listCards = origListCards
      cardApi.getSettings = origGetSettings
      cardApi.listCustomThemes = origListThemes
      cardApi.listFonts = origListFonts
      cardApi.deleteCard = origDeleteCard
      cardApi.updateSettings = origUpdateSettings
      cardApi.importFont = origImportFont
    }
  })

  it('forwards optional AbortSignal in cardApi read methods', async () => {
    const origFetch = globalThis.fetch
    try {
      const seenSignals: Array<AbortSignal | undefined> = []
      globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
        seenSignals.push(init?.signal ?? undefined)
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            cards: [],
            settings: DEFAULT_SETTINGS,
            themes: [],
            fonts: [],
            totalBytes: 0,
            readOnly: false,
          }),
        } as Response
      }) as typeof fetch
      const ac = new AbortController()
      await cardApi.listCards({ signal: ac.signal })
      await cardApi.getSettings(undefined, ac.signal)
      await cardApi.listCustomThemes(ac.signal)
      await cardApi.listFonts(ac.signal)
      expect(seenSignals).toEqual([ac.signal, ac.signal, ac.signal, ac.signal])
    } finally {
      globalThis.fetch = origFetch
    }
  })

  it('resets hostBridge on plugin dispose', () => {
    const origBridge = getHostBridge()
    try {
      const effectCleanups: Array<() => void> = []
      const disposeCtx = {
        effect(cb: () => () => void) {
          const cleanup = cb()
          if (typeof cleanup === 'function') effectCleanups.push(cleanup)
        },
        slots: { inject: () => () => {}, register: () => () => {} },
        sessions: {
          list: {
            getSnapshot: () => ({
              byId: { s1: { id: 's1', cwd: '/Users/x/ws', retainedBy: { mainView: 1 } } },
            }),
          },
        },
      }
      applyClientPlugin(disposeCtx as unknown as Parameters<typeof applyClientPlugin>[0])
      expect(getHostBridge().getWorkspaceDir()).toBe('/Users/x/ws')
      for (const fn of effectCleanups) fn()
      expect(getHostBridge().getWorkspaceDir()).toBeUndefined()
    } finally {
      setHostBridge(origBridge)
    }
  })

  it('does not fire useDebouncedCallback prematurely when enabling same key or under StrictMode', async () => {
    vi.useFakeTimers()
    const { root, unmount } = mount()
    try {
      let debounceFires = 0
      function DebounceProbe({
        triggerKey,
        enabled,
      }: {
        readonly triggerKey: string
        readonly enabled: boolean
      }) {
        useDebouncedCallback(
          triggerKey,
          20,
          () => {
            debounceFires += 1
          },
          enabled,
        )
        return <div />
      }
      act(() => {
        root.render(<DebounceProbe triggerKey="k0" enabled={false} />)
      })
      act(() => {
        root.render(<DebounceProbe triggerKey="k0" enabled={true} />)
      })
      await act(async () => {
        await vi.advanceTimersByTimeAsync(40)
      })
      expect(debounceFires).toBe(0)
      act(() => {
        root.render(<DebounceProbe triggerKey="k1" enabled={true} />)
      })
      await act(async () => {
        await vi.advanceTimersByTimeAsync(40)
      })
      expect(debounceFires).toBe(1)

      let strictFires = 0
      function StrictDebounceProbe() {
        useDebouncedCallback(
          'strict-init',
          20,
          () => {
            strictFires += 1
          },
          true,
        )
        return <div />
      }
      act(() => {
        root.render(
          <StrictMode>
            <StrictDebounceProbe />
          </StrictMode>,
        )
      })
      await act(async () => {
        await vi.advanceTimersByTimeAsync(40)
      })
      expect(strictFires).toBe(0)
    } finally {
      unmount()
      vi.useRealTimers()
    }
  })

  it('prevents out-of-order refreshAll from overwriting newer updateSettings', async () => {
    const origListCards = cardApi.listCards
    const origGetSettings = cardApi.getSettings
    const origListThemes = cardApi.listCustomThemes
    const origListFonts = cardApi.listFonts
    const origUpdateSettings = cardApi.updateSettings
    const { container, root, unmount } = mount()
    try {
      setLocalePreference('zh-CN')
      stubHostBridge({
        getWorkspaceDir: () => `/tmp/w5-rhigh1-${Date.now()}`,
      })
      let settingsCall = 0
      let resolveStaleGetSettings!: (v: {
        readonly ok: true
        readonly settings: UserSettings
        readonly readOnly: boolean
      }) => void
      cardApi.listCards = async () => ({ ok: true, cards: [], readOnly: false })
      cardApi.listCustomThemes = async () => ({ ok: true, themes: [] })
      cardApi.listFonts = async () => ({ ok: true, fonts: [], totalBytes: 0 })
      cardApi.getSettings = () => {
        settingsCall += 1
        if (settingsCall === 1) {
          return Promise.resolve({
            ok: true,
            settings: { ...DEFAULT_SETTINGS, language: 'zh-CN' },
            readOnly: false,
          })
        }
        return new Promise((r) => {
          resolveStaleGetSettings = r
        })
      }
      cardApi.updateSettings = async (patch) => ({
        ok: true,
        settings: { ...DEFAULT_SETTINGS, language: 'zh-CN', ...patch },
      })

      await act(async () => {
        root.render(<StudioApp key="w5-rhigh1" />)
        await new Promise((r) => setTimeout(r, 20))
      })

      act(() => {
        container.querySelector<HTMLButtonElement>('[data-fc-nav="settings"]')?.click()
      })

      await act(async () => {
        notifySettingsChanged('embedded')
        await Promise.resolve()
      })
      expect(settingsCall).toBe(2)

      const enTab = [...container.querySelectorAll<HTMLButtonElement>('button[role="tab"]')].find(
        (b) => b.textContent === 'EN',
      )!
      await act(async () => {
        enTab.click()
        await new Promise((r) => setTimeout(r, 15))
      })
      expect(enTab.getAttribute('aria-selected')).toBe('true')

      await act(async () => {
        resolveStaleGetSettings({
          ok: true,
          settings: { ...DEFAULT_SETTINGS, language: 'zh-CN' },
          readOnly: false,
        })
        await new Promise((r) => setTimeout(r, 20))
      })
      expect(enTab.getAttribute('aria-selected')).toBe('true')
    } finally {
      unmount()
      cardApi.listCards = origListCards
      cardApi.getSettings = origGetSettings
      cardApi.listCustomThemes = origListThemes
      cardApi.listFonts = origListFonts
      cardApi.updateSettings = origUpdateSettings
    }
  })

  it('rejects 0x0 raster images cleanly', async () => {
    const origImage = globalThis.Image
    const origReader = globalThis.FileReader
    try {
      class ZeroImage {
        naturalWidth = 0
        naturalHeight = 0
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
      globalThis.Image = ZeroImage as unknown as typeof Image
      globalThis.FileReader = FakePngReader as unknown as typeof FileReader
      const imgFile = new File(['zero'], 'zero.png', { type: 'image/png' })
      expect(await processAndUploadImage(imgFile, { maxEdge: 1800, readOnly: true })).toBe('')
      expect(await processAndUploadImage(imgFile, { maxEdge: 1800, readOnly: false })).toBe('')
    } finally {
      globalThis.Image = origImage
      globalThis.FileReader = origReader
    }
  })

  it('surfaces error when queued Write 1 fails and Write 2 succeeds without reverting silently', async () => {
    const origUpdateSettings = cardApi.updateSettings
    try {
      const seqRef = { current: 0 }
      const committedRef: { current: UserSettings } = {
        current: { ...DEFAULT_SETTINGS, language: 'zh-CN', defaultSize: '3:4' },
      }
      let uiSettings: UserSettings = committedRef.current
      let errState = false
      let rejectW1!: (err: Error) => void
      let resolveW2!: (v: { readonly ok: true; readonly settings: UserSettings }) => void
      let callIdx = 0
      cardApi.updateSettings = () => {
        callIdx += 1
        if (callIdx === 1) {
          return new Promise((_, rej) => {
            rejectW1 = rej
          })
        }
        return new Promise((res) => {
          resolveW2 = res
        })
      }

      const p1 = runSettingsUpdate({
        reqSeqRef: seqRef,
        committedRef,
        patch: { language: 'en' },
        migrateCards: false,
        ws: undefined,
        prevSettings: uiSettings,
        setSettings: (s) => {
          uiSettings = s
        },
        setError: (e) => {
          errState = e
        },
      })
      const p2 = runSettingsUpdate({
        reqSeqRef: seqRef,
        committedRef,
        patch: { defaultSize: '1:1' },
        migrateCards: false,
        ws: undefined,
        prevSettings: uiSettings,
        setSettings: (s) => {
          uiSettings = s
        },
        setError: (e) => {
          errState = e
        },
      })

      rejectW1(new Error('write 1 failed'))
      await p1
      resolveW2({
        ok: true,
        settings: { ...DEFAULT_SETTINGS, language: 'zh-CN', defaultSize: '1:1' },
      })
      await p2

      expect(committedRef.current.language).toBe('zh-CN')
      expect(committedRef.current.defaultSize).toBe('1:1')
      expect(uiSettings.language).toBe('zh-CN')
      expect(uiSettings.defaultSize).toBe('1:1')
      expect(errState).toBe(true)
    } finally {
      cardApi.updateSettings = origUpdateSettings
    }
  })

  it('preserves pre-existing in-flight updateSettings across refreshAll and EmbeddedSettingsSection reloads', async () => {
    const origListCards = cardApi.listCards
    const origGetSettings = cardApi.getSettings
    const origListThemes = cardApi.listCustomThemes
    const origListFonts = cardApi.listFonts
    const origUpdateSettings = cardApi.updateSettings
    const { container, root, unmount } = mount()
    try {
      setLocalePreference('zh-CN')
      stubHostBridge({
        getWorkspaceDir: () => `/tmp/v3-h06-${Date.now()}`,
      })
      let getSettingsCount = 0
      let resolveRefreshGet!: (v: {
        readonly ok: true
        readonly settings: UserSettings
        readonly readOnly: boolean
      }) => void
      let resolveUpdate!: (v: { readonly ok: true; readonly settings: UserSettings }) => void
      cardApi.listCards = async () => ({
        ok: true,
        cards: [
          createDefaultCard({
            id: 'c_v3_h06',
            title: '并发设置测试',
            elements: {
              signature: true,
              timestamp: 'time-date',
              pageNumber: 'off',
              qrcode: null,
              cornerMark: null,
              showTitle: true,
              showFooter: true,
              imagePosition: 'bottom',
              imageGap: 'medium',
              imageRadius: 'medium',
              footnote: { author: '已保存作者' },
            },
          }),
        ],
        readOnly: false,
      })
      cardApi.listCustomThemes = async () => ({ ok: true, themes: [] })
      cardApi.listFonts = async () => ({ ok: true, fonts: [], totalBytes: 0 })
      cardApi.getSettings = () => {
        getSettingsCount += 1
        if (getSettingsCount === 1) {
          return Promise.resolve({
            ok: true,
            settings: {
              ...DEFAULT_SETTINGS,
              language: 'zh-CN',
              brands: [{ ...DEFAULT_BRAND, author: '旧服务器作者' }],
            },
            readOnly: false,
          })
        }
        return new Promise((res) => {
          resolveRefreshGet = res
        })
      }
      cardApi.updateSettings = () =>
        new Promise((res) => {
          resolveUpdate = res
        })

      await act(async () => {
        root.render(<StudioApp key="v3-h06-studio" />)
        await new Promise((r) => setTimeout(r, 20))
      })
      act(() => {
        container.querySelector<HTMLElement>('[aria-label="并发设置测试"]')?.click()
      })
      act(() => {
        container.querySelector<HTMLElement>('[data-fc-tab="el"]')?.click()
      })
      act(() => {
        container.querySelector<HTMLButtonElement>('[data-fc-footnote-save-default]')?.click()
      })
      act(() => {
        container.querySelector<HTMLButtonElement>('button[aria-label="返回首页"]')?.click()
      })
      await act(async () => {
        await Promise.resolve()
      })
      expect(getSettingsCount).toBe(2)

      await act(async () => {
        resolveUpdate({
          ok: true,
          settings: {
            ...DEFAULT_SETTINGS,
            language: 'zh-CN',
            brands: [{ ...DEFAULT_BRAND, author: '已保存作者' }],
          },
        })
        await Promise.resolve()
      })
      await act(async () => {
        resolveRefreshGet({
          ok: true,
          settings: {
            ...DEFAULT_SETTINGS,
            language: 'zh-CN',
            brands: [{ ...DEFAULT_BRAND, author: '旧服务器作者' }],
          },
          readOnly: false,
        })
        await new Promise((r) => setTimeout(r, 15))
      })

      act(() => {
        container.querySelector<HTMLButtonElement>('[data-fc-nav="settings"]')?.click()
      })
      const authorEl = container.querySelector<HTMLInputElement>(
        '[data-fc-brand-author] input, input[data-fc-brand-author]',
      )
      expect(authorEl?.value).toBe('已保存作者')

      getSettingsCount = 0
      cardApi.getSettings = () => {
        getSettingsCount += 1
        if (getSettingsCount === 1) {
          return Promise.resolve({
            ok: true,
            settings: { ...DEFAULT_SETTINGS, language: 'zh-CN' },
            readOnly: false,
          })
        }
        return new Promise((res) => {
          resolveRefreshGet = res
        })
      }
      cardApi.updateSettings = () =>
        new Promise((res) => {
          resolveUpdate = res
        })

      await act(async () => {
        root.render(<EmbeddedSettingsSection key="v3-h06-embedded" />)
        await new Promise((r) => setTimeout(r, 20))
      })
      const enTab = [...container.querySelectorAll<HTMLButtonElement>('button[role="tab"]')].find(
        (b) => b.textContent === 'EN',
      )!
      act(() => {
        enTab.click()
      })
      expect(enTab.getAttribute('aria-selected')).toBe('true')
      await act(async () => {
        notifySettingsChanged('studio')
        await Promise.resolve()
      })
      expect(getSettingsCount).toBe(2)
      await act(async () => {
        resolveRefreshGet({
          ok: true,
          settings: { ...DEFAULT_SETTINGS, language: 'zh-CN' },
          readOnly: false,
        })
        await new Promise((r) => setTimeout(r, 15))
      })
      expect(enTab.getAttribute('aria-selected')).toBe('true')
      await act(async () => {
        resolveUpdate({
          ok: true,
          settings: { ...DEFAULT_SETTINGS, language: 'en' },
        })
        await new Promise((r) => setTimeout(r, 15))
      })
      expect(enTab.getAttribute('aria-selected')).toBe('true')
    } finally {
      unmount()
      cardApi.listCards = origListCards
      cardApi.getSettings = origGetSettings
      cardApi.listCustomThemes = origListThemes
      cardApi.listFonts = origListFonts
      cardApi.updateSettings = origUpdateSettings
    }
  })

  it('reloads StudioApp on live workspace switch and avoids stale per-workspace global resources cache', async () => {
    const origListCards = cardApi.listCards
    const origGetSettings = cardApi.getSettings
    const origListThemes = cardApi.listCustomThemes
    const origListFonts = cardApi.listFonts
    const origDeleteTheme = cardApi.deleteCustomTheme
    const origUpdateSettings = cardApi.updateSettings
    const firstMount = mount()
    const container = firstMount.container
    const root = firstMount.root
    const stamp = Date.now()
    const wsA = `/tmp/v3-m12-a-${stamp}`
    const wsB = `/tmp/v3-m12-b-${stamp}`
    try {
      setLocalePreference('zh-CN')
      let activeWs = wsA
      let globalSettings: UserSettings = {
        ...DEFAULT_SETTINGS,
        language: 'zh-CN',
        defaultSize: '3:4',
      }
      let globalThemes: ThemeDefinition[] = [
        {
          schema: 1,
          id: 'custom/m12',
          name: { 'zh-CN': '自定义雾山', 'zh-TW': '自訂霧山', en: 'Misty' },
          series: 'custom',
          tone: 'light',
          background: { type: 'solid', color: '#f3f4f6' },
          ink: '#111827',
          inkMuted: '#6b7280',
          accent: '#2563eb',
          surface: { fill: '#ffffff', opacity: 0.94 },
        },
      ]
      let blockWsAReload = false

      stubHostBridge({
        getWorkspaceDir: () => activeWs,
      })
      cardApi.listCards = async (opts) => {
        if (blockWsAReload && opts?.workspaceDir === wsA) {
          return new Promise(() => {})
        }
        return {
          ok: true,
          cards: [
            createDefaultCard({
              id: opts?.workspaceDir === wsB ? 'c_ws_b' : 'c_ws_a',
              title: opts?.workspaceDir === wsB ? '工作区B卡片' : '工作区A卡片',
            }),
          ],
          readOnly: false,
        }
      }
      cardApi.getSettings = async (ws) => {
        if (blockWsAReload && ws === wsA) {
          return new Promise(() => {})
        }
        return { ok: true, settings: globalSettings, readOnly: false }
      }
      cardApi.listCustomThemes = async () => ({ ok: true, themes: globalThemes })
      cardApi.listFonts = async () => ({ ok: true, fonts: [], totalBytes: 0 })
      cardApi.deleteCustomTheme = async (id) => {
        globalThemes = globalThemes.filter((t) => t.id !== id)
        return { ok: true, themes: globalThemes }
      }
      cardApi.updateSettings = async (patch) => {
        globalSettings = { ...globalSettings, ...patch }
        return { ok: true, settings: globalSettings }
      }

      await act(async () => {
        root.render(<StudioApp key="v3-m12-live" />)
        await new Promise((r) => setTimeout(r, 20))
      })
      expect(container.textContent).toContain('工作区A卡片')

      activeWs = wsB
      await act(async () => {
        setHostBridge({
          getWorkspaceDir: () => activeWs,
        })
        await new Promise((r) => setTimeout(r, 25))
      })
      expect(container.textContent).toContain('工作区B卡片')

      act(() => {
        container.querySelector<HTMLButtonElement>('[data-fc-nav="settings"]')?.click()
      })
      const sizeSelect = container.querySelector<HTMLSelectElement>('select[aria-label="尺寸"]')!
      await act(async () => {
        sizeSelect.value = '1:1'
        sizeSelect.dispatchEvent(new Event('change', { bubbles: true }))
        await Promise.resolve()
      })
      const themeDelBtn = container.querySelector<HTMLButtonElement>(
        '[aria-label="删除"]:not([data-fc-brand-delete])',
      )!
      await act(async () => {
        themeDelBtn.click()
        await Promise.resolve()
      })

      firstMount.unmount()

      blockWsAReload = true
      activeWs = wsA
      stubHostBridge({
        getWorkspaceDir: () => activeWs,
      })
      const returnMount = mount()
      try {
        await act(async () => {
          returnMount.root.render(<StudioApp key="v3-m12-return-a" />)
          await Promise.resolve()
        })
        expect(returnMount.container.textContent).toContain('工作区A卡片')
        act(() => {
          returnMount.container
            .querySelector<HTMLButtonElement>('[data-fc-nav="settings"]')
            ?.click()
        })
        const returnedSizeSelect = returnMount.container.querySelector<HTMLSelectElement>(
          'select[aria-label="尺寸"]',
        )!
        expect(returnedSizeSelect.value).toBe('1:1')
        expect(returnMount.container.textContent).not.toContain('自定义雾山')
      } finally {
        returnMount.unmount()
      }
    } finally {
      firstMount.unmount()
      cardApi.listCards = origListCards
      cardApi.getSettings = origGetSettings
      cardApi.listCustomThemes = origListThemes
      cardApi.listFonts = origListFonts
      cardApi.deleteCustomTheme = origDeleteTheme
      cardApi.updateSettings = origUpdateSettings
    }
  })

  it('skips mountPluginCssSheets when disposed before async chunk settles and retries cleanly after error', async () => {
    const fakeChunk = {
      StudioApp: () => null,
      EmbeddedSettingsSection: () => null,
    }
    try {
      vi.resetModules()
      let resolveChunk!: (m: typeof fakeChunk) => void
      vi.doMock('../src/client/chunks/studio-chunk.ts', () => {
        return new Promise<typeof fakeChunk>((res) => {
          resolveChunk = res
        })
      })
      const styles = await import('../src/client/style-lifecycle.ts')
      const loader = (await import('../src/client/chunk-loader.ts')) as unknown as {
        loadStudioChunk: () => Promise<unknown>
        retryStudioChunk: () => void
        getStudioChunkSnapshot: () => { readonly chunk: unknown; readonly error: string | null }
        setStudioPluginActive?: (active: boolean) => void
      }
      const reg = styles.getPluginCssRegistry('dsh-card-studio')
      reg.sheets.set('v3-m13-test', '.v3m13 { color: red; }')
      styles.unmountPluginCssSheets('dsh-card-studio')
      loader.setStudioPluginActive?.(false)

      const loadP = loader.loadStudioChunk()
      for (let i = 0; i < 20 && !resolveChunk; i += 1) {
        await new Promise((r) => setTimeout(r, 5))
      }
      resolveChunk(fakeChunk)
      await loadP
      expect(document.head.querySelector('style[data-plugin="dsh-card-studio"]')).toBeNull()

      vi.resetModules()
      let attempt = 0
      vi.doMock('../src/client/chunks/studio-chunk.ts', async () => {
        attempt += 1
        if (attempt === 1) {
          throw new Error('chunk boom')
        }
        return {
          StudioApp: () => null,
          EmbeddedSettingsSection: () => null,
        }
      })
      const styles2 = await import('../src/client/style-lifecycle.ts')
      const loader2 = (await import('../src/client/chunk-loader.ts')) as unknown as {
        loadStudioChunk: () => Promise<unknown>
        retryStudioChunk: () => void
        getStudioChunkSnapshot: () => { readonly chunk: unknown; readonly error: string | null }
        setStudioPluginActive?: (active: boolean) => void
      }
      styles2
        .getPluginCssRegistry('dsh-card-studio')
        .sheets.set('v3-m13-test', '.v3m13 { color: red; }')
      styles2.unmountPluginCssSheets('dsh-card-studio')
      loader2.setStudioPluginActive?.(true)

      await expect(loader2.loadStudioChunk()).rejects.toThrow()
      expect(loader2.getStudioChunkSnapshot().error).toBeTruthy()
      loader2.retryStudioChunk()
      await new Promise((r) => setTimeout(r, 20))
      expect(loader2.getStudioChunkSnapshot().error).toBeNull()
      expect(loader2.getStudioChunkSnapshot().chunk).not.toBeNull()
      expect(document.head.querySelector('style[data-plugin="dsh-card-studio"]')).not.toBeNull()
    } finally {
      vi.doUnmock('../src/client/chunks/studio-chunk.ts')
      vi.resetModules()
      for (const node of document.querySelectorAll('style[data-plugin="dsh-card-studio"]')) {
        node.remove()
      }
    }
  })

  it('enforces complete readOnly guards, localizes export errors, manages Home delete focus/Escape, and rolls back 409 MIGRATION_FAILED', async () => {
    const origFetch = globalThis.fetch
    const { container, root, unmount } = mount()
    try {
      setLocalePreference('zh-CN')
      const roCard = createDefaultCard({ id: 'c_v3_m14_ro', title: '只读卡' })
      act(() => {
        root.render(
          <HomeView
            cards={[roCard]}
            readOnly={true}
            onCreateCustom={() => {}}
            onOpenCard={() => {}}
            onDuplicateCard={() => {}}
            onDeleteCard={() => {}}
            onOpenSettings={() => {}}
          />,
        )
      })
      expect(container.textContent).toContain(MESSAGES['zh-CN'].readOnlyBanner)
      expect(
        container.querySelector<HTMLButtonElement>('[data-fc-card-dup="c_v3_m14_ro"]')?.disabled,
      ).toBe(true)
      expect(
        container.querySelector<HTMLButtonElement>('[data-fc-card-del="c_v3_m14_ro"]')?.disabled,
      ).toBe(true)

      act(() => {
        root.render(
          <HomeView
            cards={[roCard]}
            readOnly={false}
            onCreateCustom={() => {}}
            onOpenCard={() => {}}
            onDuplicateCard={() => {}}
            onDeleteCard={() => {}}
            onOpenSettings={() => {}}
          />,
        )
      })
      const delBtn = container.querySelector<HTMLButtonElement>('[data-fc-card-del="c_v3_m14_ro"]')!
      act(() => {
        delBtn.click()
      })
      const cancelBtn = container.querySelector<HTMLButtonElement>(
        '[data-fc-cancel-delete="c_v3_m14_ro"]',
      )!
      expect(document.activeElement).toBe(cancelBtn)

      let bubbleEscSeen = 0
      const onBubbleEsc = (ev: KeyboardEvent) => {
        if (ev.key === 'Escape') bubbleEscSeen += 1
      }
      document.addEventListener('keydown', onBubbleEsc)
      try {
        const escEv = new KeyboardEvent('keydown', {
          key: 'Escape',
          bubbles: true,
          cancelable: true,
        })
        act(() => {
          container.dispatchEvent(escEv)
        })
        expect(escEv.defaultPrevented).toBe(true)
        expect(bubbleEscSeen).toBe(0)
      } finally {
        document.removeEventListener('keydown', onBubbleEsc)
      }
      const restoredDelBtn = container.querySelector<HTMLButtonElement>(
        '[data-fc-card-del="c_v3_m14_ro"]',
      )!
      expect(document.activeElement).toBe(restoredDelBtn)

      act(() => {
        restoredDelBtn.click()
      })
      act(() => {
        container.querySelector<HTMLButtonElement>('[data-fc-cancel-delete="c_v3_m14_ro"]')!.click()
      })
      expect(document.activeElement).toBe(
        container.querySelector<HTMLButtonElement>('[data-fc-card-del="c_v3_m14_ro"]'),
      )

      const roCustomTheme: ThemeDefinition = {
        schema: 1,
        id: 'custom/v3-m14',
        name: { 'zh-CN': '只读主题', 'zh-TW': '唯讀主題', en: 'RO Theme' },
        series: 'custom',
        tone: 'light',
        background: { type: 'solid', color: '#ffffff' },
        ink: '#111111',
        inkMuted: '#666666',
        accent: '#000000',
        surface: { fill: '#ffffff', opacity: 0.94 },
      }
      act(() => {
        root.render(
          <SettingsView
            settings={DEFAULT_SETTINGS}
            customThemes={[roCustomTheme]}
            customFonts={[]}
            fontTotalBytes={0}
            readOnly={true}
            onUpdateSettings={async () => {}}
            onDeleteTheme={async () => {}}
            onRefreshFonts={async () => {}}
          />,
        )
      })
      const themeDel = [
        ...container.querySelectorAll<HTMLButtonElement>('button[aria-label="删除"]'),
      ].find((b) => b.parentElement?.textContent?.includes('只读主题'))!
      expect(themeDel.disabled).toBe(true)

      act(() => {
        root.render(
          <EditorExportModal
            open={true}
            dark={false}
            readOnly={true}
            pageCount={1}
            isCustomSize={false}
            exportDims={{ width: 1080, height: 1440 }}
            exportFmt="png"
            exportScale={2}
            exporting={false}
            exportToast=""
            exportError="READ_ONLY_WORKSPACE"
            lastExportPath={null}
            onClose={() => {}}
            onChangeFmt={() => {}}
            onChangeScale={() => {}}
            onRunExport={() => {}}
          />,
        )
      })
      expect(
        container.querySelector<HTMLButtonElement>('[data-fc-export-action="workspace"]')?.disabled,
      ).toBe(true)
      expect(
        container.querySelector<HTMLButtonElement>('[data-fc-export-action="download"]')?.disabled,
      ).toBe(false)
      expect(container.textContent).toContain(MESSAGES['zh-CN'].readOnlyBanner)
      expect(container.textContent).not.toContain('READ_ONLY_WORKSPACE')

      for (const code of ['INVALID_PATH', 'SAVE_FAILED', 'PAYLOAD_TOO_LARGE']) {
        act(() => {
          root.render(
            <EditorExportModal
              open={true}
              dark={false}
              readOnly={false}
              pageCount={1}
              isCustomSize={false}
              exportDims={{ width: 1080, height: 1440 }}
              exportFmt="png"
              exportScale={2}
              exporting={false}
              exportToast=""
              exportError={code}
              lastExportPath={null}
              onClose={() => {}}
              onChangeFmt={() => {}}
              onChangeScale={() => {}}
              onRunExport={() => {}}
            />,
          )
        })
        expect(container.textContent).toContain(MESSAGES['zh-CN'].actionFailed)
        expect(container.textContent).not.toContain(code)
      }

      stubHostBridge({
        getWorkspaceDir: () => `/tmp/v3-m14-mig-${Date.now()}`,
      })
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url.includes('/settings') && init?.method === 'POST') {
          return new Response(JSON.stringify({ ok: false, error: 'MIGRATION_FAILED' }), {
            status: 409,
          })
        }
        if (url.includes('/settings')) {
          return new Response(
            JSON.stringify({
              ok: true,
              settings: { ...DEFAULT_SETTINGS, language: 'zh-CN', storageMode: 'workspace' },
              readOnly: false,
            }),
            { status: 200 },
          )
        }
        if (url.includes('/cards')) {
          return new Response(JSON.stringify({ ok: true, cards: [], readOnly: false }), {
            status: 200,
          })
        }
        if (url.includes('/themes')) {
          return new Response(JSON.stringify({ ok: true, themes: [] }), { status: 200 })
        }
        return new Response(JSON.stringify({ ok: true, fonts: [], totalBytes: 0 }), { status: 200 })
      }) as typeof fetch

      await act(async () => {
        root.render(<StudioApp key="v3-m14-mig" />)
        await new Promise((r) => setTimeout(r, 20))
      })
      act(() => {
        container.querySelector<HTMLButtonElement>('[data-fc-nav="settings"]')?.click()
      })
      const globalTab = [
        ...container.querySelectorAll<HTMLButtonElement>('button[role="tab"]'),
      ].find((b) => b.textContent === MESSAGES['zh-CN'].settingsStorageGlobal)!
      act(() => {
        globalTab.click()
      })
      const migrateBtn = [...container.querySelectorAll<HTMLButtonElement>('button')].find(
        (b) => b.textContent === MESSAGES['zh-CN'].settingsStorageMigrateBtn,
      )!
      await act(async () => {
        migrateBtn.click()
        await new Promise((r) => setTimeout(r, 20))
      })
      expect(container.querySelector('[data-fc-action-error]')).not.toBeNull()
      const wsTab = [...container.querySelectorAll<HTMLButtonElement>('button[role="tab"]')].find(
        (b) => b.textContent === MESSAGES['zh-CN'].settingsStorageWorkspace,
      )!
      expect(wsTab.getAttribute('aria-selected')).toBe('true')
    } finally {
      unmount()
      globalThis.fetch = origFetch
    }
  })

  it('surfaces HTTP status on non-JSON error responses and forwards AbortSignal on saveExport', async () => {
    const origFetch = globalThis.fetch
    try {
      globalThis.fetch = (async () =>
        new Response('<html>502 Bad Gateway</html>', { status: 502 })) as typeof fetch
      await expect(cardApi.health()).rejects.toThrow('HTTP 502')

      let seenSignal: AbortSignal | undefined
      globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
        seenSignal = init?.signal ?? undefined
        return new Response(
          JSON.stringify({
            ok: true,
            path: '/tmp/out.png',
            relativePath: 'cards/out.png',
            bytes: 2,
          }),
          { status: 200 },
        )
      }) as typeof fetch
      const ac = new AbortController()
      await (
        cardApi.saveExport as (
          p: {
            readonly title: string
            readonly pageIndex: number
            readonly ext: 'png' | 'jpg' | 'webp' | 'zip'
            readonly base64Data: string
          },
          signal?: AbortSignal,
        ) => Promise<unknown>
      )({ title: 'x', pageIndex: 1, ext: 'png', base64Data: 'AA==' }, ac.signal)
      expect(seenSignal).toBe(ac.signal)
    } finally {
      globalThis.fetch = origFetch
    }
  })

  it('honors SegmentedTabs disabled/noop, Tag tone, and Modal aria-modal/closeLabel/backdrop/Escape in primitive test stubs', () => {
    const { container, root } = mount()
    const tabChanges: string[] = []
    let modalCloses = 0
    const stubTabItems = [
      { value: 'a', label: 'A' },
      { value: 'b', label: 'B', disabled: true },
    ] as unknown as ReadonlyArray<{ readonly value: 'a' | 'b'; readonly label: string }>
    act(() => {
      root.render(
        <div>
          <SegmentedTabs
            label="t"
            value="a"
            onChange={(v: string) => tabChanges.push(v)}
            items={stubTabItems}
          />
          <Tag tone="neutral">Badge</Tag>
          <Modal open={true} title="Dialog" closeLabel="Dismiss" onClose={() => (modalCloses += 1)}>
            <span>Body</span>
          </Modal>
        </div>,
      )
    })
    const tabs = container.querySelectorAll<HTMLButtonElement>('[role="tab"]')
    act(() => {
      tabs[0]!.click()
      tabs[1]!.click()
    })
    expect(tabChanges).toEqual([])
    expect(tabs[1]!.disabled).toBe(true)
    expect(container.querySelector('[data-tone="neutral"]')?.textContent).toBe('Badge')

    const dialog = container.querySelector<HTMLElement>('[role="dialog"]')!
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    act(() => {
      container.querySelector<HTMLButtonElement>('button[aria-label="Dismiss"]')?.click()
    })
    expect(modalCloses).toBe(1)
    act(() => {
      dialog.click()
    })
    expect(modalCloses).toBe(2)
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(modalCloses).toBe(3)
  })

  it('reloads StudioApp when the same bridge object changes workspace or sessions notify', async () => {
    const origListCards = cardApi.listCards
    const origGetSettings = cardApi.getSettings
    const origListThemes = cardApi.listCustomThemes
    const origListFonts = cardApi.listFonts
    const firstMount = mount()
    const stamp = Date.now()
    const wsA = `/tmp/r-h1-a-${stamp}`
    const wsB = `/tmp/r-h1-b-${stamp}`
    const wsC = `/tmp/r-h1-c-${stamp}`
    try {
      setLocalePreference('zh-CN')
      let activeWs = wsA
      cardApi.listCards = async (opts) => ({
        ok: true,
        cards: [
          createDefaultCard({
            id: `c_${opts?.workspaceDir ?? 'none'}`,
            title:
              opts?.workspaceDir === wsC
                ? '工作区C卡片'
                : opts?.workspaceDir === wsB
                  ? '工作区B卡片'
                  : '工作区A卡片',
          }),
        ],
        readOnly: false,
      })
      cardApi.getSettings = async () => ({
        ok: true,
        settings: { ...DEFAULT_SETTINGS, language: 'zh-CN' },
        readOnly: false,
      })
      cardApi.listCustomThemes = async () => ({ ok: true, themes: [] })
      cardApi.listFonts = async () => ({ ok: true, fonts: [], totalBytes: 0 })

      const sameBridge = {
        getWorkspaceDir: () => activeWs,
      }
      stubHostBridge(sameBridge)
      await act(async () => {
        firstMount.root.render(<StudioApp key="r-h1-same-bridge" />)
        await new Promise((r) => setTimeout(r, 20))
      })
      expect(firstMount.container.textContent).toContain('工作区A卡片')

      activeWs = wsB
      await act(async () => {
        setHostBridge(sameBridge)
        await new Promise((r) => setTimeout(r, 25))
      })
      expect(firstMount.container.textContent).toContain('工作区B卡片')
      firstMount.unmount()

      const listListeners = new Set<() => void>()
      const wdListeners = new Set<() => void>()
      const effectCleanups: Array<() => void> = []
      let activeSid = 's1'
      let s2ProjCwd = wsB
      const sessionsMock = {
        list: {
          getSnapshot: () => ({
            byId: {
              s1: { id: 's1', cwd: wsA, retainedBy: { mainView: activeSid === 's1' ? 1 : 0 } },
              s2: { id: 's2', cwd: wsB, retainedBy: { mainView: activeSid === 's2' ? 1 : 0 } },
            },
          }),
          subscribe: (fn: () => void) => {
            listListeners.add(fn)
            return () => listListeners.delete(fn)
          },
        },
        binding: (sid: string) =>
          sid === 's2'
            ? {
                session: {
                  projections: {
                    faceOf: () => ({
                      getSnapshot: () => s2ProjCwd,
                      subscribe: (fn: () => void) => {
                        wdListeners.add(fn)
                        return () => wdListeners.delete(fn)
                      },
                    }),
                  },
                },
              }
            : undefined,
      }
      const pluginCtx = {
        inject() {},
        effect(cb: () => () => void) {
          const cleanup = cb()
          if (typeof cleanup === 'function') effectCleanups.push(cleanup)
        },
        slots: { inject: () => () => {}, register: () => () => {} },
        sessions: sessionsMock,
      }
      applyClientPlugin(pluginCtx as unknown as Parameters<typeof applyClientPlugin>[0])
      const secondMount = mount()
      try {
        await act(async () => {
          secondMount.root.render(<StudioApp key="r-h1-sessions" />)
          await new Promise((r) => setTimeout(r, 20))
        })
        expect(secondMount.container.textContent).toContain('工作区A卡片')

        activeSid = 's2'
        await act(async () => {
          for (const fn of listListeners) fn()
          await new Promise((r) => setTimeout(r, 25))
        })
        expect(secondMount.container.textContent).toContain('工作区B卡片')

        s2ProjCwd = wsC
        await act(async () => {
          for (const fn of wdListeners) fn()
          await new Promise((r) => setTimeout(r, 25))
        })
        expect(secondMount.container.textContent).toContain('工作区C卡片')
      } finally {
        secondMount.unmount()
        for (const fn of effectCleanups) fn()
      }
    } finally {
      firstMount.unmount()
      cardApi.listCards = origListCards
      cardApi.getSettings = origGetSettings
      cardApi.listCustomThemes = origListThemes
      cardApi.listFonts = origListFonts
    }
  })

  it('flushes pending unmount autosave to opening workspace and does not pollute new workspace', async () => {
    const origListCards = cardApi.listCards
    const origGetSettings = cardApi.getSettings
    const origListThemes = cardApi.listCustomThemes
    const origListFonts = cardApi.listFonts
    const origSaveCard = cardApi.saveCard
    const firstMount = mount()
    const stamp = Date.now()
    const wsA = `/tmp/r-h2-a-${stamp}`
    const wsB = `/tmp/r-h2-b-${stamp}`
    try {
      setLocalePreference('zh-CN')
      let activeWs = wsA
      const saveCalls: Array<{
        readonly id: string
        readonly title: string
        readonly ws?: string
      }> = []
      const cardA = createDefaultCard({ id: 'c_rh2_a', title: 'A原题' })
      const cardB = createDefaultCard({ id: 'c_rh2_b', title: 'B卡片' })
      cardApi.listCards = async (opts) => ({
        ok: true,
        cards: opts?.workspaceDir === wsB ? [cardB] : [cardA],
        readOnly: false,
      })
      cardApi.getSettings = async () => ({
        ok: true,
        settings: { ...DEFAULT_SETTINGS, storageMode: 'workspace', language: 'zh-CN' },
        readOnly: false,
      })
      cardApi.listCustomThemes = async () => ({ ok: true, themes: [] })
      cardApi.listFonts = async () => ({ ok: true, fonts: [], totalBytes: 0 })
      cardApi.saveCard = async (card, ws) => {
        saveCalls.push({ id: card.id, title: card.title, ws })
        return {
          ok: true,
          card,
          path: `${ws ?? ''}/card.json`,
          relativePath: 'cards/card.json',
          persisted: true,
          readOnly: false,
        }
      }
      stubHostBridge({
        getWorkspaceDir: () => activeWs,
      })

      await act(async () => {
        firstMount.root.render(<StudioApp key="r-h2" />)
        await new Promise((r) => setTimeout(r, 20))
      })
      act(() => {
        firstMount.container.querySelector<HTMLElement>('[aria-label="A原题"]')?.click()
      })
      const titleEl = firstMount.container.querySelector<HTMLElement>('[data-fc-card-title]')!
      act(() => {
        titleEl.focus()
        titleEl.textContent = 'A未保存草稿'
        titleEl.blur()
      })
      expect(saveCalls).toHaveLength(0)

      activeWs = wsB
      await act(async () => {
        stubHostBridge({
          getWorkspaceDir: () => activeWs,
        })
        await new Promise((r) => setTimeout(r, 30))
      })

      expect(saveCalls).toEqual([{ id: 'c_rh2_a', title: 'A未保存草稿', ws: wsA }])
      expect(firstMount.container.textContent).toContain('B卡片')
      expect(firstMount.container.textContent).not.toContain('A未保存草稿')

      cardApi.listCards = async (opts) => {
        if (opts?.workspaceDir === wsA) return new Promise(() => {})
        return { ok: true, cards: [cardB], readOnly: false }
      }
      firstMount.unmount()
      activeWs = wsA
      stubHostBridge({
        getWorkspaceDir: () => activeWs,
      })
      const returnMount = mount()
      try {
        await act(async () => {
          returnMount.root.render(<StudioApp key="r-h2-back-a" />)
          await Promise.resolve()
        })
        expect(returnMount.container.textContent).toContain('A未保存草稿')
      } finally {
        returnMount.unmount()
      }
    } finally {
      firstMount.unmount()
      cardApi.listCards = origListCards
      cardApi.getSettings = origGetSettings
      cardApi.listCustomThemes = origListThemes
      cardApi.listFonts = origListFonts
      cardApi.saveCard = origSaveCard
    }
  })

  it('fires notifySettingsChanged when a superseded queued write succeeds and a later write fails', async () => {
    const origUpdateSettings = cardApi.updateSettings
    try {
      const seqRef = { current: 0 }
      const committedRef: { current: UserSettings } = {
        current: { ...DEFAULT_SETTINGS, defaultTheme: 'cream-paper', defaultSize: '3:4' },
      }
      let uiSettings = committedRef.current
      let callNum = 0
      cardApi.updateSettings = async (patch) => {
        callNum += 1
        if (callNum === 1) {
          return { ok: true, settings: { ...committedRef.current, ...patch } }
        }
        throw new Error('write 2 failed')
      }
      const versionBefore = getSettingsVersionSnapshot()
      const p1 = runSettingsUpdate({
        reqSeqRef: seqRef,
        committedRef,
        patch: { defaultTheme: 'dark-ink' },
        migrateCards: false,
        ws: undefined,
        prevSettings: uiSettings,
        setSettings: (s) => {
          uiSettings = s
        },
        setError: () => {},
        source: 'studio',
      })
      const p2 = runSettingsUpdate({
        reqSeqRef: seqRef,
        committedRef,
        patch: { defaultSize: '1:1' },
        migrateCards: false,
        ws: undefined,
        prevSettings: uiSettings,
        setSettings: (s) => {
          uiSettings = s
        },
        setError: () => {},
        source: 'studio',
      })
      const [r1, r2] = await Promise.all([p1, p2])
      expect(r1).toBe(false)
      expect(r2).toBe(false)
      expect(committedRef.current.defaultTheme).toBe('dark-ink')
      expect(uiSettings.defaultTheme).toBe('dark-ink')
      expect(getSettingsVersionSnapshot()).toBe(versionBefore + 1)
    } finally {
      cardApi.updateSettings = origUpdateSettings
    }
  })

  it('localizes cold-boot default locale, note/qa badges, autoHeight, untitled cards, export filenames, accessibility labels, and runtime errors', async () => {
    const origLang = document.documentElement.lang
    const origFetch = globalThis.fetch
    const origReader = globalThis.FileReader
    const origImage = globalThis.Image
    const origCreateElement = document.createElement.bind(document)
    const origDeleteFont = cardApi.deleteFont
    const { container, root, unmount } = mount()
    const g = globalThis as Record<string, unknown>
    const prevLocaleState = g.__dshCardStudioLocale__
    try {
      document.documentElement.lang = 'en'
      delete g.__dshCardStudioLocale__
      vi.resetModules()
      const freshLocale = await import('../src/client/locale.ts')
      expect(freshLocale.getLocalePreference()).toBe('auto')
      expect(freshLocale.resolveActiveLocale()).toBe('en')
      document.documentElement.lang = 'zh-TW'
      expect(freshLocale.resolveActiveLocale()).toBe('zh-TW')
      freshLocale.setLocalePreference('zh-CN')
      expect(freshLocale.resolveActiveLocale()).toBe('zh-CN')

      vi.resetModules()
      vi.doMock('../src/client/chunks/studio-chunk.ts', async () => {
        throw new Error('Failed to fetch dynamically imported module: secret.js\n at crash')
      })
      const failLoader = await import('../src/client/chunk-loader.ts')
      const { LazyStudioMain } = await import('../src/client/shell/LazyStudioMain.tsx')
      await expect(failLoader.loadStudioChunk()).rejects.toThrow()
      const shellMount = mount()
      act(() => {
        shellMount.root.render(<LazyStudioMain />)
      })
      const alertText = shellMount.container.querySelector('[role="alert"]')?.textContent ?? ''
      expect(alertText).toContain('方寸卡片加载失败')
      expect(alertText).not.toContain('Failed to fetch')
      expect(alertText).not.toContain('secret.js')
      shellMount.unmount()
      vi.doUnmock('../src/client/chunks/studio-chunk.ts')
      vi.resetModules()
      document.documentElement.lang = origLang

      const noteCard = createDefaultCard({
        id: 'c_wa_note',
        template: 'note',
        title: '便笺卡',
        markdown: '正文',
      })
      const qaCard = createDefaultCard({
        id: 'c_wa_qa',
        template: 'qa',
        title: '',
        markdown: 'Q: 第一个问题？\n\nA: 第一个回答。',
      })
      const qaFallbackCard = createDefaultCard({
        id: 'c_wa_qaf',
        template: 'qa',
        title: '',
        markdown: '回退问题\n\n回退回答',
      })

      setLocalePreference('zh-CN')
      act(() => {
        root.render(<CardRenderer card={noteCard} editable={false} />)
      })
      const noteHdrSingle = container.querySelector('[data-fc-note-header]')
      expect(noteHdrSingle).not.toBeNull()
      expect(noteHdrSingle!.textContent).toBe('')

      setLocalePreference('zh-CN')
      act(() => {
        root.render(<CardRenderer card={qaCard} editable={false} />)
      })
      const staticQaRich = container.querySelector<HTMLElement>('[data-fc-rich-body]')!
      expect(staticQaRich.style.getPropertyValue('--qa-q')).toBe('"问"')
      expect(staticQaRich.style.getPropertyValue('--qa-a')).toBe('"答"')
      expect(
        staticQaRich.querySelector('[data-fc-block="qa"][data-qa-role="q"]')?.textContent,
      ).toBe('第一个问题？')
      expect(
        staticQaRich.querySelector('[data-fc-block="qa"][data-qa-role="a"]')?.textContent,
      ).toBe('第一个回答。')

      act(() => {
        root.render(<CardRenderer card={qaFallbackCard} editable={true} onBodyEdit={() => {}} />)
      })
      expect(container.querySelector('[data-fc-qa-q]')?.textContent).toBe('问')
      const richStyleEl = container.querySelector<HTMLElement>('[data-fc-rich-body]')!
      expect(richStyleEl.style.getPropertyValue('--qa-q')).toBe('"问"')
      expect(richStyleEl.style.getPropertyValue('--qa-a')).toBe('"答"')

      act(() => {
        setLocalePreference('zh-TW')
        root.render(<CardRenderer card={qaCard} editable={true} onBodyEdit={() => {}} />)
      })
      const richTwEl = container.querySelector<HTMLElement>('[data-fc-rich-body]')!
      expect(richTwEl.style.getPropertyValue('--qa-q')).toBe('"問"')

      act(() => {
        setLocalePreference('en')
        root.render(<CardRenderer card={qaCard} editable={true} onBodyEdit={() => {}} />)
      })
      const richEnEl = container.querySelector<HTMLElement>('[data-fc-rich-body]')!
      expect(richEnEl.style.getPropertyValue('--qa-q')).toBe('"Q"')

      const autoSizeCard = createDefaultCard({
        id: 'c_wa_auto',
        title: '',
        size: { preset: 'auto' },
        markdown: '自动高度',
        elements: { qrcode: 'https://example.com' },
      })
      act(() => {
        setLocalePreference('zh-CN')
        root.render(<CardRenderer card={autoSizeCard} editable={false} />)
      })
      expect(container.querySelector('svg[data-fc-qr]')?.getAttribute('aria-label')).toBe('二维码')

      act(() => {
        root.render(
          <HomeView
            cards={[autoSizeCard]}
            onCreateCustom={() => {}}
            onOpenCard={() => {}}
            onDuplicateCard={() => {}}
            onDeleteCard={() => {}}
            onOpenSettings={() => {}}
          />,
        )
      })
      expect(container.textContent).toContain('未命名卡片')
      expect(container.textContent).not.toContain('c_wa_auto')

      act(() => {
        root.render(
          <EditorView
            initialCard={autoSizeCard}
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
      expect(container.querySelector('[data-fc-size-chip]')?.textContent).toContain('1080×自适应')
      expect(container.querySelector('[role="tablist"][aria-label="属性面板"]')).not.toBeNull()

      act(() => {
        root.render(
          <EditorInspector
            tab="layout"
            card={autoSizeCard}
            settings={DEFAULT_SETTINGS}
            activeBrand={DEFAULT_BRAND}
            resolvedFootnote={resolveCardFootnote(autoSizeCard, DEFAULT_BRAND, '扫码查看')}
            customThemes={[]}
            customFonts={[]}
            canvas={resolveCardCanvas(autoSizeCard.size)}
            exportDims={{ width: 1080, height: null }}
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
      expect(container.textContent).toContain('1080×自适应')

      act(() => {
        root.render(
          <EditorExportModal
            open={true}
            dark={false}
            pageCount={1}
            isCustomSize={false}
            exportDims={{ width: 1080, height: null }}
            exportFmt="png"
            exportScale={3}
            exporting={false}
            exportToast=""
            exportError={null}
            lastExportPath={null}
            onClose={() => {}}
            onChangeFmt={() => {}}
            onChangeScale={() => {}}
            onRunExport={() => {}}
          />,
        )
      })
      expect(container.textContent).toContain('1080 × 自适应 像素')

      const todayStamp = new Date().toISOString().slice(0, 10)
      expect(buildExportFileName('', 1, 'png')).toBe(`方寸卡片-${todayStamp}-01.png`)
      expect(buildExportFileName('', 1, 'png', 'card-studio')).toBe(
        `card-studio-${todayStamp}-01.png`,
      )

      const zhMsg = MESSAGES['zh-CN']
      for (const code of [
        'NO_EXPORT_PAGES',
        'EXPORT_ABORTED',
        'SVG_RASTER_FAILED',
        'CANVAS_ENCODE_FAILED',
        'IMAGE_READ_FAILED',
        'Internal server error',
        'Card not found',
        'Invalid image dataUrl',
        'Unsupported export format',
        'HTTP 502',
      ]) {
        expect(localizeExportError(code, zhMsg)).toBe(zhMsg.actionFailed)
      }
      expect(localizeExportError('CLIPBOARD_UNSUPPORTED', zhMsg)).toBe(zhMsg.exportCopyBlocked)
      expect(localizeExportError('READ_ONLY_WORKSPACE', zhMsg)).toBe(zhMsg.readOnlyBanner)

      cardApi.deleteFont = async () => {
        throw new Error('Internal server error')
      }
      act(() => {
        root.render(
          <SettingsView
            settings={DEFAULT_SETTINGS}
            customThemes={[]}
            customFonts={[
              {
                id: 'f1',
                family: 'TestFont',
                fileName: 'f1.ttf',
                format: 'truetype',
                sizeBytes: 1024,
                addedAt: '2026-01-01T00:00:00.000Z',
              },
            ]}
            fontTotalBytes={1024}
            onUpdateSettings={async () => {}}
            onDeleteTheme={async () => {}}
            onRefreshFonts={async () => {}}
          />,
        )
      })
      const delFontBtn = container.querySelector<HTMLButtonElement>(
        '[data-fc-settings-fonts] button[aria-label="删除"]',
      )!
      await act(async () => {
        delFontBtn.click()
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(container.querySelector('[data-fc-settings-fonts] [role="status"]')?.textContent).toBe(
        zhMsg.actionFailed,
      )

      globalThis.FileReader = class ForbiddenFileReader {
        readAsDataURL() {
          throw new Error('FileReader should not be called in exporter')
        }
      } as unknown as typeof FileReader
      globalThis.fetch = (async () => ({
        ok: true,
        blob: async () => new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' }),
      })) as unknown as typeof fetch
      let capturedSvgSrc = ''
      globalThis.Image = class MockSvgImage {
        decoding = ''
        onload: (() => void) | null = null
        onerror: (() => void) | null = null
        set src(v: string) {
          capturedSvgSrc = v
          queueMicrotask(() => this.onload?.())
        }
      } as unknown as typeof Image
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
            cb(new Blob(['PNG'], { type: 'image/png' }))
          }) as unknown as typeof canvas.toBlob
        }
        return el
      }) as typeof document.createElement

      const hostNode = document.createElement('div')
      const assetImg = document.createElement('img')
      assetImg.setAttribute('src', '/api/card-studio/assets/inline_wa.png')
      Object.defineProperty(assetImg, 'complete', { value: true })
      Object.defineProperty(assetImg, 'naturalWidth', { value: 10 })
      hostNode.appendChild(assetImg)
      const rasterRes = await rasterizeCardElement(hostNode, 1, {
        format: 'png',
        scale: 1,
        logicalWidth: 360,
      })
      expect(rasterRes.blob.size).toBeGreaterThan(0)
      expect(decodeURIComponent(capturedSvgSrc)).toContain('data:image/png;base64,iVBORw==')
    } finally {
      unmount()
      document.documentElement.lang = origLang
      if (prevLocaleState !== undefined) {
        g.__dshCardStudioLocale__ = prevLocaleState
      }
      globalThis.fetch = origFetch
      globalThis.FileReader = origReader
      globalThis.Image = origImage
      document.createElement = origCreateElement
      cardApi.deleteFont = origDeleteFont
    }
  })

  it('converts zh-TW footnoteTextPlaceholder without Simplified Chinese residue', () => {
    expect(MESSAGES['zh-TW'].footnoteTextPlaceholder).toBe('自訂一行腳註、出處或版權說明（可留空）')
    expect(MESSAGES['zh-TW'].footnoteTextPlaceholder).not.toMatch(/[处权说]/)
  })

  it('invalidates workspaceCardsCache on storageMode change across EmbeddedSettingsSection and unmount', async () => {
    const origListCards = cardApi.listCards
    const origGetSettings = cardApi.getSettings
    const origListThemes = cardApi.listCustomThemes
    const origListFonts = cardApi.listFonts
    const origUpdateSettings = cardApi.updateSettings
    let activeMount = mount()
    try {
      setLocalePreference('zh-CN')
      const ws = `/tmp/wavec-mode-${Date.now()}`
      stubHostBridge({
        getWorkspaceDir: () => ws,
      })
      let serverSettings: UserSettings = {
        ...DEFAULT_SETTINGS,
        language: 'zh-CN',
        storageMode: 'workspace',
      }
      const oldWsCard = createDefaultCard({ id: 'c_wc_ws', title: '工作区缓存卡' })
      const globalCard = createDefaultCard({ id: 'c_wc_glob', title: '全局目录卡' })
      let failCards = false
      cardApi.listCards = async () => {
        if (failCards) throw new Error('network down')
        return {
          ok: true,
          cards: serverSettings.storageMode === 'workspace' ? [oldWsCard] : [globalCard],
          readOnly: false,
        }
      }
      cardApi.getSettings = async () => ({ ok: true, settings: serverSettings, readOnly: false })
      cardApi.listCustomThemes = async () => ({ ok: true, themes: [] })
      cardApi.listFonts = async () => ({ ok: true, fonts: [], totalBytes: 0 })
      cardApi.updateSettings = async (patch) => {
        serverSettings = { ...serverSettings, ...patch }
        return { ok: true, settings: serverSettings }
      }

      await act(async () => {
        activeMount.root.render(<StudioApp key="wavec-mount-1" />)
        await new Promise((r) => setTimeout(r, 20))
      })
      expect(activeMount.container.textContent).toContain('工作区缓存卡')

      activeMount.unmount()

      activeMount = mount()
      await act(async () => {
        activeMount.root.render(<EmbeddedSettingsSection key="wavec-embedded" />)
        await new Promise((r) => setTimeout(r, 20))
      })
      const globalBtn = [
        ...activeMount.container.querySelectorAll<HTMLButtonElement>('button'),
      ].find((b) => b.textContent?.trim() === MESSAGES['zh-CN'].settingsStorageGlobal)
      expect(globalBtn).toBeDefined()
      act(() => {
        globalBtn!.click()
      })
      const switchOnlyBtn = [
        ...activeMount.container.querySelectorAll<HTMLButtonElement>('button'),
      ].find((b) => b.textContent?.trim() === MESSAGES['zh-CN'].settingsStorageSwitchOnlyBtn)
      expect(switchOnlyBtn).toBeDefined()
      await act(async () => {
        switchOnlyBtn!.click()
        await new Promise((r) => setTimeout(r, 20))
      })
      expect(serverSettings.storageMode).toBe('global')
      activeMount.unmount()

      failCards = true
      activeMount = mount()
      await act(async () => {
        activeMount.root.render(<StudioApp key="wavec-mount-2" />)
        await new Promise((r) => setTimeout(r, 20))
      })
      expect(activeMount.container.querySelector('[data-fc-home-error]')).not.toBeNull()
      expect(activeMount.container.textContent).not.toContain('工作区缓存卡')
      activeMount.unmount()

      failCards = false
      activeMount = mount()
      await act(async () => {
        activeMount.root.render(<StudioApp key="wavec-mount-3" />)
        await new Promise((r) => setTimeout(r, 20))
      })
      expect(activeMount.container.textContent).toContain('全局目录卡')
      activeMount.unmount()

      serverSettings = { ...serverSettings, storageMode: 'workspace' }
      activeMount = mount()
      await act(async () => {
        activeMount.root.render(<EmbeddedSettingsSection key="wavec-embedded-2" />)
        await new Promise((r) => setTimeout(r, 20))
      })
      activeMount.unmount()

      failCards = true
      activeMount = mount()
      await act(async () => {
        activeMount.root.render(<StudioApp key="wavec-mount-4" />)
        await new Promise((r) => setTimeout(r, 20))
      })
      expect(activeMount.container.querySelector('[data-fc-home-error]')).not.toBeNull()
      expect(activeMount.container.textContent).not.toContain('全局目录卡')
    } finally {
      activeMount.unmount()
      cardApi.listCards = origListCards
      cardApi.getSettings = origGetSettings
      cardApi.listCustomThemes = origListThemes
      cardApi.listFonts = origListFonts
      cardApi.updateSettings = origUpdateSettings
    }
  })

  it('renders SettingsView readonly/tones/layout, ExportModal readonly and order, round SVG caps, aria-live, dark page-title hover, and unified button sizes', async () => {
    const origImportFont = cardApi.importFont
    const origListFonts = cardApi.listFonts
    const { container, root, unmount } = mount()
    try {
      setLocalePreference('zh-CN')
      act(() => {
        root.render(
          <SettingsView
            embedded={true}
            settings={DEFAULT_SETTINGS}
            customThemes={[]}
            customFonts={[]}
            fontTotalBytes={0}
            readOnly={true}
            onUpdateSettings={async () => {}}
            onDeleteTheme={async () => {}}
            onRefreshFonts={async () => {}}
          />,
        )
      })
      expect(container.querySelector('[data-fc-readonly-banner]')?.textContent ?? '').toContain(
        MESSAGES['zh-CN'].readOnlyBanner,
      )
      const langLabel = [...container.querySelectorAll('span')].find(
        (el) => el.textContent === MESSAGES['zh-CN'].settingsLanguage,
      )
      const langCard = langLabel?.closest('section')
      const langStorageWrap = langCard?.parentElement
      expect(langStorageWrap?.className).toContain(studioCss.dW)
      expect(langStorageWrap?.className).not.toContain(studioCss.field)

      const brandFontSelect = container.querySelector<HTMLSelectElement>(
        `select[aria-label="${MESSAGES['zh-CN'].fontPairLabel}"]`,
      )
      const brandThemeSelect = container.querySelector<HTMLSelectElement>(
        `select[aria-label="${MESSAGES['zh-CN'].tabBg}"]`,
      )
      expect(brandFontSelect?.className).toContain(studioCss.fw)
      expect(brandThemeSelect?.className).toContain(studioCss.fw)
      expect(brandFontSelect?.closest(`.${studioCss.iG2}`)).not.toBeNull()
      expect(brandThemeSelect?.closest(`.${studioCss.iG2}`)).not.toBeNull()

      act(() => {
        root.render(
          <SettingsView
            settings={DEFAULT_SETTINGS}
            customThemes={[]}
            customFonts={[]}
            fontTotalBytes={0}
            readOnly={false}
            onUpdateSettings={async () => {}}
            onDeleteTheme={async () => {}}
            onRefreshFonts={async () => {}}
          />,
        )
      })
      const badFont = new File(['bad'], 'bad.woff', { type: 'font/woff' })
      const fontInput = container
        .querySelector('[data-fc-settings-fonts]')!
        .querySelector<HTMLInputElement>('input[type="file"]')!
      Object.defineProperty(fontInput, 'files', { configurable: true, value: [badFont] })
      await act(async () => {
        fontInput.dispatchEvent(new Event('change', { bubbles: true }))
        await Promise.resolve()
      })
      const fontErrEl = container.querySelector('[data-fc-settings-fonts] [role="status"]')
      expect(fontErrEl?.getAttribute('data-tone')).toBe('error')

      cardApi.importFont = async () => ({
        ok: true,
        font: {
          id: 'f_ok',
          family: 'TestFont',
          fileName: 'TestFont.ttf',
          format: 'truetype',
          sizeBytes: 8,
          addedAt: '2026-01-01T00:00:00.000Z',
        },
        fonts: [],
        totalBytes: 0,
      })
      cardApi.listFonts = async () => ({ ok: true, fonts: [], totalBytes: 0 })
      const okFont = {
        name: 'TestFont.ttf',
        size: 8,
        arrayBuffer: async () => new Uint8Array([0, 1, 0, 0, 0, 0, 0, 0]).buffer,
      } as unknown as File
      Object.defineProperty(fontInput, 'files', { configurable: true, value: [okFont] })
      await act(async () => {
        fontInput.dispatchEvent(new Event('change', { bubbles: true }))
        await Promise.resolve()
        await Promise.resolve()
      })
      const fontOkEl = container.querySelector('[data-fc-settings-fonts] [role="status"]')
      expect(fontOkEl?.getAttribute('data-tone')).toBe('ok')

      act(() => {
        root.render(
          <SettingsView
            settings={{
              ...DEFAULT_SETTINGS,
              brands: [{ ...DEFAULT_BRAND, avatarMode: 'image' }],
            }}
            customThemes={[]}
            customFonts={[]}
            fontTotalBytes={0}
            readOnly={false}
            onUpdateSettings={async () => {}}
            onDeleteTheme={async () => {}}
            onRefreshFonts={async () => {}}
          />,
        )
      })
      const badAvatar = new File(['x'], 'bad.txt', { type: 'text/plain' })
      const avatarInput = container.querySelector<HTMLInputElement>('input[accept="image/*"]')!
      Object.defineProperty(avatarInput, 'files', { configurable: true, value: [badAvatar] })
      await act(async () => {
        avatarInput.dispatchEvent(new Event('change', { bubbles: true }))
        await new Promise((r) => setTimeout(r, 15))
      })
      expect(container.querySelector('[data-fc-avatar-feedback]')?.getAttribute('data-tone')).toBe(
        'error',
      )

      act(() => {
        root.render(
          <EditorExportModal
            open={true}
            dark={false}
            readOnly={true}
            pageCount={2}
            currentPageNum={1}
            isCustomSize={false}
            exportDims={{ width: 1080, height: 1440 }}
            exportFmt="png"
            exportScale={2}
            exporting={false}
            exportToast=""
            exportError={null}
            lastExportPath={null}
            onClose={() => {}}
            onChangeFmt={() => {}}
            onChangeScale={() => {}}
            onRunExport={() => {}}
          />,
        )
      })
      expect(container.querySelector('[data-fc-readonly-hint]')?.textContent ?? '').toContain(
        MESSAGES['zh-CN'].readOnlyBanner,
      )
      const modalBtns = [...container.querySelectorAll('[data-fc-export-action]')].map((el) =>
        el.getAttribute('data-fc-export-action'),
      )
      expect(modalBtns).toEqual(['workspace', 'download'])

      act(() => {
        root.render(
          <>
            <BrandSealIcon />
            {dshSvg(14, <path d="M2 8h12" />)}
            <LazySettingsSection />
            <StudioTopBar onBack={() => {}} backLabel="返回" title="标题" />
          </>,
        )
      })
      const svgs = [...container.querySelectorAll('svg')]
      expect(svgs.length).toBeGreaterThanOrEqual(2)
      for (const svg of svgs.slice(0, 2)) {
        expect(svg.getAttribute('stroke-linecap')).toBe('round')
        expect(svg.getAttribute('stroke-linejoin')).toBe('round')
      }
      expect(container.querySelector('[role="status"]')?.getAttribute('aria-live')).toBe('polite')
      expect(container.querySelector('button[aria-label="返回"]')?.className).toContain(
        studioCss.tbI,
      )

      const darkMultiCard = createDefaultCard({
        id: 'c_w1_dark_title',
        theme: 'mose/yantai',
        content: {
          pages: [
            { id: 'p1', title: '第一页', markdown: '一页内容', images: [] },
            { id: 'p2', title: '', markdown: '二页内容', images: [] },
          ],
        },
      })
      act(() => {
        root.render(
          <CardRenderer
            card={darkMultiCard}
            pageIndex={1}
            editable={true}
            onTitleEdit={() => {}}
            onBodyEdit={() => {}}
          />,
        )
      })
      const addPageTitleBtn = container.querySelector<HTMLButtonElement>(
        '[data-fc-add-page-title]',
      )!
      expect(addPageTitleBtn.dataset.dark).toBe('true')
      expect(addPageTitleBtn.style.background).toBe('')

      const bgImgCard = createDefaultCard({
        id: 'c_w1_bg_img',
        overrides: {
          background: {
            type: 'image',
            dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
            blur: 10,
            dim: 0.42,
          },
        },
      })
      act(() => {
        root.render(
          <EditorInspector
            tab="bg"
            card={bgImgCard}
            settings={DEFAULT_SETTINGS}
            activeBrand={DEFAULT_BRAND}
            resolvedFootnote={{
              author: '',
              handle: '',
              footnoteText: '',
              qrLabel: '',
              avatarMode: 'none',
              avatarShape: 'circle',
              avatarText: '',
              avatarEmoji: '',
              avatarImage: null,
              accentColor: '#000000',
            }}
            customThemes={[]}
            customFonts={[]}
            canvas={resolveCardCanvas(bgImgCard.size)}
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
      expect(container.querySelector('[data-fc-clear-bg]')?.className).toContain(
        studioCss.headerActionBtn,
      )
    } finally {
      unmount()
      cardApi.importFont = origImportFont
      cardApi.listFonts = origListFonts
    }
  })

  it('shows subtle loading status in EmbeddedSettingsSection while initial fetchSettingsBundle is in flight', async () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    let dynRoot: ReturnType<typeof createRoot> | null = null
    try {
      vi.resetModules()
      const dynReact = await import('react')
      const dynReactDom = await import('react-dom/client')
      const dynApi = await import('../src/client/api-client.ts')
      const dynLocale = await import('../src/client/i18n.ts')
      const dynStudio = await import('../src/client/studio/StudioApp.tsx')
      dynLocale.setLocalePreference('zh-CN')

      let resolveSettings!: (v: Awaited<ReturnType<typeof dynApi.cardApi.getSettings>>) => void
      dynApi.cardApi.getSettings = () =>
        new Promise((res) => {
          resolveSettings = res
        })
      dynApi.cardApi.listCustomThemes = async () => ({ ok: true, themes: [] })
      dynApi.cardApi.listFonts = async () => ({ ok: true, fonts: [], totalBytes: 0 })

      dynRoot = dynReactDom.createRoot(container)
      dynReact.act(() => {
        dynRoot!.render(dynReact.createElement(dynStudio.EmbeddedSettingsSection))
      })
      expect(container.querySelector('[role="status"]')?.textContent ?? '').toContain(
        MESSAGES['zh-CN'].loadingStudio,
      )
      expect(container.querySelector('select')).toBeNull()

      await dynReact.act(async () => {
        resolveSettings({ ok: true, settings: DEFAULT_SETTINGS, readOnly: false })
        await new Promise((r) => setTimeout(r, 20))
      })
      expect(container.querySelector('select')).not.toBeNull()
    } finally {
      if (dynRoot) {
        const { act: dynAct } = await import('react')
        dynAct(() => {
          dynRoot!.unmount()
        })
      }
      vi.resetModules()
      container.remove()
    }
  })

  it('restores HomeView delete-cancel focus under StrictMode and ignores self-originated settings bus events', () => {
    const { container, root } = mount()
    setLocalePreference('zh-CN')
    const cardA = createDefaultCard({ id: 'c_strict_a', title: '严苛模式卡 A', markdown: '正文' })
    const cardB = createDefaultCard({ id: 'c_strict_b', title: '严苛模式卡 B', markdown: '正文' })

    act(() => {
      root.render(
        <StrictMode>
          <HomeView
            cards={[cardA, cardB]}
            onCreateCustom={() => {}}
            onOpenCard={() => {}}
            onDuplicateCard={() => {}}
            onDeleteCard={() => {}}
            onOpenSettings={() => {}}
          />
        </StrictMode>,
      )
    })

    const delBtnA = container.querySelector<HTMLButtonElement>('[data-fc-card-del="c_strict_a"]')!
    act(() => {
      delBtnA.click()
    })
    const cancelBtnA = container.querySelector<HTMLButtonElement>(
      '[data-fc-cancel-delete="c_strict_a"]',
    )!
    expect(cancelBtnA).not.toBeNull()
    expect(document.activeElement).toBe(cancelBtnA)

    act(() => {
      cancelBtnA.click()
    })
    const restoredDelBtnA = container.querySelector<HTMLButtonElement>(
      '[data-fc-card-del="c_strict_a"]',
    )!
    expect(document.activeElement).toBe(restoredDelBtnA)

    act(() => {
      restoredDelBtnA.click()
    })
    expect(document.activeElement).toBe(
      container.querySelector<HTMLButtonElement>('[data-fc-cancel-delete="c_strict_a"]'),
    )
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(document.activeElement).toBe(
      container.querySelector<HTMLButtonElement>('[data-fc-card-del="c_strict_a"]'),
    )

    const seenForeign: number[] = []
    function BusProbe() {
      const v = useForeignSettingsVersion('probe-a')
      seenForeign.push(v)
      return <div data-fc-bus-v={v} />
    }
    act(() => {
      root.render(
        <StrictMode>
          <BusProbe />
        </StrictMode>,
      )
    })
    const v0 = seenForeign[seenForeign.length - 1]!
    act(() => {
      notifySettingsChanged('probe-a')
    })
    expect(seenForeign[seenForeign.length - 1]).toBe(v0)
    act(() => {
      notifySettingsChanged('probe-b')
      notifySettingsChanged('probe-a')
    })
    expect(seenForeign[seenForeign.length - 1]).toBe(v0 + 1)
  })

  it('R2-P2-03 & R2-P1-03: threads explicit workspaceDir to asset uploads and active locale to duplicate/export API requests', async () => {
    const origFetch = globalThis.fetch
    const origReader = globalThis.FileReader
    const origImage = globalThis.Image
    const { container, root, unmount } = mount()
    const requests: Array<{ readonly url: string; readonly body: Record<string, unknown> }> = []

    class FakePngReader {
      result = 'data:image/png;base64,iVBORw0KGgo='
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      readAsDataURL() {
        queueMicrotask(() => this.onload?.())
      }
    }
    class FakeImg {
      naturalWidth = 48
      naturalHeight = 48
      decoding = ''
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      set src(_v: string) {
        queueMicrotask(() => this.onload?.())
      }
    }

    try {
      globalThis.FileReader = FakePngReader as unknown as typeof FileReader
      globalThis.Image = FakeImg as unknown as typeof Image
      stubHostBridge({
        getWorkspaceDir: () => '/tmp/bridge-other-ws',
      })
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {}
        requests.push({ url, body })
        if (url === API_ROUTES.assets) {
          return new Response(
            JSON.stringify({
              ok: true,
              hash: 'abc',
              fileName: 'abc.png',
              urlPath: '/api/card-studio/assets/abc.png',
            }),
            { status: 200 },
          )
        }
        if (url === `${API_ROUTES.cards}/duplicate`) {
          return new Response(
            JSON.stringify({
              ok: true,
              card: createDefaultCard({ id: 'c_dup_en', title: 'Source (Copy)' }),
            }),
            { status: 200 },
          )
        }
        return new Response(
          JSON.stringify({
            ok: true,
            path: '/tmp/ws/cards/exports/card-studio-2026-01-01-01.png',
            relativePath: 'cards/exports/card-studio-2026-01-01-01.png',
            bytes: 8,
          }),
          { status: 200 },
        )
      }) as typeof fetch

      const file = new File(['png'], 'img.png', { type: 'image/png' })
      const uploadedUrl = await processAndUploadImage(file, {
        maxEdge: 256,
        readOnly: false,
        workspaceDir: '/tmp/explicit-direct-ws',
      })
      expect(uploadedUrl).toBe('/api/card-studio/assets/abc.png')
      expect(requests.at(-1)).toMatchObject({
        url: API_ROUTES.assets,
        body: { workspaceDir: '/tmp/explicit-direct-ws' },
      })

      setLocalePreference('en')
      await cardApi.duplicateCard('c_src', '/tmp/explicit-dup-ws')
      expect(requests.at(-1)).toEqual({
        url: `${API_ROUTES.cards}/duplicate`,
        body: { id: 'c_src', workspaceDir: '/tmp/explicit-dup-ws', locale: 'en' },
      })

      await cardApi.saveExport({
        title: '',
        pageIndex: 1,
        ext: 'png',
        base64Data: 'iVBORw0KGgo=',
        workspaceDir: '/tmp/explicit-exp-ws',
      })
      expect(requests.at(-1)).toEqual({
        url: API_ROUTES.exportSave,
        body: {
          title: '',
          pageIndex: 1,
          ext: 'png',
          base64Data: 'iVBORw0KGgo=',
          workspaceDir: '/tmp/explicit-exp-ws',
          locale: 'en',
        },
      })

      setLocalePreference('zh-CN')
      act(() => {
        root.render(
          <SettingsView
            settings={{
              ...DEFAULT_SETTINGS,
              brands: [{ ...DEFAULT_BRAND, avatarMode: 'image' }],
            }}
            customThemes={[]}
            customFonts={[]}
            fontTotalBytes={0}
            workspaceDir="/tmp/settings-explicit-ws"
            onUpdateSettings={async () => {}}
            onDeleteTheme={async () => {}}
            onRefreshFonts={async () => {}}
          />,
        )
      })
      const settingsFileInput =
        container.querySelector<HTMLInputElement>('input[accept="image/*"]')!
      Object.defineProperty(settingsFileInput, 'files', { configurable: true, value: [file] })
      await act(async () => {
        settingsFileInput.dispatchEvent(new Event('change', { bubbles: true }))
        await new Promise((r) => setTimeout(r, 20))
      })
      expect(requests.at(-1)).toMatchObject({
        url: API_ROUTES.assets,
        body: { workspaceDir: '/tmp/settings-explicit-ws' },
      })

      const inspCard = createDefaultCard({
        id: 'c_r2_insp_ws',
        elements: { signature: true, footnote: { avatarMode: 'image' } },
        overrides: {
          background: { type: 'image', dataUrl: 'data:image/png;base64,AAA', blur: 6, dim: 0.4 },
        },
      })
      const renderInsp = (tab: 'el' | 'bg') => {
        act(() => {
          root.render(
            <EditorInspector
              tab={tab}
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
              workspaceDir={`/tmp/inspector-${tab}-ws`}
              commit={() => {}}
              onAddImages={() => {}}
              onSplitOverflowPage={() => {}}
              onUpdateSettings={async () => {}}
            />,
          )
        })
      }

      renderInsp('el')
      const elFileInput = container.querySelector<HTMLInputElement>('input[accept="image/*"]')!
      Object.defineProperty(elFileInput, 'files', { configurable: true, value: [file] })
      await act(async () => {
        elFileInput.dispatchEvent(new Event('change', { bubbles: true }))
        await new Promise((r) => setTimeout(r, 20))
      })
      expect(requests.at(-1)).toMatchObject({
        url: API_ROUTES.assets,
        body: { workspaceDir: '/tmp/inspector-el-ws' },
      })

      renderInsp('bg')
      const bgFileInput = container.querySelector<HTMLInputElement>('input[accept="image/*"]')!
      Object.defineProperty(bgFileInput, 'files', { configurable: true, value: [file] })
      await act(async () => {
        bgFileInput.dispatchEvent(new Event('change', { bubbles: true }))
        await new Promise((r) => setTimeout(r, 20))
      })
      expect(requests.at(-1)).toMatchObject({
        url: API_ROUTES.assets,
        body: { workspaceDir: '/tmp/inspector-bg-ws' },
      })

      act(() => {
        root.render(
          <EditorView
            initialCard={createDefaultCard({ id: 'c_r2_editor_ws', markdown: '正文' })}
            settings={DEFAULT_SETTINGS}
            customThemes={[]}
            customFonts={[]}
            readOnly={false}
            dark={false}
            workspaceDir="/tmp/editor-explicit-ws"
            onBackHome={() => {}}
            onPersistCard={async () => ({ ok: true, readOnly: false })}
            onUpdateSettings={async () => {}}
          />,
        )
      })
      const dropHost =
        container.querySelector<HTMLElement>('[data-fc-stage-canvas]')!.parentElement!
      const dropEv = new Event('drop', { bubbles: true, cancelable: true })
      Object.defineProperty(dropEv, 'dataTransfer', {
        value: { types: ['Files'], files: [file] },
      })
      await act(async () => {
        dropHost.dispatchEvent(dropEv)
        await new Promise((r) => setTimeout(r, 30))
      })
      await act(async () => {
        await Promise.resolve()
      })
      expect(requests.at(-1)).toMatchObject({
        url: API_ROUTES.assets,
        body: { workspaceDir: '/tmp/editor-explicit-ws' },
      })
      unmount()
      await act(async () => {
        await new Promise((r) => setTimeout(r, 10))
      })
    } finally {
      unmount()
      globalThis.fetch = origFetch
      globalThis.FileReader = origReader
      globalThis.Image = origImage
    }
  })

  it('R4-P1-03: localizes DEFAULT_BRAND in SettingsView and InspectorElementsTab while patching only edited fields', async () => {
    vi.useFakeTimers()
    const { container, root, unmount } = mount()
    let disposed = false
    try {
      setLocalePreference('en')
      const updates: Array<Partial<UserSettings>> = []
      let curSettings: UserSettings = {
        ...DEFAULT_SETTINGS,
        language: 'en',
        brands: [DEFAULT_BRAND],
        activeBrandId: DEFAULT_BRAND.id,
      }
      const renderView = () => {
        if (disposed) return
        act(() => {
          root.render(
            <SettingsView
              settings={curSettings}
              customThemes={[]}
              customFonts={[]}
              fontTotalBytes={0}
              onUpdateSettings={async (patch) => {
                updates.push(patch)
                curSettings = { ...curSettings, ...patch }
                renderView()
              }}
              onDeleteTheme={async () => {}}
              onRefreshFonts={async () => {}}
            />,
          )
        })
      }

      renderView()
      const nameInput = container.querySelector<HTMLInputElement>(
        '[data-fc-brand-name] input, input[data-fc-brand-name]',
      )!
      const authorInput = container.querySelector<HTMLInputElement>(
        '[data-fc-brand-author] input, input[data-fc-brand-author]',
      )!
      const handleInput = container.querySelector<HTMLInputElement>(
        '[data-fc-brand-handle] input, input[data-fc-brand-handle]',
      )!
      const sealInput = container.querySelector<HTMLInputElement>('input[maxlength="2"]')!
      expect(nameInput.value).toBe('Default Profile')
      expect(authorInput.value).toBe('Your Name')
      expect(handleInput.value).toBe('@yourhandle')
      expect(sealInput.value).toBe('C')
      const activePill = container.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')!
      expect(activePill.textContent?.trim()).toBe('Default Profile (Your Name)')

      const valSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
      act(() => {
        valSetter.call(authorInput, 'Alice')
        authorInput.dispatchEvent(new Event('input', { bubbles: true }))
      })
      await act(async () => {
        await vi.advanceTimersByTimeAsync(190)
      })
      const editedBrands = updates.at(-1)?.brands
      expect(editedBrands).toHaveLength(1)
      expect(editedBrands![0]).toMatchObject({
        id: 'default',
        name: DEFAULT_BRAND.name,
        author: 'Alice',
        handle: DEFAULT_BRAND.handle,
        avatarText: DEFAULT_BRAND.avatarText,
      })
      expect(
        container
          .querySelector<HTMLButtonElement>('button[aria-pressed="true"]')!
          .textContent?.trim(),
      ).toBe('Default Profile (Alice)')
      expect(
        container.querySelector<HTMLInputElement>(
          '[data-fc-brand-handle] input, input[data-fc-brand-handle]',
        )!.value,
      ).toBe('@yourhandle')

      act(() => {
        const currentAuthor = container.querySelector<HTMLInputElement>(
          '[data-fc-brand-author] input, input[data-fc-brand-author]',
        )!
        valSetter.call(currentAuthor, '')
        currentAuthor.dispatchEvent(new Event('input', { bubbles: true }))
      })
      await act(async () => {
        await vi.advanceTimersByTimeAsync(190)
      })
      expect(
        container
          .querySelector<HTMLButtonElement>('button[aria-pressed="true"]')!
          .textContent?.trim(),
      ).toBe('Default Profile')
      expect(updates.at(-1)?.brands?.[0]?.author).toBe('')

      curSettings = {
        ...DEFAULT_SETTINGS,
        language: 'en',
        brands: [DEFAULT_BRAND],
        activeBrandId: DEFAULT_BRAND.id,
      }
      renderView()
      const addBrandBtn = [...container.querySelectorAll<HTMLButtonElement>('button')].find(
        (b) => b.textContent?.trim() === MESSAGES.en.settingsBrandAdd,
      )!
      act(() => {
        addBrandBtn.click()
      })
      const addedBrands = updates.at(-1)?.brands
      expect(addedBrands).toHaveLength(2)
      expect(addedBrands![1]).toMatchObject({
        name: 'Profile 2',
        author: 'Your Name',
        handle: '@yourhandle',
        avatarText: 'C',
      })

      const multiSettings: UserSettings = {
        ...DEFAULT_SETTINGS,
        language: 'en',
        brands: [DEFAULT_BRAND, { ...DEFAULT_BRAND, id: 'b2', name: 'Work', author: '' }],
        activeBrandId: DEFAULT_BRAND.id,
      }
      const inspCard = createDefaultCard({
        id: 'c_r4_insp_brand',
        elements: { signature: true },
      })
      const localizedFirst = {
        ...DEFAULT_BRAND,
        name: 'Default Profile',
        author: 'Your Name',
        handle: '@yourhandle',
        avatarText: 'C',
      }
      act(() => {
        root.render(
          <EditorInspector
            tab="el"
            card={inspCard}
            settings={multiSettings}
            activeBrand={localizedFirst}
            resolvedFootnote={resolveCardFootnote(
              inspCard,
              localizedFirst,
              MESSAGES.en.qrScanDefault,
              MESSAGES.en.defaultBrandAvatarText,
            )}
            customThemes={[]}
            customFonts={[]}
            canvas={resolveCardCanvas(inspCard.size)}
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
      const defaultPill = container.querySelector<HTMLButtonElement>(
        '[data-fc-editor-brand="default"]',
      )!
      const workPill = container.querySelector<HTMLButtonElement>('[data-fc-editor-brand="b2"]')!
      expect(defaultPill.textContent?.trim()).toBe('Default Profile')
      expect(defaultPill.title).toBe('Default Profile (Your Name)')
      expect(workPill.textContent?.trim()).toBe('Work')
      expect(workPill.title).toBe('Work')
    } finally {
      disposed = true
      vi.useRealTimers()
      unmount()
      setLocalePreference('zh-CN')
    }
  })
})
