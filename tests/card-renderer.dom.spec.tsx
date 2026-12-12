import { act, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'
import { useElementLayoutHeight } from '../src/client/dom-hooks.ts'
import { setLocalePreference } from '../src/client/i18n.ts'
import { CardRenderer } from '../src/client/studio/CardRenderer.tsx'
import { EditorInspector } from '../src/client/studio/EditorInspector.tsx'
import { EditorView } from '../src/client/studio/EditorView.tsx'
import { HomeView } from '../src/client/studio/HomeView.tsx'
import studioCss from '../src/client/studio/Studio.module.css'
import { resolveCardCanvas } from '../src/shared/constants.ts'
import { FONT_PAIRINGS, ROLE_FONT_CHOICES, resolveFontStacks } from '../src/shared/fonts.ts'
import { MESSAGES } from '../src/shared/i18n.ts'
import { parseMarkdownBlocks } from '../src/shared/markdown.ts'
import {
  type CardDocument,
  type CardElements,
  type CustomFontEntry,
  createDefaultCard,
  DEFAULT_BRAND,
  DEFAULT_SETTINGS,
  DEFAULT_TYPOGRAPHY,
  resolveCardFootnote,
  splitCardPageOnOverflow,
  type UserSettings,
} from '../src/shared/schema.ts'
import { TEMPLATES } from '../src/shared/templates.ts'
import { resolveCardPalette, resolveThemeById } from '../src/shared/themes.ts'
import { setupDomHarness } from './helpers/dom-harness.ts'

describe('CardRenderer DOM rendering, templates, typography, vertical layout, and footnotes', () => {
  setupDomHarness()

  it('renders all 7 templates cleanly in Light DOM with QR SVG and vertical mode', () => {
    setLocalePreference('zh-CN')
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    expect(TEMPLATES).toHaveLength(7)

    for (const tpl of TEMPLATES) {
      const card = createDefaultCard({
        title: `模板 ${tpl.labelZh}`,
        template: tpl.id,
        markdown:
          tpl.id === 'article'
            ? '第一段测试正文。\n\n> 引用一段话\n\n==重点高亮=='
            : tpl.id === 'qa'
              ? 'Q: 问题？\nA: 回答。'
              : '第一段测试正文。\n\n- 要点一\n- 要点二',
        elements: {
          signature: true,
          timestamp: 'lunar',
          pageNumber: 'fraction',
          qrcode: tpl.id === 'article' ? 'https://example.com' : null,
          cornerMark: { text: '测试角标', position: 'top-right' },
          showTitle: true,
          showFooter: true,
          imagePosition: 'bottom',
          imageGap: 'medium',
          imageRadius: 'medium',
        },
        source: { type: 'manual' },
      })

      act(() => {
        root.render(<CardRenderer card={card} />)
      })

      expect(container.querySelector('[data-fc-card]')).not.toBeNull()
      expect(container.textContent).toContain(`模板 ${tpl.labelZh}`)
      if (tpl.id === 'article') {
        expect(container.querySelector('svg[data-fc-qr]')?.getAttribute('aria-label')).toBe(
          '二维码',
        )
        expect(container.querySelector('mark')?.textContent).toBe('重点高亮')
        expect(container.textContent).toContain('引用一段话')
      }
    }

    act(() => {
      root.unmount()
    })
    container.remove()
  })

  it('renders custom footnote author, subtitle, emoji avatar, footnote line, and custom QR caption', () => {
    setLocalePreference('zh-CN')
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    const card = createDefaultCard({
      title: '自定义脚注测试',
      markdown: '正文段落',
      elements: {
        signature: true,
        timestamp: 'date',
        pageNumber: 'off',
        qrcode: 'https://example.com/custom',
        cornerMark: null,
        showTitle: true,
        showFooter: true,
        imagePosition: 'bottom',
        imageGap: 'medium',
        imageRadius: 'medium',
        footnote: {
          author: '方寸作者',
          handle: '@fangcun',
          footnoteText: '方寸之间 · 自主署名',
          qrLabel: '扫码看全文',
          avatarMode: 'emoji',
          avatarEmoji: '🧭',
          avatarShape: 'rounded',
        },
      },
    })

    act(() => {
      root.render(<CardRenderer card={card} />)
    })

    expect(container.textContent).toContain('方寸作者')
    expect(container.textContent).toContain('@fangcun')
    expect(container.textContent).toContain('方寸之间 · 自主署名')
    expect(container.textContent).toContain('扫码看全文')
    expect(container.textContent).toContain('🧭')
    expect(container.querySelector('svg[data-fc-qr]')?.getAttribute('aria-label')).toBe('二维码')

    act(() => {
      root.unmount()
    })
    container.remove()
  })

  it('renders 5:4, wide 16:9 (600px), and custom 1240x1754 canvases with exact logical dimensions in Light DOM', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)

    const cases = [
      {
        size: { preset: '5:4' as const },
        expectedW: '360px',
        expectedH: '288px',
      },
      {
        size: { preset: '16:9' as const },
        expectedW: '600px',
        expectedH: '338px',
      },
      {
        size: { preset: '2.35:1' as const },
        expectedW: '600px',
        expectedH: '255px',
      },
      {
        size: { preset: 'custom' as const, customWidth: 1240, customHeight: 1754 },
        expectedW: '360px',
        expectedH: '509px',
      },
      {
        size: { preset: 'custom' as const, customWidth: 1800, customHeight: 1000 },
        expectedW: '600px',
        expectedH: '333px',
      },
    ]

    for (const item of cases) {
      const card = createDefaultCard({
        title: `尺寸 ${item.size.preset}`,
        size: item.size,
        markdown: '画布逻辑尺寸渲染校验正文。',
      })
      act(() => {
        root.render(<CardRenderer card={card} />)
      })
      const el = container.querySelector('[data-fc-card]') as HTMLElement | null
      expect(el).not.toBeNull()
      expect(el!.style.width).toBe(item.expectedW)
      expect(el!.style.height).toBe(item.expectedH)
    }

    act(() => {
      root.unmount()
    })
    container.remove()
  })

  it('applies flex-column outer framing and flex: 1 paper layout for fixed and auto cards, and tracks untransformed layout height', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)

    for (const preset of ['3:4', 'auto'] as const) {
      const card = createDefaultCard({
        title: `边距校验 ${preset}`,
        size: { preset },
        markdown: '验证卡片外框底部边距对称且不被裁剪。',
      })
      act(() => {
        root.render(<CardRenderer card={card} />)
      })
      const outer = container.querySelector('[data-fc-card]') as HTMLElement | null
      expect(outer).not.toBeNull()
      expect(outer!.style.display).toBe('flex')
      expect(outer!.style.flexDirection).toBe('column')
      expect(outer!.style.padding).toBe('20px')
      const paper = outer!.lastElementChild as HTMLElement | null
      expect(paper).not.toBeNull()
      expect(paper!.style.flexGrow).toBe('1')
      expect(['0', '0px']).toContain(paper!.style.minHeight)
    }

    let resizeCb: ResizeObserverCallback | null = null
    const OrigRO = globalThis.ResizeObserver
    class MockRO {
      constructor(cb: ResizeObserverCallback) {
        resizeCb = cb
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    globalThis.ResizeObserver = MockRO as unknown as typeof ResizeObserver

    let measured = -1
    let currentOffsetHeight = 512.4
    function Probe({ activeKey }: { readonly activeKey: string }) {
      const ref = useRef<HTMLDivElement | null>(null)
      measured = useElementLayoutHeight(ref, activeKey)
      return (
        <div
          ref={(el) => {
            if (el) {
              Object.defineProperty(el, 'offsetHeight', {
                configurable: true,
                get: () => currentOffsetHeight,
              })
            }
            ref.current = el
          }}
        />
      )
    }

    try {
      act(() => {
        root.render(<Probe activeKey="" />)
      })
      expect(measured).toBe(0)

      act(() => {
        root.render(<Probe activeKey="auto:s:0:card_1" />)
      })
      expect(measured).toBe(513)

      currentOffsetHeight = 740.2
      act(() => {
        resizeCb?.([], {} as ResizeObserver)
      })
      expect(measured).toBe(741)

      act(() => {
        root.render(<Probe activeKey="" />)
      })
      expect(measured).toBe(0)
    } finally {
      globalThis.ResizeObserver = OrigRO
      act(() => {
        root.unmount()
      })
      container.remove()
    }
  })

  it('produces visibly distinct DOM structures for all 7 templates on identical plain text', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    const signatures = new Map<string, string>()

    try {
      for (const tpl of TEMPLATES) {
        const card = createDefaultCard({
          id: 'tpl_cmp',
          title: '统一测试标题',
          template: tpl.id,
          markdown: '第一段普通文本内容。\n\n第二段普通文本内容。',
          source: { type: 'manual' },
          elements: {
            signature: false,
            timestamp: 'off',
            pageNumber: 'off',
            qrcode: null,
            cornerMark: null,
            showTitle: true,
            showFooter: false,
            imagePosition: 'bottom',
            imageGap: 'medium',
            imageRadius: 'medium',
          },
        })
        act(() => {
          root.render(<CardRenderer card={card} />)
        })
        const cardEl = container.querySelector('[data-fc-card]') as HTMLElement | null
        expect(cardEl).not.toBeNull()
        expect(cardEl!.getAttribute('data-template')).toBe(tpl.id)

        const normalizedHtml = cardEl!.innerHTML
        signatures.set(tpl.id, normalizedHtml)

        if (tpl.id === 'note') {
          expect(cardEl!.querySelector('[data-fc-article-rule]')).toBeNull()
          expect(cardEl!.querySelector('[data-fc-note-header]')?.textContent).toBe('')
        } else if (tpl.id === 'article') {
          expect(cardEl!.querySelector('[data-fc-article-rule]')).toBeNull()
          expect(cardEl!.querySelector<HTMLElement>('[data-fc-card-title]')!.style.fontSize).toBe(
            '24px',
          )
        } else if (tpl.id === 'qa') {
          expect(cardEl!.querySelector('[data-fc-qa-q]')).not.toBeNull()
          expect(cardEl!.querySelector('[data-fc-qa-a]')).not.toBeNull()
        } else if (tpl.id === 'cover') {
          expect(cardEl!.querySelector('[data-fc-cover-rule]')).not.toBeNull()
        }
      }

      expect(new Set(signatures.values()).size).toBe(TEMPLATES.length)
      expect(signatures.get('note')).not.toBe(signatures.get('article'))
      expect(signatures.get('note')).not.toBe(signatures.get('qa'))
      expect(signatures.get('note')).not.toBe(signatures.get('list'))
      expect(signatures.get('note')).not.toBe(signatures.get('cover'))
    } finally {
      act(() => {
        root.unmount()
      })
      container.remove()
    }
  })

  it('resolves ROLE_FONT_CHOICES IDs, custom font IDs, and legacy font stacks in resolveFontStacks', () => {
    const customFonts: readonly CustomFontEntry[] = [
      {
        id: 'font_abc',
        family: 'MyEditorialSerif',
        fileName: 'MyEditorialSerif.woff2',
        format: 'woff2',
        sizeBytes: 20480,
        addedAt: '2026-01-01T00:00:00.000Z',
      },
    ]

    const notoChoice = ROLE_FONT_CHOICES.find((c) => c.id === 'noto-serif')!
    const interChoice = ROLE_FONT_CHOICES.find((c) => c.id === 'inter')!

    const resolvedRoles = resolveFontStacks(
      'wenkai',
      {
        title: 'noto-serif',
        body: 'inter',
      },
      customFonts,
    )
    expect(resolvedRoles.title).toBe(notoChoice.css)
    expect(resolvedRoles.body).toBe(interChoice.css)

    const resolvedCustomById = resolveFontStacks(
      'wenkai',
      {
        title: 'font_abc',
        body: 'MyEditorialSerif',
      },
      customFonts,
    )
    expect(resolvedCustomById.title).toContain("'MyEditorialSerif'")
    expect(resolvedCustomById.body).toContain("'MyEditorialSerif'")

    const songPair = FONT_PAIRINGS.find((p) => p.id === 'songya')!
    const resolvedLegacy = resolveFontStacks('wenkai', {
      title: songPair.id,
      body: songPair.bodyFamily,
    })
    expect(resolvedLegacy.title).toBe(songPair.bodyFamily)
    expect(resolvedLegacy.body).toBe(songPair.bodyFamily)
  })

  it('re-syncs rich body DOM immediately when splitting an overflowing page and switching active pages', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    const longMd = Array.from(
      { length: 12 },
      (_, i) => `第${i + 1}段正文内容，用于验证拆分多页与切换页面后正文内容立即同步渲染。`,
    ).join('\n\n')

    const base = createDefaultCard({
      id: 'c_sync_cfg',
      title: '多页同步验证',
      markdown: longMd,
      size: { preset: '3:4' },
    })

    try {
      act(() => {
        root.render(
          <CardRenderer
            card={base}
            editable={true}
            onBodyEdit={() => {}}
            onEnablePaginate={() => {}}
          />,
        )
      })
      const richBody = container.querySelector('[data-fc-rich-body]') as HTMLElement | null
      expect(richBody).not.toBeNull()
      expect(richBody!.textContent).toContain('第1段正文内容')
      expect(container.querySelector('[data-fc-overflow-mask]')).not.toBeNull()

      const { card: splitCard } = splitCardPageOnOverflow(base, 0)
      expect(splitCard.content.pages.length).toBeGreaterThanOrEqual(2)

      act(() => {
        root.render(
          <CardRenderer card={splitCard} pageIndex={0} editable={true} onBodyEdit={() => {}} />,
        )
      })
      expect(richBody!.textContent).toContain('第1段正文内容')
      expect(richBody!.textContent).not.toContain('第12段正文内容')

      act(() => {
        root.render(
          <CardRenderer
            card={splitCard}
            pageIndex={splitCard.content.pages.length - 1}
            editable={true}
            onBodyEdit={() => {}}
          />,
        )
      })
      expect(richBody!.textContent).toContain('第12段正文内容')
    } finally {
      act(() => {
        root.unmount()
      })
      container.remove()
    }
  })

  it('renders interactive inline image controls only in editable mode and keeps non-editable exports clean', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    const patches: Partial<CardElements>[] = []
    const imgSrc =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
    const card = createDefaultCard({
      id: 'c_img_chrome',
      title: '插图交互验证',
      markdown: '正文内容',
      content: {
        markdown: '正文内容',
        images: [
          { id: 'img_1', src: imgSrc, alt: 'first' },
          { id: 'img_2', src: imgSrc, alt: 'second' },
        ],
      },
    })

    try {
      act(() => {
        root.render(
          <CardRenderer
            card={card}
            editable={true}
            onUpdateImageElements={(patch) => patches.push(patch)}
            onReorderImages={() => {}}
            onRemoveImage={() => {}}
          />,
        )
      })
      expect(container.querySelector('[data-fc-image-grid]')).not.toBeNull()
      expect(container.querySelector('[data-fc-image-toolbar]')).not.toBeNull()
      expect(container.querySelector('[data-fc-img-resize]')).not.toBeNull()
      expect(container.querySelectorAll('[data-fc-img-grip]').length).toBe(2)

      const posToggle = container.querySelector<HTMLButtonElement>('[data-fc-img-pos-toggle]')
      expect(posToggle).not.toBeNull()
      expect(posToggle?.querySelector('svg')).not.toBeNull()
      expect(posToggle?.textContent).not.toMatch(/[↑↓]/)

      act(() => {
        posToggle?.click()
        container.querySelector<HTMLButtonElement>('[data-fc-img-fit-toggle]')?.click()
      })
      expect(patches).toEqual([{ imagePosition: 'top' }, { imageFit: 'contain' }])

      act(() => {
        root.render(<CardRenderer card={card} editable={false} />)
      })
      expect(container.querySelector('[data-fc-image-grid]')).not.toBeNull()
      expect(container.querySelector('[data-fc-image-toolbar]')).toBeNull()
      expect(container.querySelector('[data-fc-img-resize]')).toBeNull()
      expect(container.querySelector('[data-fc-img-grip]')).toBeNull()
      expect(container.querySelector('[data-fc-img-del]')).toBeNull()
    } finally {
      act(() => {
        root.unmount()
      })
      container.remove()
    }
  })

  it('locks formatted timestamps with default persistence, renders square avatar radius, differentiates untitled Page 2 note vs article, and renders post top author header', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    const settingsPatches: Partial<UserSettings>[] = []
    const setInputValue = (el: HTMLInputElement, value: string) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
      setter.call(el, value)
      el.dispatchEvent(new Event('input', { bubbles: true }))
    }

    try {
      setLocalePreference('zh-CN')
      const baseCard = createDefaultCard({
        id: 'c_v2_dom',
        template: 'article',
        updatedAt: '2026-12-02T12:00:00Z',
        elements: { timestamp: 'date', signature: true, showFooter: true },
        content: {
          pages: [
            { id: 'p_1', title: '首页标题', markdown: '第一页正文', images: [] },
            { id: 'p_2', title: '', markdown: '第二页无标题正文', images: [] },
          ],
        },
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
            onUpdateSettings={async (patch) => {
              settingsPatches.push(patch)
            }}
          />,
        )
      })

      act(() => {
        container.querySelector<HTMLButtonElement>('[data-fc-tab="el"]')?.click()
      })
      expect(container.querySelector('[data-fc-ts-custom]')).toBeNull()

      act(() => {
        container.querySelector<HTMLElement>('[data-fc-ts-lock]')?.click()
      })
      const customInput = container.querySelector<HTMLInputElement>('[data-fc-ts-custom]')
      expect(customInput).not.toBeNull()
      expect(customInput!.value).toBe('2026.12.02')

      act(() => {
        setInputValue(customInput!, '2025.03.12 · 写于上海')
      })
      expect(container.querySelector('[data-fc-footnote]')?.textContent).toContain(
        '2025.03.12 · 写于上海',
      )

      act(() => {
        container.querySelector<HTMLElement>('[data-fc-ts="locale-date"]')?.click()
      })
      expect(container.querySelector('[data-fc-ts-custom]')).toBeNull()
      expect(container.querySelector('[data-fc-footnote]')?.textContent).toMatch(
        /\d{4}年\d{1,2}月\d{1,2}日/,
      )

      act(() => {
        container.querySelector<HTMLButtonElement>('[data-fc-footnote-save-default]')?.click()
      })
      expect(settingsPatches[settingsPatches.length - 1]?.defaultTimestamp).toBe('locale-date')

      act(() => {
        container.querySelector<HTMLElement>('[data-fc-avatar-shape="square"]')?.click()
      })
      const footerAvatar = container.querySelector<HTMLElement>(
        '[data-fc-footnote] [aria-hidden="true"]',
      )
      expect(footerAvatar?.style.borderRadius).toBe('2px')

      act(() => {
        container.querySelector<HTMLButtonElement>('[data-fc-tab="layout"]')?.click()
      })
      act(() => {
        container.querySelector<HTMLButtonElement>('[data-fc-template="post"]')?.click()
      })
      const postHeader = container.querySelector('[data-fc-post-header]')
      expect(postHeader).not.toBeNull()
      expect(postHeader!.textContent).toContain(DEFAULT_BRAND.author)
      expect(
        postHeader!.querySelector<HTMLElement>('[aria-hidden="true"]')?.style.borderRadius,
      ).toBe('2px')
      expect(container.querySelector('[data-fc-footnote]')?.textContent).not.toContain(
        DEFAULT_BRAND.author,
      )

      const notePage2Card = createDefaultCard({
        id: 'c_p2_cmp',
        template: 'note',
        elements: { timestamp: 'off', signature: false, showFooter: false },
        content: {
          pages: [
            { id: 'p_1', title: '一', markdown: '第一页', images: [] },
            { id: 'p_2', title: '', markdown: '第二页纯文本', images: [] },
          ],
        },
      })
      act(() => {
        root.render(<CardRenderer card={notePage2Card} pageIndex={1} />)
      })
      const noteHtml = container.querySelector('[data-fc-card]')!.innerHTML
      expect(container.querySelector('[data-fc-note-header]')).not.toBeNull()

      const articlePage2Card = { ...notePage2Card, template: 'article' as const }
      act(() => {
        root.render(<CardRenderer card={articlePage2Card} pageIndex={1} />)
      })
      const articleHtml = container.querySelector('[data-fc-card]')!.innerHTML
      expect(container.querySelector('[data-fc-note-header]')).toBeNull()
      expect(noteHtml).not.toBe(articleHtml)

      const minimalPostCard = createDefaultCard({
        id: 'c_post_min',
        template: 'post',
        elements: { timestamp: 'off', signature: true, showFooter: true, qrcode: null },
        markdown: '只有作者头部，无底部内容',
      })
      act(() => {
        root.render(<CardRenderer card={minimalPostCard} />)
      })
      expect(container.querySelector('[data-fc-post-header]')).not.toBeNull()
      expect(container.querySelector('[data-fc-footnote]')).toBeNull()
    } finally {
      act(() => {
        root.unmount()
      })
      container.remove()
    }
  })

  it('numbers mixed list template items cleanly without skipping task boxes and marks blank editable list empty', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    try {
      const mixedListCard = createDefaultCard({
        id: 'c_list_mixed',
        template: 'list',
        markdown: [
          '## 今日清单',
          '',
          '第一段待办说明',
          '',
          '- 无序项目',
          '- [ ] 未完成任务',
          '- [x] 已完成任务',
          '',
          '1. 有序项目一',
          '2. 有序项目二',
        ].join('\n'),
      })
      act(() => {
        root.render(<CardRenderer card={mixedListCard} editable={false} />)
      })
      const staticListRich = container.querySelector<HTMLElement>('[data-fc-rich-body]')!
      expect(staticListRich.dataset.fcRichTemplate).toBe('list')
      expect(staticListRich.getAttribute('contenteditable')).toBeNull()
      const blocks = [...staticListRich.children] as HTMLElement[]
      expect(blocks.map((b) => b.tagName)).toEqual(['H2', 'P', 'UL', 'OL'])
      expect(blocks[0]!.textContent).toBe('今日清单')
      expect(blocks[1]!.textContent).toBe('第一段待办说明')
      const ulItems = [...blocks[2]!.querySelectorAll<HTMLElement>('li')]
      expect(ulItems).toHaveLength(3)
      expect(ulItems[0]!.dataset.checked).toBeUndefined()
      expect(ulItems[1]!.dataset.checked).toBe('false')
      expect(ulItems[2]!.dataset.checked).toBe('true')
      const olItems = [...blocks[3]!.querySelectorAll<HTMLElement>('li')]
      expect(olItems).toHaveLength(2)
      expect(olItems[0]!.dataset.fcOrderedItem).toBe('')
      expect(olItems[1]!.dataset.fcOrderedItem).toBe('')

      const articleOrderedCard = createDefaultCard({
        id: 'c_article_ordered',
        template: 'article',
        markdown: '3. 第三步\n4. 第四步',
      })
      act(() => {
        root.render(<CardRenderer card={articleOrderedCard} editable={false} />)
      })
      const artOl = container.querySelector<HTMLOListElement>('[data-fc-rich-body] ol')!
      expect(artOl.getAttribute('start')).toBe('3')
      expect(artOl.style.counterReset).toBe('fc-ol 2')
      expect([...artOl.querySelectorAll('li')].map((li) => li.textContent)).toEqual([
        '第三步',
        '第四步',
      ])

      const blankListCard = createDefaultCard({
        id: 'c_list_blank',
        template: 'list',
        markdown: '',
      })
      act(() => {
        root.render(<CardRenderer card={blankListCard} editable={true} onBodyEdit={() => {}} />)
      })
      const rich = container.querySelector<HTMLElement>('[data-fc-rich-body]')!
      expect(rich.dataset.fcRichTemplate).toBe('list')
      expect(rich.dataset.fcEmpty).toBe('true')
    } finally {
      act(() => {
        root.unmount()
      })
      container.remove()
    }
  })

  it('uses outline aria-pressed state for gallery and ratio lock toggles, logical vertical list badge sizing, and scaled task checkbox hits', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    try {
      const verticalListCard = createDefaultCard({
        id: 'c_vertical_list',
        template: 'list',
        typography: { ...DEFAULT_TYPOGRAPHY, direction: 'vertical' },
        markdown: '第一项\n\n- 第二项',
      })
      act(() => {
        root.render(<CardRenderer card={verticalListCard} editable={false} />)
      })
      const verticalRich = container.querySelector<HTMLElement>('[data-fc-rich-body]')!
      expect(verticalRich.dataset.fcRichTemplate).toBe('list')
      expect(verticalRich.dataset.fcDir).toBe('vertical')
      expect(verticalRich.className).toBe(studioCss.richBody)
      expect(verticalRich.querySelector('ul > li')?.textContent).toBe('第二项')

      let taskMd = '- [ ] 大字号待办'
      function LargeTaskHarness() {
        const [md, setMd] = useState(taskMd)
        const card = createDefaultCard({
          id: 'c_large_task',
          template: 'list',
          typography: { ...DEFAULT_TYPOGRAPHY, fontSize: 40 },
          markdown: md,
        })
        return (
          <CardRenderer
            card={card}
            editable={true}
            scale={1}
            onBodyEdit={(next) => {
              taskMd = next
              setMd(next)
            }}
          />
        )
      }
      act(() => {
        root.render(<LargeTaskHarness />)
      })
      const taskLi = container.querySelector<HTMLElement>('li[data-checked="false"]')!
      taskLi.getBoundingClientRect = () =>
        ({
          left: 100,
          top: 100,
          right: 300,
          bottom: 160,
          width: 200,
          height: 60,
          x: 100,
          y: 100,
          toJSON() {},
        }) as DOMRect
      act(() => {
        taskLi.dispatchEvent(
          new MouseEvent('click', { bubbles: true, cancelable: true, clientX: 136, clientY: 120 }),
        )
      })
      expect(taskLi.dataset.checked).toBe('true')
      expect(taskMd).toBe('- [x] 大字号待办')

      let customCard = createDefaultCard({
        id: 'c_lock_toggle',
        size: { preset: 'custom', customWidth: 1080, customHeight: 1440 },
      })
      const renderInspector = () => {
        act(() => {
          root.render(
            <EditorInspector
              tab="layout"
              card={customCard}
              settings={DEFAULT_SETTINGS}
              activeBrand={DEFAULT_BRAND}
              resolvedFootnote={resolveCardFootnote(customCard, DEFAULT_BRAND, '扫码')}
              customThemes={[]}
              customFonts={[]}
              canvas={resolveCardCanvas(customCard.size)}
              exportDims={{ width: 1080, height: 1440 }}
              pageCount={1}
              activePageIndex={0}
              activePageOverflow={false}
              commit={(updater) => {
                customCard = updater(customCard)
              }}
              onAddImages={() => {}}
              onSplitOverflowPage={() => {}}
              onUpdateSettings={async () => {}}
            />,
          )
        })
      }
      renderInspector()
      const lockBtnBefore = container.querySelector<HTMLButtonElement>('[data-fc-custom-lock]')!
      expect(lockBtnBefore.getAttribute('data-dsh-variant')).toBe('outline')
      expect(lockBtnBefore.getAttribute('aria-pressed')).toBe('false')
      const lockClassOff = lockBtnBefore.className
      act(() => {
        lockBtnBefore.click()
      })
      renderInspector()
      const lockBtnAfter = container.querySelector<HTMLButtonElement>('[data-fc-custom-lock]')!
      expect(lockBtnAfter.getAttribute('data-dsh-variant')).toBe('outline')
      expect(lockBtnAfter.getAttribute('aria-pressed')).toBe('true')
      expect(lockBtnAfter.className).not.toBe(lockClassOff)

      const multiCard = createDefaultCard({
        id: 'c_gallery_toggle_aria',
        content: {
          pages: [
            { id: 'p_1', title: '一', markdown: '第一页', images: [] },
            { id: 'p_2', title: '二', markdown: '第二页', images: [] },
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
      const galleryBtn = container.querySelector<HTMLButtonElement>('[data-fc-gallery-toggle]')!
      expect(galleryBtn.getAttribute('data-dsh-variant')).toBe('outline')
      expect(galleryBtn.getAttribute('aria-pressed')).toBe('false')
      const galleryClassOff = galleryBtn.className
      act(() => {
        galleryBtn.click()
      })
      const galleryBtnOn = container.querySelector<HTMLButtonElement>('[data-fc-gallery-toggle]')!
      expect(galleryBtnOn.getAttribute('data-dsh-variant')).toBe('outline')
      expect(galleryBtnOn.getAttribute('aria-pressed')).toBe('true')
      expect(galleryBtnOn.className).not.toBe(galleryClassOff)
    } finally {
      act(() => {
        root.unmount()
      })
      container.remove()
    }
  })

  it('centers list index badge and task checkbox vertically to lineHeight across edit and static views', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    try {
      const card = createDefaultCard({
        template: 'list',
        typography: {
          ...createDefaultCard().typography,
          fontSize: 16,
          lineHeight: 1.75,
        },
        content: {
          markdown: '- 第一条\n- [ ] 待办',
          images: [],
          pages: [{ id: 'p1', title: '清单', markdown: '- 第一条\n- [ ] 待办', images: [] }],
        },
      })
      const expectedTop = `${((16 * (1.75 - 0.78 * 1.55)) / 2).toFixed(2)}px`
      const expectedChkTop = `${((16 * (1.75 - 0.95)) / 2).toFixed(2)}px`
      act(() => {
        root.render(
          <CardRenderer
            card={card}
            brand={DEFAULT_SETTINGS.brands[0]!}
            editable={true}
            onBodyEdit={() => {}}
          />,
        )
      })
      const rich = container.querySelector<HTMLElement>('[data-fc-rich-body]')!
      expect(rich.style.getPropertyValue('--fc-rich-list-top')).toBe(expectedTop)
      expect(rich.style.getPropertyValue('--fc-rich-chk-top')).toBe(expectedChkTop)

      act(() => {
        root.render(
          <CardRenderer card={card} brand={DEFAULT_SETTINGS.brands[0]!} editable={false} />,
        )
      })
      const staticRich = container.querySelector<HTMLElement>('[data-fc-rich-body]')!
      expect(staticRich.getAttribute('contenteditable')).toBeNull()
      expect(staticRich.style.getPropertyValue('--fc-rich-list-top')).toBe(expectedTop)
      expect(staticRich.style.getPropertyValue('--fc-rich-chk-top')).toBe(expectedChkTop)
    } finally {
      act(() => {
        root.unmount()
      })
      container.remove()
    }
  })

  it('validates heading scale, qa fallback and contrast, quote/cover edit justify, vertical note/hr/maxHeight, and untitled article/avatar export guards', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    try {
      const headingCard = createDefaultCard({
        id: 'c_h13',
        title: '',
        typography: { ...DEFAULT_TYPOGRAPHY, fontSize: 32 },
        markdown: '# 一级标题\n\n## 二级标题\n\n### 三级标题\n\n#### 四级标题\n\n正文段落',
      })
      act(() => {
        root.render(<CardRenderer card={headingCard} editable={false} />)
      })
      const staticRichHeadings = container.querySelector<HTMLElement>('[data-fc-rich-body]')!
      expect(staticRichHeadings.style.getPropertyValue('--fc-rich-h1-size')).toBe('37px')
      expect(staticRichHeadings.style.getPropertyValue('--fc-rich-h2-size')).toBe('35px')
      expect(staticRichHeadings.style.getPropertyValue('--fc-rich-h3-size')).toBe('33px')
      expect(staticRichHeadings.querySelector('h1[data-level="1"]')?.textContent).toBe('一级标题')
      expect(staticRichHeadings.querySelector('h2[data-level="2"]')?.textContent).toBe('二级标题')
      expect(staticRichHeadings.querySelector('h3[data-level="3"]')?.textContent).toBe('三级标题')
      expect(staticRichHeadings.querySelector('h3[data-level="4"]')?.textContent).toBe('四级标题')

      act(() => {
        root.render(<CardRenderer card={headingCard} editable={true} onBodyEdit={() => {}} />)
      })
      const richHeadings = container.querySelector<HTMLElement>('[data-fc-rich-body]')!
      expect(richHeadings.style.getPropertyValue('--fc-rich-h1-size')).toBe('37px')
      expect(richHeadings.style.getPropertyValue('--fc-rich-h2-size')).toBe('35px')
      expect(richHeadings.style.getPropertyValue('--fc-rich-h3-size')).toBe('33px')
      expect(richHeadings.querySelector('h1')?.textContent).toBe('一级标题')

      const darkQaCard = createDefaultCard({
        id: 'c_h18_qa',
        theme: 'guose/shiqing',
        surface: 'none',
        template: 'qa',
        title: '',
        markdown: '第一问正文\n\n第一答正文',
      })
      act(() => {
        root.render(
          <CardRenderer
            card={darkQaCard}
            editable={true}
            onTitleEdit={() => {}}
            onBodyEdit={() => {}}
          />,
        )
      })
      expect(container.querySelector('[data-fc-card-title]')).toBeNull()
      const qaRich = container.querySelector<HTMLElement>('[data-fc-rich-body]')!
      expect(qaRich.dataset.fcQaFallbackQ).toBe('true')
      const qBadges = container.querySelectorAll<HTMLElement>('[data-fc-qa-q]')
      expect(qBadges).toHaveLength(1)
      expect(qBadges[0]!.style.color).toMatch(/#161513|rgb\(22,\s*21,\s*19\)/i)
      expect(qaRich.style.getPropertyValue('--fc-rich-qa-q-fg')).toBe('#161513')

      const quoteCard = createDefaultCard({
        id: 'c_h20_quote',
        template: 'quote',
        size: { preset: '1:1' },
        surface: 'none',
        typography: { ...DEFAULT_TYPOGRAPHY, align: 'right' },
        elements: { showTitle: false },
        markdown: '长引用内容',
      })
      act(() => {
        root.render(
          <CardRenderer
            card={quoteCard}
            editable={true}
            bodyEditing={true}
            onBodyEdit={() => {}}
          />,
        )
      })
      const quoteBodyShort = container.querySelector<HTMLElement>('[data-fc-card-body]')!
      const quotePaperShort = container.querySelector<HTMLElement>('[data-interactive]')!
      const quoteStackShort = quotePaperShort.querySelector<HTMLElement>(':scope > div')!
      expect(quoteBodyShort.style.justifyContent).toBe('safe center')
      expect(quotePaperShort.style.justifyContent).toBe('safe center')
      expect(quoteStackShort.style.justifyContent).toBe('safe center')
      expect(quoteBodyShort.style.flex).toBe('0 1 auto')
      expect(quoteBodyShort.style.overflowY).toBe('hidden')
      expect(quoteStackShort.style.overflow).toBe('hidden')

      act(() => {
        root.render(
          <CardRenderer
            card={quoteCard}
            editable={true}
            bodyEditing={true}
            overflowDetected={true}
            onBodyEdit={() => {}}
          />,
        )
      })
      const quoteBodyOverflow = container.querySelector<HTMLElement>('[data-fc-card-body]')!
      const quotePaperOverflow = container.querySelector<HTMLElement>('[data-interactive]')!
      const quoteStackOverflow = quotePaperOverflow.querySelector<HTMLElement>(':scope > div')!
      expect(quoteBodyOverflow.style.justifyContent).toBe('flex-start')
      expect(quotePaperOverflow.style.justifyContent).toBe('flex-start')
      expect(quoteBodyOverflow.style.flex).toBe('1 1 auto')
      expect(quoteBodyOverflow.style.overflowY).toBe('auto')
      expect(quoteStackOverflow.style.overflow).toBe('auto')

      const verticalNote = createDefaultCard({
        id: 'c_m12_vnote',
        template: 'note',
        size: { preset: 'auto' },
        typography: { ...DEFAULT_TYPOGRAPHY, direction: 'vertical' },
        markdown: '第一段\n\n---\n\n第二段',
      })
      act(() => {
        root.render(<CardRenderer card={verticalNote} editable={false} />)
      })
      const vBody = container.querySelector<HTMLElement>('[data-fc-card-body]')!
      expect(vBody.style.maxHeight).toBe('520px')
      expect(vBody.style.borderBlockStart).toContain('1px dashed')
      expect(vBody.style.borderInlineStart).toBe('')
      const vHr = vBody.querySelector<HTMLElement>('[data-fc-block="hr"]')
      expect(vHr?.tagName).toBe('HR')
      expect(vBody.querySelector<HTMLElement>('[data-fc-rich-body]')?.dataset.fcDir).toBe(
        'vertical',
      )

      const untitledArticle = createDefaultCard({
        id: 'c_m18_art',
        template: 'article',
        title: '',
        elements: { showTitle: false, footnote: { avatarMode: 'image', avatarImage: '' } },
        markdown: '无标题文章正文',
      })
      act(() => {
        root.render(<CardRenderer card={untitledArticle} editable={false} />)
      })
      expect(container.querySelector('[data-fc-article-rule]')).toBeNull()
      expect(container.querySelector('[data-fc-avatar-placeholder]')).toBeNull()
    } finally {
      act(() => {
        root.unmount()
      })
      container.remove()
    }
  })

  it('resets vertical-rl badge and inline padding and aligns grouped lists in CardRenderer', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    try {
      setLocalePreference('zh-CN')
      const vertCard = createDefaultCard({
        template: 'list',
        title: '竖排校验',
        typography: { ...DEFAULT_TYPOGRAPHY, direction: 'vertical', letterSpacing: 0.08 },
        markdown: '第一项\n\n==重点==与**加粗**',
      })
      act(() => {
        root.render(<CardRenderer card={vertCard} editable={false} />)
      })
      const vertStaticRich = container.querySelector<HTMLElement>('[data-fc-rich-body]')!
      expect(vertStaticRich.dataset.fcRichTemplate).toBe('list')
      expect(vertStaticRich.dataset.fcDir).toBe('vertical')
      expect(vertStaticRich.className).toBe(studioCss.richBody)
      const markEl = vertStaticRich.querySelector<HTMLElement>('mark')!
      expect(markEl.textContent).toBe('重点')
      expect(vertStaticRich.querySelector('strong')?.textContent).toBe('加粗')

      const nonListItemsCard = createDefaultCard({
        template: 'article',
        title: '列表间距一致性',
        markdown: '- 一\n- 二\n1. 三\n2. 四',
      })
      act(() => {
        root.render(<CardRenderer card={nonListItemsCard} editable={false} />)
      })
      const nonListRich = container.querySelector<HTMLElement>('[data-fc-rich-body]')!
      const nonListGroups = [...nonListRich.children] as HTMLElement[]
      expect(nonListGroups.map((g) => g.tagName)).toEqual(['UL', 'OL'])
      expect(nonListGroups[0]!.querySelectorAll('li')).toHaveLength(2)
      expect(nonListGroups[1]!.querySelectorAll('li')).toHaveLength(2)
    } finally {
      setLocalePreference('zh-CN')
      act(() => {
        root.unmount()
      })
      container.remove()
    }
  })

  it('hides cover rule when untitled, sets dark text-seal ink on bright accents, constrains long QR footer, keeps live title ink and clears IME placeholder, and styles solid overflow CTA', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    try {
      setLocalePreference('zh-CN')

      const untitledCover = createDefaultCard({
        template: 'cover',
        title: '',
        markdown: '无标题封面正文',
        elements: { showTitle: false },
      })
      act(() => {
        root.render(<CardRenderer card={untitledCover} editable={false} />)
      })
      expect(container.querySelector('[data-fc-cover-rule]')).toBeNull()
      act(() => {
        root.render(<CardRenderer card={untitledCover} editable={true} onTitleEdit={() => {}} />)
      })
      expect(container.querySelector('[data-fc-cover-rule]')).toBeNull()

      const brightSealCard = createDefaultCard({
        template: 'article',
        title: '印章对比度',
        markdown: '正文',
        elements: {
          signature: true,
          footnote: { avatarMode: 'text', avatarText: '印' },
        },
      })
      for (const accentColor of ['#FACC15', '#FFFFFF']) {
        act(() => {
          root.render(
            <CardRenderer
              card={brightSealCard}
              brand={{ ...DEFAULT_BRAND, avatarMode: 'text', avatarText: '印', accentColor }}
            />,
          )
        })
        const sealEl = [...container.querySelectorAll<HTMLElement>('[data-fc-footnote] div')].find(
          (d) => d.textContent === '印',
        )!
        expect(sealEl.style.color).toMatch(/#161513|rgb\(22,\s*21,\s*19\)/i)
      }

      const longQrCard = createDefaultCard({
        template: 'article',
        title: '长标签防裁切',
        markdown: '正文',
        elements: {
          signature: true,
          qrcode: 'https://example.com',
          timestamp: 'date',
          timestampText: 'T'.repeat(60),
          footnote: { qrLabel: 'Q'.repeat(60) },
        },
      })
      act(() => {
        root.render(<CardRenderer card={longQrCard} editable={false} />)
      })
      const qrSvg = container.querySelector<SVGElement>('svg[data-fc-qr]')!
      expect((qrSvg as unknown as HTMLElement).style.flexShrink).toBe('0')
      const rightMetaBox = qrSvg.parentElement!
      expect(rightMetaBox.style.minWidth).toMatch(/^0(px)?$/)
      expect(rightMetaBox.style.maxWidth).toBe('58%')
      const rightTextCol = qrSvg.previousElementSibling as HTMLElement
      expect(rightTextCol.style.minWidth).toMatch(/^0(px)?$/)
      expect(rightTextCol.style.overflow).toBe('hidden')
      expect(rightTextCol.style.textOverflow).toBe('ellipsis')

      const emptyEditCard = createDefaultCard({
        template: 'article',
        title: '',
        markdown: '',
      })
      const expectedInk = resolveCardPalette(
        resolveThemeById(emptyEditCard.theme),
        emptyEditCard.surface,
      ).ink
      act(() => {
        root.render(
          <CardRenderer
            card={emptyEditCard}
            editable={true}
            onTitleEdit={() => {}}
            onBodyEdit={() => {}}
          />,
        )
      })
      const titleEl = container.querySelector<HTMLElement>('[data-fc-card-title]')!
      expect(expectedInk).toBe('#26241F')
      expect(titleEl.style.color).toMatch(/#26241F|rgb\(38,\s*36,\s*31\)/i)

      const richBody = container.querySelector<HTMLElement>('[data-fc-rich-body]')!
      expect(richBody.getAttribute('data-fc-empty')).toBe('true')
      act(() => {
        richBody.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
      })
      expect(richBody.getAttribute('data-fc-empty')).not.toBe('true')
      act(() => {
        richBody.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))
      })
      expect(richBody.getAttribute('data-fc-empty')).toBe('true')

      const solidOverflowCard = createDefaultCard({
        template: 'article',
        theme: 'guose/zhusha',
        surface: 'solid',
        size: { preset: '3:4' },
        markdown: Array.from(
          { length: 12 },
          (_, i) => `第${i + 1}段内容用来触发底部溢出遮罩。`,
        ).join('\n\n'),
      })
      act(() => {
        root.render(
          <CardRenderer
            card={solidOverflowCard}
            editable={true}
            overflowDetected={true}
            onBodyEdit={() => {}}
            onEnablePaginate={() => {}}
          />,
        )
      })
      const maskEl = container.querySelector<HTMLElement>('[data-fc-overflow-mask]')!
      const splitBtn = container.querySelector<HTMLElement>('[data-fc-overflow-split]')!
      expect(maskEl.style.background).toContain('rgba(31,30,27')
      expect(splitBtn.style.background).toMatch(/#FFE2D8|rgb\(255,\s*226,\s*216\)/i)
      expect(splitBtn.style.color).toMatch(/#161513|rgb\(22,\s*21,\s*19\)/i)
    } finally {
      setLocalePreference('zh-CN')
      act(() => {
        root.unmount()
      })
      container.remove()
    }
  })

  it('uses flex-start when quote or cover overflows and safe center when short in both editable and static views', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    try {
      setLocalePreference('zh-CN')
      const shortQuote = createDefaultCard({
        id: 'c_w2_quote_short',
        template: 'quote',
        size: { preset: '3:4' },
        markdown: '短句引用内容。',
      })
      for (const editable of [true, false]) {
        act(() => {
          root.render(
            <CardRenderer
              card={shortQuote}
              editable={editable}
              bodyEditing={false}
              onBodyEdit={editable ? () => {} : undefined}
            />,
          )
        })
        const paperEl = container.querySelector<HTMLElement>('[data-fc-card] > div:last-child')!
        const stackEl = paperEl.querySelector<HTMLElement>(':scope > div')!
        const bodyEl = container.querySelector<HTMLElement>('[data-fc-card-body]')!
        expect(paperEl.style.justifyContent).toBe('safe center')
        expect(stackEl.style.justifyContent).toBe('safe center')
        expect(bodyEl.style.justifyContent).toBe('safe center')
      }

      const overflowQuote = createDefaultCard({
        id: 'c_w2_quote_overflow',
        template: 'quote',
        size: { preset: '3:4' },
        markdown: Array.from(
          { length: 14 },
          (_, i) => `第 ${i + 1} 段超长引用正文，用来确保超出 3:4 卡片垂直安全视口边界。`,
        ).join('\n\n'),
      })
      for (const editable of [true, false]) {
        act(() => {
          root.render(
            <CardRenderer
              card={overflowQuote}
              editable={editable}
              bodyEditing={false}
              onBodyEdit={editable ? () => {} : undefined}
            />,
          )
        })
        const paperEl = container.querySelector<HTMLElement>('[data-fc-card] > div:last-child')!
        const stackEl = paperEl.querySelector<HTMLElement>(':scope > div')!
        const bodyEl = container.querySelector<HTMLElement>('[data-fc-card-body]')!
        expect(paperEl.style.justifyContent).toBe('flex-start')
        expect(stackEl.style.justifyContent).toBe('flex-start')
        expect(bodyEl.style.justifyContent).toBe('flex-start')
      }

      const clippedQuote = createDefaultCard({
        id: 'c_w2_quote_clipped',
        template: 'quote',
        size: { preset: '3:4' },
        markdown: '超长单段引用正文内容。'.repeat(28),
      })
      act(() => {
        root.render(<CardRenderer card={clippedQuote} editable={false} />)
      })
      expect(
        container.querySelector<HTMLElement>('[data-fc-card-body]')!.style.justifyContent,
      ).toBe('flex-start')

      const shortCover = createDefaultCard({
        id: 'c_w2_cover_short',
        template: 'cover',
        size: { preset: '3:4' },
        title: '短封面',
        markdown: '一句话副标题。',
      })
      act(() => {
        root.render(<CardRenderer card={shortCover} editable={false} />)
      })
      const coverPaperShort = container.querySelector<HTMLElement>(
        '[data-fc-card] > div:last-child',
      )!
      expect(coverPaperShort.style.justifyContent).toBe('safe center')
      act(() => {
        root.render(<CardRenderer card={shortCover} editable={false} overflowDetected={true} />)
      })
      expect(coverPaperShort.style.justifyContent).toBe('flex-start')
    } finally {
      setLocalePreference('zh-CN')
      act(() => {
        root.unmount()
      })
      container.remove()
    }
  })

  it('uses Georgia serif on decorative quote glyph while preserving Noto Serif SC on seal avatar', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    try {
      setLocalePreference('zh-CN')
      const quoteCard = createDefaultCard({
        id: 'c_w2_quote_font',
        template: 'quote',
        size: { preset: '3:4' },
        markdown: '引用正文。',
        elements: {
          signature: true,
          footnote: { avatarMode: 'text', avatarText: '印' },
        },
      })
      act(() => {
        root.render(<CardRenderer card={quoteCard} editable={false} />)
      })
      const quoteGlyph = [...container.querySelectorAll<HTMLElement>('[aria-hidden="true"]')].find(
        (el) => el.textContent === '“',
      )!
      expect(quoteGlyph.style.fontFamily).toBe('Georgia, serif')
      const sealEl = [...container.querySelectorAll<HTMLElement>('[data-fc-footnote] div')].find(
        (el) => el.textContent === '印',
      )!
      expect(sealEl.style.fontFamily).toContain('Noto Serif SC')
    } finally {
      setLocalePreference('zh-CN')
      act(() => {
        root.unmount()
      })
      container.remove()
    }
  })

  it('marks vertical rich body with data-fc-dir="vertical" only in vertical mode', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    try {
      setLocalePreference('zh-CN')

      const vertOrthoCard = createDefaultCard({
        id: 'c_w2_vert_ortho',
        template: 'list',
        size: { preset: '3:4' },
        typography: {
          ...DEFAULT_TYPOGRAPHY,
          fontSize: 16,
          lineHeight: 1.75,
          direction: 'vertical',
        },
        markdown: '第一项\n\n第二项',
      })
      act(() => {
        root.render(<CardRenderer card={vertOrthoCard} editable={true} onBodyEdit={() => {}} />)
      })
      const vertRichBody = container.querySelector<HTMLElement>('[data-fc-rich-body]')!
      expect(vertRichBody.getAttribute('data-fc-dir')).toBe('vertical')

      const horizOrthoCard = createDefaultCard({
        id: 'c_w2_horiz_ortho',
        template: 'list',
        typography: {
          ...DEFAULT_TYPOGRAPHY,
          fontSize: 16,
          lineHeight: 1.75,
          direction: 'horizontal',
        },
        markdown: '第一项\n\n第二项',
      })
      act(() => {
        root.render(<CardRenderer card={horizOrthoCard} editable={true} onBodyEdit={() => {}} />)
      })
      expect(
        container.querySelector<HTMLElement>('[data-fc-rich-body]')!.getAttribute('data-fc-dir'),
      ).toBeNull()
    } finally {
      setLocalePreference('zh-CN')
      act(() => {
        root.unmount()
      })
      container.remove()
    }
  })

  it('aligns vertical list index badge using width-based block-start offset (2.14px at 16/1.75, clamped at 0) while keeping horizontal at 4.33px', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    try {
      setLocalePreference('zh-CN')
      const vertListCard = createDefaultCard({
        id: 'c_w2_vert_list_pill',
        template: 'list',
        typography: {
          ...DEFAULT_TYPOGRAPHY,
          fontSize: 16,
          lineHeight: 1.75,
          direction: 'vertical',
        },
        markdown: '第一项\n\n第二项',
      })
      act(() => {
        root.render(<CardRenderer card={vertListCard} editable={true} onBodyEdit={() => {}} />)
      })
      expect(
        container
          .querySelector<HTMLElement>('[data-fc-rich-body]')!
          .style.getPropertyValue('--fc-rich-list-top'),
      ).toBe('2.14px')

      act(() => {
        root.render(<CardRenderer card={vertListCard} editable={false} />)
      })
      const staticVertRich = container.querySelector<HTMLElement>('[data-fc-rich-body]')!
      expect(staticVertRich.dataset.fcDir).toBe('vertical')
      expect(staticVertRich.style.getPropertyValue('--fc-rich-list-top')).toBe('2.14px')

      const tightVertList = createDefaultCard({
        id: 'c_w2_tight_vert_list',
        template: 'list',
        typography: {
          ...DEFAULT_TYPOGRAPHY,
          fontSize: 16,
          lineHeight: 1.4,
          direction: 'vertical',
        },
        markdown: '紧行距项',
      })
      act(() => {
        root.render(<CardRenderer card={tightVertList} editable={true} onBodyEdit={() => {}} />)
      })
      expect(
        container
          .querySelector<HTMLElement>('[data-fc-rich-body]')!
          .style.getPropertyValue('--fc-rich-list-top'),
      ).toBe('0.00px')
      act(() => {
        root.render(<CardRenderer card={tightVertList} editable={false} />)
      })
      expect(
        container
          .querySelector<HTMLElement>('[data-fc-rich-body]')!
          .style.getPropertyValue('--fc-rich-list-top'),
      ).toBe('0.00px')

      const horizListCard = createDefaultCard({
        id: 'c_w2_horiz_list_pill',
        template: 'list',
        typography: {
          ...DEFAULT_TYPOGRAPHY,
          fontSize: 16,
          lineHeight: 1.75,
          direction: 'horizontal',
        },
        markdown: '第一项\n\n第二项',
      })
      act(() => {
        root.render(<CardRenderer card={horizListCard} editable={true} onBodyEdit={() => {}} />)
      })
      expect(
        container
          .querySelector<HTMLElement>('[data-fc-rich-body]')!
          .style.getPropertyValue('--fc-rich-list-top'),
      ).toBe('4.33px')
      act(() => {
        root.render(<CardRenderer card={horizListCard} editable={false} />)
      })
      const horizStaticRich = container.querySelector<HTMLElement>('[data-fc-rich-body]')!
      expect(horizStaticRich.dataset.fcDir).toBeUndefined()
      expect(horizStaticRich.style.getPropertyValue('--fc-rich-list-top')).toBe('4.33px')
    } finally {
      setLocalePreference('zh-CN')
      act(() => {
        root.unmount()
      })
      container.remove()
    }
  })

  it('renders note multi-page header dedupe and ruled gap, quote/cover group centering and alignment, post single-line footer, qa placeholder, and mixed list numbering', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    try {
      const noteMulti = createDefaultCard({
        id: 'c_pa_note',
        template: 'note',
        elements: { showFooter: true, pageNumber: 'fraction', signature: true, timestamp: 'date' },
        content: {
          pages: [
            { id: 'p1', title: '备忘一', markdown: '第一段\n\n第二段', images: [] },
            { id: 'p2', title: '', markdown: '第二页正文', images: [] },
          ],
        },
      })
      act(() => {
        root.render(<CardRenderer card={noteMulti} pageIndex={1} editable={false} />)
      })
      const noteHdr = container.querySelector<HTMLElement>('[data-fc-note-header]')!
      expect(noteHdr.textContent).toBe('02 / 02')
      const noteBody = container.querySelector<HTMLElement>('[data-fc-card-body]')!
      expect(noteBody.style.gap).toBe('28px')
      expect(noteBody.style.lineHeight).toBe('28px')
      const noteCardText = container.querySelector<HTMLElement>('[data-fc-card]')!.textContent ?? ''
      expect(noteCardText).not.toContain('便笺')
      expect(noteCardText).not.toContain('备忘')
      expect(noteCardText.replace('02 / 02', '')).not.toContain('2 / 2')

      const quoteRight = createDefaultCard({
        id: 'c_pa_qr',
        template: 'quote',
        title: '设计随笔',
        markdown: '真正好的版式像擦干净的玻璃。',
        typography: { ...DEFAULT_TYPOGRAPHY, align: 'right' },
      })
      act(() => {
        root.render(<CardRenderer card={quoteRight} editable={false} />)
      })
      const qTitle = container.querySelector<HTMLElement>('[data-fc-card-title]')!
      expect(qTitle.style.fontSize).toBe('13px')
      expect(qTitle.style.fontWeight).toBe('500')
      const qMark = [...container.querySelectorAll<HTMLElement>('div')].find(
        (d) => d.textContent === '“' && d.getAttribute('aria-hidden') === 'true',
      )!
      expect(qMark.style.textAlign).toBe('right')
      const qBody = container.querySelector<HTMLElement>('[data-fc-card-body]')!
      expect(qBody.style.flex).toBe('0 1 auto')
      expect((qBody.parentElement as HTMLElement).style.flex).toBe('0 1 auto')

      const quoteVert = createDefaultCard({
        id: 'c_pa_qv',
        template: 'quote',
        title: '题记',
        markdown: '人间有味是清欢。',
        typography: { ...DEFAULT_TYPOGRAPHY, align: 'center', direction: 'vertical' },
      })
      act(() => {
        root.render(<CardRenderer card={quoteVert} editable={false} />)
      })
      expect(
        container.querySelector<HTMLElement>('[data-fc-card-body]')!.style.justifyContent,
      ).toBe('safe center')

      const coverLeft = createDefaultCard({
        id: 'c_pa_cov',
        template: 'cover',
        title: '克制排版的\n七种表达',
        markdown: '副标题说明',
        typography: { ...DEFAULT_TYPOGRAPHY, align: 'left' },
      })
      act(() => {
        root.render(<CardRenderer card={coverLeft} editable={false} />)
      })
      const covTitle = container.querySelector<HTMLElement>('[data-fc-card-title]')!
      expect(covTitle.style.fontSize).toBe('36px')
      expect(covTitle.style.textAlign).toBe('left')
      expect(covTitle.style.whiteSpace).toBe('pre-wrap')
      const covRule = container.querySelector<HTMLElement>('[data-fc-cover-rule]')!
      expect(covRule.style.alignSelf).toBe('flex-start')
      const covBody = container.querySelector<HTMLElement>('[data-fc-card-body]')!
      expect(covBody.style.flex).toBe('0 1 auto')

      const mixedList = createDefaultCard({
        id: 'c_pa_list',
        template: 'list',
        title: '混合清单',
        markdown: '这是一段导语\n\n- 普通条目\n- [x] 已完成\n- [ ] 待完成\n\n这是一段结语',
      })
      act(() => {
        root.render(<CardRenderer card={mixedList} editable={false} />)
      })
      const mixedRich = container.querySelector<HTMLElement>('[data-fc-rich-body]')!
      expect(mixedRich.dataset.fcRichTemplate).toBe('list')
      expect(mixedRich.querySelectorAll('ul > li:not([data-checked])')).toHaveLength(1)
      expect(mixedRich.querySelectorAll('ul > li[data-checked]')).toHaveLength(2)
      expect(mixedRich.querySelectorAll(':scope > p')).toHaveLength(2)

      const postCard = createDefaultCard({
        id: 'c_pa_post',
        template: 'post',
        title: '今天把七套卡片版式拉通看了一遍',
        markdown: '动态正文内容',
        elements: {
          showFooter: true,
          signature: true,
          timestamp: 'date',
          qrcode: null,
          footnote: { footnoteText: '方寸之间 · 自主署名' },
        },
      })
      act(() => {
        root.render(<CardRenderer card={postCard} editable={false} />)
      })
      expect(container.querySelector<HTMLElement>('[data-fc-card-title]')!.style.fontSize).toBe(
        '18px',
      )
      const postFoot = container.querySelector<HTMLElement>('[data-fc-footnote]')!
      expect(postFoot.children).toHaveLength(2)
      expect(postFoot.children[1]!.textContent).toBe('方寸之间 · 自主署名')
      expect(postFoot.children[0]!.textContent).not.toContain('自主署名')
    } finally {
      act(() => {
        root.unmount()
      })
      container.remove()
    }
  })

  it('renders split wording and bottom-left data-vertical marker on vertical or auto clipped cards while keeping original wording on horizontal fixed-height clips', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)

    try {
      setLocalePreference('zh-CN')

      const vertClipped = createDefaultCard({
        id: 'c_v03_vert',
        size: { preset: '3:4' },
        typography: { ...DEFAULT_TYPOGRAPHY, direction: 'vertical' },
        markdown: '竖排长文溢出测试内容，'.repeat(30),
      })
      act(() => {
        root.render(<CardRenderer card={vertClipped} editable={true} onBodyEdit={() => {}} />)
      })
      const vertHint = container.querySelector<HTMLElement>('[data-fc-overflow-hint]')
      expect(vertHint).not.toBeNull()
      expect(vertHint?.getAttribute('data-vertical')).toBe('true')
      expect(vertHint?.textContent).toBe(MESSAGES['zh-CN'].overflowClipHintSplit)
      expect(MESSAGES.en.overflowClipHintSplit).toBe('Clipped · reduce size or split page')

      const autoClipped = createDefaultCard({
        id: 'c_v03_auto',
        size: { preset: 'auto' },
        markdown: '自适应画布单段裁切提示',
      })
      act(() => {
        root.render(
          <CardRenderer
            card={autoClipped}
            editable={true}
            onBodyEdit={() => {}}
            page={{
              id: 'p_1',
              pageNumber: 1,
              totalPages: 1,
              title: '',
              markdown: '自适应画布单段裁切提示',
              images: [],
              blocks: parseMarkdownBlocks('自适应画布单段裁切提示'),
              showTitle: false,
              showImages: false,
              startBlockIndex: 0,
              overflowDetected: false,
              singleBlockClipped: true,
            }}
          />,
        )
      })
      const autoHint = container.querySelector<HTMLElement>('[data-fc-overflow-hint]')
      expect(autoHint?.getAttribute('data-vertical')).toBeNull()
      expect(autoHint?.textContent).toBe(MESSAGES['zh-CN'].overflowClipHintSplit)

      const horizClipped = createDefaultCard({
        id: 'c_v03_horiz',
        size: { preset: '2.35:1' },
        markdown: '超长单段文本 '.repeat(80).trim(),
      })
      act(() => {
        root.render(<CardRenderer card={horizClipped} editable={true} onBodyEdit={() => {}} />)
      })
      const horizHint = container.querySelector<HTMLElement>('[data-fc-overflow-hint]')
      expect(horizHint).not.toBeNull()
      expect(horizHint?.getAttribute('data-vertical')).toBeNull()
      expect(horizHint?.textContent).toBe(MESSAGES['zh-CN'].overflowClipHint)
    } finally {
      setLocalePreference('zh-CN')
      act(() => {
        root.unmount()
      })
      container.remove()
    }
  })

  it('keeps QR multi-page footer to 2 aligned lines matching 32px avatar and 34px QR and preloads Home card fonts', async () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    try {
      setLocalePreference('zh-CN')
      const multiQrCard = createDefaultCard({
        id: 'c_foot_align',
        template: 'article',
        title: '页脚对齐测试',
        markdown: '第一页\n\n---page---\n\n第二页\n\n---page---\n\n第三页',
        elements: {
          signature: true,
          showFooter: true,
          timestamp: 'date',
          pageNumber: 'fraction',
          qrcode: 'https://github.com/Geekhyt/dsh-card-studio',
        },
      })
      act(() => {
        root.render(
          <CardRenderer
            card={multiQrCard}
            pageIndex={2}
            brand={DEFAULT_BRAND}
            editable
            onBodyEdit={() => {}}
          />,
        )
      })
      const richBody = container.querySelector<HTMLElement>('[data-fc-rich-body]')!
      expect(richBody.textContent).toContain('第三页')

      const qrSvg = container.querySelector<SVGElement>('svg[data-fc-qr]')!
      expect(qrSvg.getAttribute('width')).toBe('34')
      expect(qrSvg.getAttribute('height')).toBe('34')
      expect((qrSvg as unknown as HTMLElement).style.boxSizing).toBe('border-box')

      const rightTextCol = qrSvg.previousElementSibling as HTMLElement
      expect(rightTextCol.children).toHaveLength(2)
      expect(rightTextCol.children[1]?.textContent).toMatch(/^\d{4}\.\d{2}\.\d{2} · 3 \/ 3$/)

      const sealEl = [...container.querySelectorAll<HTMLElement>('[data-fc-footnote] div')].find(
        (d) => d.textContent === '方',
      )!
      expect(sealEl.style.width).toBe('32px')
      expect(sealEl.style.height).toBe('32px')

      const loadedSamples: string[] = []
      const origFontsDesc = Object.getOwnPropertyDescriptor(Document.prototype, 'fonts')
      Object.defineProperty(document, 'fonts', {
        configurable: true,
        value: {
          load: vi.fn(async (_font: string, sample?: string) => {
            if (sample) loadedSamples.push(sample)
            return []
          }),
          check: () => false,
        },
      })
      try {
        const homeCard: CardDocument = {
          ...createDefaultCard({
            id: 'c_home_preload',
            title: '首页预热字体',
            markdown: '预热正文',
          }),
          typography: { ...multiQrCard.typography, fontPair: 'xinzhisong' },
        }
        await act(async () => {
          root.render(
            <HomeView
              cards={[homeCard]}
              onCreateCustom={() => {}}
              onOpenCard={() => {}}
              onDuplicateCard={() => {}}
              onDeleteCard={() => {}}
              onOpenSettings={() => {}}
            />,
          )
          await Promise.resolve()
          await Promise.resolve()
        })
        expect(loadedSamples.some((s) => s.includes('首页预热字体'))).toBe(true)
      } finally {
        if (origFontsDesc) Object.defineProperty(Document.prototype, 'fonts', origFontsDesc)
        delete (document as unknown as { fonts?: unknown }).fonts
      }
    } finally {
      act(() => {
        root.unmount()
      })
      container.remove()
    }
  })

  it('unifies static and editable richBody DOM and keeps editable title DOM node stable across updates', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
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
      const staticBody = container.querySelector<HTMLElement>('[data-fc-rich-body]')!
      expect(staticBody).not.toBeNull()
      expect(staticBody.className).toBe(studioCss.richBody)
      expect(staticBody.getAttribute('contenteditable')).toBeNull()
      expect(staticBody.hasAttribute('data-fc-inline-body-editor')).toBe(false)
      expect(staticBody.querySelector('[data-fc-block="qa"][data-qa-role="q"]')?.textContent).toBe(
        '为什么统一单轨渲染？',
      )
      expect(
        staticBody.querySelector('[data-fc-block="qa"][data-qa-role="a"] strong')?.textContent,
      ).toBe('粗体')
      expect(
        staticBody.querySelector('[data-fc-block="qa"][data-qa-role="a"] em')?.textContent,
      ).toBe('斜体')
      expect(
        staticBody.querySelector('[data-fc-block="qa"][data-qa-role="a"] del')?.textContent,
      ).toBe('删除')
      expect(
        staticBody.querySelector('[data-fc-block="qa"][data-qa-role="a"] mark')?.textContent,
      ).toBe('高亮')
      expect(
        staticBody.querySelector<HTMLElement>('[data-fc-inline="link"]')?.getAttribute('data-href'),
      ).toBe('https://example.com')
      expect(staticBody.querySelector('li[data-checked="false"]')?.textContent).toBe('未完成任务')
      expect(staticBody.querySelector('li[data-checked="true"]')?.textContent).toBe('已完成任务')
      expect(staticBody.querySelector('hr[data-fc-block="hr"]')).not.toBeNull()

      const titleBase = createDefaultCard({
        id: 'c_u3_title_key',
        title: '初始标题',
        markdown: '正文',
      })
      act(() => {
        root.render(<CardRenderer card={titleBase} editable={true} onTitleEdit={() => {}} />)
      })
      const titleNodeBefore = container.querySelector<HTMLElement>('[data-fc-card-title]')!
      expect(titleNodeBefore.textContent).toBe('初始标题')
      act(() => {
        root.render(
          <CardRenderer
            card={{
              ...titleBase,
              title: '更新标题',
              content: {
                ...titleBase.content,
                pages: [{ ...titleBase.content.pages[0]!, title: '更新标题' }],
              },
            }}
            editable={true}
            onTitleEdit={() => {}}
          />,
        )
      })
      const titleNodeAfter = container.querySelector<HTMLElement>('[data-fc-card-title]')!
      expect(titleNodeAfter).toBe(titleNodeBefore)
      expect(titleNodeAfter.textContent).toBe('更新标题')
    } finally {
      act(() => {
        root.unmount()
      })
      container.remove()
    }
  })

  it('R4-P1-03: localizes DEFAULT_BRAND in en and zh-TW while preserving blank author/handle and custom values', () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    try {
      const card = createDefaultCard({
        id: 'c_r4_brand_loc',
        title: 'Locale Brand',
        markdown: 'Body',
        elements: { signature: true, showFooter: true },
      })

      act(() => {
        setLocalePreference('en')
        root.render(<CardRenderer card={card} brand={DEFAULT_BRAND} editable={false} />)
      })
      const enFooter = container.querySelector('[data-fc-footnote]')!
      expect(enFooter.textContent).toContain('Your Name')
      expect(enFooter.textContent).toContain('@yourhandle')
      expect(enFooter.textContent).toContain('C')
      expect(enFooter.textContent).not.toContain('你的署名')
      expect(enFooter.textContent).not.toContain('方')

      act(() => {
        setLocalePreference('zh-TW')
        root.render(<CardRenderer card={card} brand={DEFAULT_BRAND} editable={false} />)
      })
      const twFooter = container.querySelector('[data-fc-footnote]')!
      expect(twFooter.textContent).toContain('你的署名')
      expect(twFooter.textContent).toContain('@你的帳號')
      expect(twFooter.textContent).toContain('方')

      act(() => {
        setLocalePreference('en')
        root.render(
          <CardRenderer
            card={card}
            brand={{ ...DEFAULT_BRAND, author: '', handle: '', avatarText: '' }}
            editable={false}
          />,
        )
      })
      const blankFooter = container.querySelector('[data-fc-footnote]')!
      expect(blankFooter.textContent).not.toContain('Your Name')
      expect(blankFooter.textContent).not.toContain('@yourhandle')
      expect(blankFooter.textContent).toContain('C')

      act(() => {
        root.render(
          <CardRenderer
            card={card}
            brand={{
              ...DEFAULT_BRAND,
              author: 'Custom Author',
              handle: '@custom',
              avatarText: 'Z',
            }}
            editable={false}
          />,
        )
      })
      const customFooter = container.querySelector('[data-fc-footnote]')!
      expect(customFooter.textContent).toContain('Custom Author')
      expect(customFooter.textContent).toContain('@custom')
      expect(customFooter.textContent).toContain('Z')
    } finally {
      act(() => {
        root.unmount()
      })
      setLocalePreference('zh-CN')
      container.remove()
    }
  })
})
