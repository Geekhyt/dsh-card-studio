import { act, useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { setLocalePreference } from '../src/client/i18n.ts'
import { CardRenderer } from '../src/client/studio/CardRenderer.tsx'
import { EditorInspector } from '../src/client/studio/EditorInspector.tsx'
import { EditorView } from '../src/client/studio/EditorView.tsx'
import { formatLocalTimestamp, HomeView } from '../src/client/studio/HomeView.tsx'
import {
  applyRichFormatCommand,
  buildRichBodyDom,
  cleanZeroWidthAnchors,
  formatShortcutLabel,
  handleRichEditorKeyDown,
  insertPlainTextAsRichBlocks,
  matchRichFormatShortcut,
  queryRichFormatState,
  serializeRichBodyToMarkdown,
  splitRichBodyAtCaret,
  tryConvertMarkdownShortcut,
} from '../src/client/studio/rich-editor.ts'
import studioCss from '../src/client/studio/Studio.module.css'
import { resolveCardCanvas } from '../src/shared/constants.ts'
import { parseMarkdownBlocks } from '../src/shared/markdown.ts'
import {
  createDefaultCard,
  DEFAULT_BRAND,
  DEFAULT_SETTINGS,
  DEFAULT_TYPOGRAPHY,
  resolveCardFootnote,
} from '../src/shared/schema.ts'
import { mount, setupDomHarness } from './helpers/dom-harness.ts'

describe('Rich editor inline formatting, caret splitting, paste handling, shortcuts, and blur cleanup', () => {
  setupDomHarness()

  it('renders WYSIWYG rich body directly without raw Markdown syntax, supports single-click focus and rich formatting round-trip', () => {
    const { container, root } = mount()
    const initialMarkdown = [
      '第一行\n第二行包含 ==重点高亮== 与 ***粗斜体***',
      '',
      '- **指标** 与 _很快_ 和 keep_snake_case',
    ].join('\n')

    let latestMarkdown = initialMarkdown

    function EditableHarness() {
      const [md, setMd] = useState(initialMarkdown)
      const [editing, setEditing] = useState(false)
      const card = createDefaultCard({
        title: '所见即所得行内编辑测试',
        markdown: md,
      })
      return (
        <CardRenderer
          card={card}
          editable={true}
          bodyEditing={editing}
          onStartBodyEdit={() => setEditing(true)}
          onEndBodyEdit={() => setEditing(false)}
          onBodyEdit={(next) => {
            latestMarkdown = next
            setMd(next)
          }}
        />
      )
    }

    act(() => {
      root.render(<EditableHarness />)
    })

    expect(container.querySelector('textarea')).toBeNull()
    const richBody = container.querySelector('[data-fc-rich-body]') as HTMLElement | null
    expect(richBody).not.toBeNull()
    expect(richBody!.getAttribute('contenteditable')).toBe('true')
    expect(richBody!.textContent).not.toContain('==')
    expect(richBody!.textContent).not.toContain('***')

    const marks = container.querySelectorAll('mark')
    expect(marks.length).toBeGreaterThanOrEqual(1)
    expect(marks[0]?.textContent).toBe('重点高亮')

    expect(container.querySelector('li strong')?.textContent).toBe('指标')
    expect(container.querySelector('li em')?.textContent).toBe('很快')
    expect(container.querySelector('li')?.textContent).toContain('keep_snake_case')

    act(() => {
      richBody!.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
    })
    expect(richBody!.textContent).not.toContain('==')

    const scratch = document.createElement('div')
    document.body.appendChild(scratch)
    const labels = {
      pageBreakLabel: '分页符',
    }
    buildRichBodyDom(scratch, parseMarkdownBlocks('普通段落内容。\n\n> 金句引用\n\n- 列表要点'), {
      pageBreakLabel: '分页符',
      template: 'note',
    })
    expect(scratch.textContent).not.toContain('>')
    expect(scratch.querySelector('blockquote')?.textContent).toBe('金句引用')
    expect(scratch.querySelector('ul li')?.textContent).toBe('列表要点')
    expect(serializeRichBodyToMarkdown(scratch)).toBe('普通段落内容。\n\n> 金句引用\n\n- 列表要点')

    const pEl = scratch.querySelector('p')!
    const collapsed = document.createRange()
    collapsed.selectNodeContents(pEl)
    collapsed.collapse(false)
    const sel = window.getSelection()!
    sel.removeAllRanges()
    sel.addRange(collapsed)
    const textBeforeCollapsedBold = (pEl.textContent ?? '').replace(/\u200B/g, '')
    applyRichFormatCommand(scratch, 'bold', labels)
    expect((pEl.textContent ?? '').replace(/\u200B/g, '')).toBe(textBeforeCollapsedBold)
    expect(queryRichFormatState(scratch).bold).toBe(true)
    const activeBoldNode = sel.getRangeAt(0).startContainer as Text
    activeBoldNode.appendData('新增粗体')
    cleanZeroWidthAnchors(scratch)
    expect(activeBoldNode.data).toBe('新增粗体')
    expect(serializeRichBodyToMarkdown(scratch)).toContain('**新增粗体**')
    expect(serializeRichBodyToMarkdown(scratch)).not.toContain('\u200B')
    applyRichFormatCommand(scratch, 'bold', labels)
    expect(queryRichFormatState(scratch).bold).toBe(false)

    const range = document.createRange()
    range.selectNodeContents(pEl)
    sel.removeAllRanges()
    sel.addRange(range)
    applyRichFormatCommand(scratch, 'quote', labels)
    expect(scratch.querySelectorAll('blockquote').length).toBe(2)

    applyRichFormatCommand(scratch, 'pageBreak', labels)
    expect(scratch.querySelector('[data-fc-block="pageBreak"]')?.textContent).toBe('分页符')
    expect(serializeRichBodyToMarkdown(scratch)).toContain('---')

    expect(
      matchRichFormatShortcut(
        new KeyboardEvent('keydown', { metaKey: true, shiftKey: true, code: 'Digit1', key: '1' }),
      ),
    ).toBe('heading')
    expect(
      matchRichFormatShortcut(
        new KeyboardEvent('keydown', { metaKey: true, code: 'KeyB', key: 'b' }),
      ),
    ).toBe('bold')
    expect(
      matchRichFormatShortcut(
        new KeyboardEvent('keydown', { metaKey: true, code: 'KeyI', key: 'i' }),
      ),
    ).toBe('italic')
    expect(
      matchRichFormatShortcut(
        new KeyboardEvent('keydown', { metaKey: true, shiftKey: true, code: 'KeyH', key: 'h' }),
      ),
    ).toBe('highlight')
    expect(
      matchRichFormatShortcut(
        new KeyboardEvent('keydown', { metaKey: true, shiftKey: true, code: 'Period', key: '.' }),
      ),
    ).toBe('quote')
    expect(
      matchRichFormatShortcut(
        new KeyboardEvent('keydown', { metaKey: true, shiftKey: true, code: 'Digit8', key: '8' }),
      ),
    ).toBe('list')
    expect(
      matchRichFormatShortcut(
        new KeyboardEvent('keydown', { metaKey: true, code: 'Enter', key: 'Enter' }),
      ),
    ).toBe('pageBreak')
    expect(formatShortcutLabel('heading', true)).toBe('⌘⇧1')
    expect(formatShortcutLabel('pageBreak', false)).toBe('Ctrl+Enter')
    scratch.remove()

    act(() => {
      const p = document.createElement('p')
      p.dataset.fcBlock = 'paragraph'
      const mk = document.createElement('mark')
      mk.textContent = '新重点'
      p.append('修改后第一行\n修改后第二行 ', mk)
      richBody!.replaceChildren(p)
      richBody!.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(latestMarkdown).toBe('修改后第一行\n修改后第二行 ==新重点==')

    act(() => {
      richBody!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(container.querySelector('mark')?.textContent).toBe('新重点')
    expect(container.textContent).toContain('修改后第一行\n修改后第二行')
  })

  it('synchronizes contentEditable title DOM on Undo/Redo prop changes and skips no-op blur commits', () => {
    const { container, root } = mount()
    const edits: string[] = []

    const renderWithTitle = (title: string) => {
      const card = createDefaultCard({ title, markdown: '正文' })
      act(() => {
        root.render(
          <CardRenderer card={card} editable={true} onTitleEdit={(next) => edits.push(next)} />,
        )
      })
    }

    renderWithTitle('原始标题')
    let titleEl = container.querySelector('[data-fc-card-title]') as HTMLElement | null
    expect(titleEl).not.toBeNull()
    expect(titleEl!.textContent).toBe('原始标题')

    act(() => {
      titleEl!.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
    })
    expect(edits).toEqual([])

    act(() => {
      titleEl!.textContent = '用户修改标题'
      titleEl!.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
    })
    expect(edits).toEqual(['用户修改标题'])

    renderWithTitle('用户修改标题')
    titleEl = container.querySelector('[data-fc-card-title]') as HTMLElement | null
    expect(titleEl!.textContent).toBe('用户修改标题')

    renderWithTitle('原始标题')
    titleEl = container.querySelector('[data-fc-card-title]') as HTMLElement | null
    expect(titleEl!.textContent).toBe('原始标题')
  })

  it('preserves user selection offsets across block format toggles and deduplicates nested inline marks', () => {
    const scratch = document.createElement('div')
    document.body.appendChild(scratch)
    const labels = { pageBreakLabel: '分页符' }

    try {
      buildRichBodyDom(scratch, parseMarkdownBlocks('这是一段测试文本'), {
        pageBreakLabel: '分页符',
        template: 'note',
      })
      const p = scratch.querySelector('p')!
      const textNode = p.firstChild as Text
      const range = document.createRange()
      range.setStart(textNode, 2)
      range.setEnd(textNode, 6)
      const sel = window.getSelection()!
      sel.removeAllRanges()
      sel.addRange(range)

      applyRichFormatCommand(scratch, 'heading', labels)
      expect(scratch.querySelector('h2')).not.toBeNull()
      expect(sel.toString()).toBe('一段测试')

      applyRichFormatCommand(scratch, 'quote', labels)
      expect(scratch.querySelector('blockquote')).not.toBeNull()
      expect(sel.toString()).toBe('一段测试')

      applyRichFormatCommand(scratch, 'list', labels)
      expect(scratch.querySelector('ul li')).not.toBeNull()
      expect(sel.toString()).toBe('一段测试')

      applyRichFormatCommand(scratch, 'bold', labels)
      expect(scratch.querySelectorAll('strong').length).toBe(1)
      expect(scratch.querySelector('strong strong')).toBeNull()
      expect(serializeRichBodyToMarkdown(scratch)).toBe('- 这是**一段测试**文本')

      const strongText = scratch.querySelector('strong')!.firstChild as Text
      const subRange = document.createRange()
      subRange.setStart(strongText, 1)
      subRange.setEnd(strongText, 3)
      sel.removeAllRanges()
      sel.addRange(subRange)
      applyRichFormatCommand(scratch, 'bold', labels)
      expect(scratch.querySelector('strong strong')).toBeNull()
      expect(serializeRichBodyToMarkdown(scratch)).toBe('- 这是**一**段测**试**文本')

      buildRichBodyDom(scratch, parseMarkdownBlocks('第一段内容\n\n第二段内容'), {
        pageBreakLabel: '分页符',
        template: 'note',
      })
      const ps = scratch.querySelectorAll('p')
      const crossRange = document.createRange()
      crossRange.setStart(ps[0]!.firstChild!, 2)
      crossRange.setEnd(ps[1]!.firstChild!, 3)
      sel.removeAllRanges()
      sel.addRange(crossRange)
      applyRichFormatCommand(scratch, 'highlight', labels)
      expect(scratch.querySelectorAll('p').length).toBe(2)
      expect(serializeRichBodyToMarkdown(scratch)).toBe('第一==段内容==\n\n==第二段==内容')
    } finally {
      scratch.remove()
    }
  })

  it('round-trips manual page breaks and clean non-editable export rendering', () => {
    const scratch = document.createElement('div')
    document.body.appendChild(scratch)
    const labels = { pageBreakLabel: '分页符' }

    try {
      buildRichBodyDom(scratch, parseMarkdownBlocks('第一页段落'), {
        pageBreakLabel: '分页符',
        template: 'article',
      })
      const p = scratch.querySelector('p')!
      const sel = window.getSelection()!
      const range = document.createRange()
      range.selectNodeContents(p)
      range.collapse(false)
      sel.removeAllRanges()
      sel.addRange(range)
      applyRichFormatCommand(scratch, 'pageBreak', labels)
      const serializedBreak = serializeRichBodyToMarkdown(scratch)
      expect(serializedBreak).toBe('第一页段落\n\n---page---')
      expect(parseMarkdownBlocks(serializedBreak).some((b) => b.type === 'pageBreak')).toBe(true)
    } finally {
      scratch.remove()
    }

    const { container, root } = mount()
    const emptyCard = createDefaultCard({ title: '', markdown: '' })
    const overflowCard = createDefaultCard({
      size: { preset: '1:1' },
      paginate: false,
      markdown: Array.from({ length: 12 })
        .map(() => '溢出测试段落内容用于验证导出模式下不出现遮罩按钮。')
        .join('\n\n'),
    })
    const wideWithImages = createDefaultCard({
      size: { preset: '2.35:1' },
      title: '宽屏图文测试',
      markdown: '宽屏正文内容应当保持可见。',
      content: {
        markdown: '宽屏正文内容应当保持可见。',
        images: [
          { id: 'w1', src: 'data:image/png;base64,iVBORw0KGgo=' },
          { id: 'w2', src: 'data:image/png;base64,iVBORw0KGgo=' },
        ],
      },
    })

    act(() => {
      root.render(<CardRenderer card={emptyCard} editable={false} placeholder="记录些什么…" />)
    })
    expect(container.textContent).not.toContain('记录些什么…')

    act(() => {
      root.render(
        <CardRenderer
          card={overflowCard}
          editable={false}
          overflowDetected={true}
          onEnablePaginate={() => {}}
        />,
      )
    })
    expect(container.querySelector('[data-fc-overflow-mask]')).toBeNull()

    act(() => {
      root.render(
        <CardRenderer
          card={overflowCard}
          editable={true}
          overflowDetected={true}
          onEnablePaginate={() => {}}
        />,
      )
    })
    expect(container.querySelector('[data-fc-overflow-mask]')).not.toBeNull()

    act(() => {
      root.render(<CardRenderer card={wideWithImages} editable={false} />)
    })
    const imgBox = container.querySelector<HTMLElement>('[data-fc-card-img="w1"]')
    expect(imgBox).not.toBeNull()
    expect(Number.parseInt(imgBox!.style.height, 10)).toBeLessThanOrEqual(75)

    act(() => {
      root.render(
        <HomeView
          cards={[]}
          loading={true}
          onCreateCustom={() => {}}
          onOpenCard={() => {}}
          onDuplicateCard={() => {}}
          onDeleteCard={() => {}}
          onOpenSettings={() => {}}
        />,
      )
    })
    expect(container.querySelector('[data-fc-home-loading]')).not.toBeNull()
    expect(container.querySelector('[data-fc-home-empty]')).toBeNull()
    expect(container.querySelector('[data-fc-back-workspace]')).toBeNull()

    act(() => {
      root.render(
        <HomeView
          cards={[]}
          loading={false}
          loadError={true}
          onRetryLoad={() => {}}
          onCreateCustom={() => {}}
          onOpenCard={() => {}}
          onDuplicateCard={() => {}}
          onDeleteCard={() => {}}
          onOpenSettings={() => {}}
        />,
      )
    })
    expect(container.querySelector('[data-fc-home-error]')).not.toBeNull()
    expect(container.querySelector('[data-fc-home-empty]')).toBeNull()

    act(() => {
      root.render(
        <HomeView
          cards={[]}
          loading={false}
          loadError={false}
          onCreateCustom={() => {}}
          onOpenCard={() => {}}
          onDuplicateCard={() => {}}
          onDeleteCard={() => {}}
          onOpenSettings={() => {}}
        />,
      )
    })
    expect(container.querySelector('[data-fc-home-empty]')).not.toBeNull()

    act(() => {
      root.render(
        <HomeView
          cards={[wideWithImages]}
          loading={false}
          loadError={false}
          onCreateCustom={() => {}}
          onOpenCard={() => {}}
          onDuplicateCard={() => {}}
          onDeleteCard={() => {}}
          onOpenSettings={() => {}}
        />,
      )
    })
    const delTrigger = container.querySelector<HTMLButtonElement>(
      `[data-fc-card-del="${wideWithImages.id}"]`,
    )
    expect(delTrigger).not.toBeNull()
    expect(delTrigger?.getAttribute('data-dsh-variant')).toBe('outline')
    act(() => {
      delTrigger?.click()
    })
    const confirmBtn = container.querySelector<HTMLButtonElement>(
      `[data-fc-confirm-delete="${wideWithImages.id}"]`,
    )
    const cancelBtn = container.querySelector<HTMLButtonElement>(
      `[data-fc-cancel-delete="${wideWithImages.id}"]`,
    )
    expect(confirmBtn).not.toBeNull()
    expect(confirmBtn?.getAttribute('data-dsh-variant')).toBe('primary')
    expect(cancelBtn?.getAttribute('data-dsh-variant')).toBe('outline')

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    })
    expect(container.querySelector(`[data-fc-confirm-delete="${wideWithImages.id}"]`)).toBeNull()

    const utcIso = '2026-06-01T23:45:00.000Z'
    const d = new Date(utcIso)
    const p2 = (n: number) => String(n).padStart(2, '0')
    const expectedLocal = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`
    expect(formatLocalTimestamp(utcIso)).toBe(expectedLocal)
    if (d.getTimezoneOffset() !== 0) {
      expect(formatLocalTimestamp(utcIso)).not.toBe('2026-06-01 23:45')
    }
    expect(formatLocalTimestamp('invalid-date')).toBe('invalid-date')

    const searchInput = container.querySelector<HTMLInputElement>('input[type="search"]')
    expect(searchInput).not.toBeNull()
    act(() => {
      if (searchInput) {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
        setter.call(searchInput, 'no-such-card-xyz')
        searchInput.dispatchEvent(new Event('input', { bubbles: true }))
      }
    })
    const clearBtn = container.querySelector<HTMLButtonElement>('[data-fc-clear-search]')
    expect(clearBtn).not.toBeNull()
    act(() => {
      clearBtn?.click()
    })
    expect(container.querySelector(`[data-fc-home-card="${wideWithImages.id}"]`)).not.toBeNull()
  })

  it('handles clickable task checkboxes and IME Escape on title', () => {
    const { container, root } = mount()
    let latestMd = ''

    const taskCard = createDefaultCard({
      id: 'c_task_checkbox',
      title: '原始标题',
      markdown: '- [ ] 待办任务',
    })
    act(() => {
      root.render(
        <CardRenderer
          card={taskCard}
          editable={true}
          bodyEditing={false}
          onTitleEdit={() => {}}
          onBodyEdit={(md) => {
            latestMd = md
          }}
        />,
      )
    })
    const taskLi = container.querySelector<HTMLElement>('li[data-checked="false"]')!
    expect(taskLi).not.toBeNull()
    act(() => {
      taskLi.dispatchEvent(
        new MouseEvent('click', { bubbles: true, cancelable: true, clientX: 10 }),
      )
    })
    expect(taskLi.dataset.checked).toBe('true')
    expect(latestMd).toBe('- [x] 待办任务')

    const staticTask = mount()
    const staticTaskHost = staticTask.container
    const staticTaskRoot = staticTask.root
    act(() => {
      staticTaskRoot.render(
        <CardRenderer
          card={createDefaultCard({
            id: 'c_task_static',
            title: '静态待办',
            markdown: '- [ ] 未完成\n- [x] 已完成',
          })}
          editable={false}
        />,
      )
    })
    const staticTaskItems = [
      ...staticTaskHost.querySelectorAll<HTMLElement>('[data-fc-rich-body] li[data-checked]'),
    ]
    expect(staticTaskItems).toHaveLength(2)
    expect(staticTaskItems[0]!.dataset.checked).toBe('false')
    expect(staticTaskItems[0]!.textContent).toBe('未完成')
    expect(staticTaskItems[1]!.dataset.checked).toBe('true')
    expect(staticTaskItems[1]!.textContent).toBe('已完成')
    expect(
      staticTaskHost.querySelector('[data-fc-rich-body]')?.getAttribute('contenteditable'),
    ).toBeNull()
    expect(staticTaskHost.textContent).not.toMatch(/[☑☐]/)
    staticTask.unmount()

    const titleEl = container.querySelector<HTMLElement>('[data-fc-card-title]')!
    titleEl.textContent = '拼音输入中'
    act(() => {
      titleEl.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Escape',
          bubbles: true,
          cancelable: true,
          isComposing: true,
        }),
      )
    })
    expect(titleEl.textContent).toBe('拼音输入中')

    const titlePasteEv = new Event('paste', { bubbles: true, cancelable: true })
    Object.defineProperty(titlePasteEv, 'clipboardData', {
      value: {
        items: [],
        files: [],
        getData: (type: string) => (type === 'text/plain' ? '标题一\n\n标题二' : ''),
      },
    })
    act(() => {
      titleEl.dispatchEvent(titlePasteEv)
    })
    expect(titleEl.textContent).toContain('标题一 标题二')

    titleEl.textContent = '待放弃标题'
    act(() => {
      titleEl.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Escape',
          bubbles: true,
          cancelable: true,
          isComposing: false,
        }),
      )
    })
    expect(titleEl.textContent).toBe('原始标题')

    let blankClicks = 0
    act(() => {
      root.render(
        <CardRenderer
          card={createDefaultCard({
            id: 'c_blank_body_click',
            title: '空白点击测试',
            template: 'quote',
            markdown: '居中引文',
          })}
          editable={true}
          bodyEditing={false}
          overflowDetected={true}
          onStartBodyEdit={() => {
            blankClicks += 1
          }}
          onBodyEdit={() => {}}
          onEnablePaginate={() => {}}
        />,
      )
    })
    expect(container.querySelector('[data-fc-overflow-mask]')).not.toBeNull()
    const cardBodyEl = container.querySelector<HTMLElement>('[data-fc-card-body]')!
    const stackEl = container.querySelector<HTMLElement>('[data-interactive] > div')!
    act(() => {
      cardBodyEl.click()
    })
    expect(blankClicks).toBe(1)
    act(() => {
      stackEl.click()
    })
    expect(blankClicks).toBe(2)
    act(() => {
      container.querySelector<HTMLElement>('[data-fc-card-title]')!.click()
    })
    expect(blankClicks).toBe(2)

    act(() => {
      root.render(
        <CardRenderer
          card={createDefaultCard({
            id: 'c_blank_body_click',
            title: '空白点击测试',
            template: 'quote',
            markdown: '居中引文',
          })}
          editable={true}
          bodyEditing={true}
          overflowDetected={true}
          onBodyEdit={() => {}}
          onEnablePaginate={() => {}}
        />,
      )
    })
    expect(container.querySelector('[data-fc-overflow-mask]')).toBeNull()

    const darkMultiCard = createDefaultCard({
      id: 'c_dark_p2_title',
      theme: 'mose/yantai',
      content: {
        pages: [
          { id: 'p_1', title: '第一页', markdown: '第一页内容', images: [] },
          { id: 'p_2', title: '', markdown: '第二页内容', images: [] },
        ],
      },
    })
    act(() => {
      root.render(
        <CardRenderer card={darkMultiCard} pageIndex={1} editable={true} onTitleEdit={() => {}} />,
      )
    })
    const addTitleBtn = container.querySelector<HTMLButtonElement>('[data-fc-add-page-title]')!
    expect(addTitleBtn).not.toBeNull()
    expect(addTitleBtn.dataset.dark).toBe('true')
    expect(addTitleBtn.style.background).toBe('')
  })

  it('wraps select-all paste and splits list-item paste while preserving QR spaces and open draft', () => {
    const { container, root } = mount()
    const scratch = document.createElement('div')
    document.body.appendChild(scratch)

    try {
      const sel = window.getSelection()!
      buildRichBodyDom(scratch, parseMarkdownBlocks('Old line'), {
        pageBreakLabel: '分页符',
        template: 'article',
      })
      const allRange = document.createRange()
      allRange.selectNodeContents(scratch)
      sel.removeAllRanges()
      sel.addRange(allRange)
      expect(
        insertPlainTextAsRichBlocks(scratch, 'Plain line', {
          pageBreakLabel: '分页符',
          template: 'article',
        }),
      ).toBe(true)
      expect(scratch.firstElementChild?.tagName).toBe('P')
      expect(scratch.firstElementChild?.textContent).toBe('Plain line')
      expect(applyRichFormatCommand(scratch, 'heading', { pageBreakLabel: '分页符' })).toBe(true)
      expect(serializeRichBodyToMarkdown(scratch)).toBe('## Plain line')

      buildRichBodyDom(scratch, parseMarkdownBlocks('- alpha beta\n- gamma'), {
        pageBreakLabel: '分页符',
        template: 'article',
      })
      const firstLiText = scratch.querySelector('ul li')!.firstChild as Text
      const liRange = document.createRange()
      liRange.setStart(firstLiText, 6)
      liRange.collapse(true)
      sel.removeAllRanges()
      sel.addRange(liRange)
      expect(
        insertPlainTextAsRichBlocks(scratch, 'foo\n\nbar', {
          pageBreakLabel: '分页符',
          template: 'article',
        }),
      ).toBe(true)
      expect(serializeRichBodyToMarkdown(scratch)).toBe('- alpha\n\nfoo\n\nbar\n\n- beta\n- gamma')

      let qrCard = createDefaultCard({ id: 'c_qr_f18', markdown: '正文' })
      const renderQrInsp = () => {
        act(() => {
          root.render(
            <EditorInspector
              tab="el"
              card={qrCard}
              settings={DEFAULT_SETTINGS}
              activeBrand={DEFAULT_BRAND}
              resolvedFootnote={resolveCardFootnote(qrCard, DEFAULT_BRAND, '扫码查看')}
              customThemes={[]}
              customFonts={[]}
              canvas={resolveCardCanvas(qrCard.size)}
              exportDims={{ width: 1080, height: 1440 }}
              pageCount={1}
              activePageIndex={0}
              activePageOverflow={false}
              commit={(updater) => {
                qrCard = updater(qrCard)
                renderQrInsp()
              }}
              onAddImages={() => {}}
              onSplitOverflowPage={() => {}}
              onUpdateSettings={async () => {}}
            />,
          )
        })
      }
      renderQrInsp()
      const qrSwitch = container.querySelector<HTMLButtonElement>(
        '[data-fc-qr-switch] [role="switch"]',
      )!
      act(() => {
        qrSwitch.click()
      })
      const qrInput = container.querySelector<HTMLInputElement>('[data-fc-qr-input]')!
      const inputSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
      act(() => {
        inputSetter.call(qrInput, 'hello ')
        qrInput.dispatchEvent(new Event('input', { bubbles: true }))
      })
      expect(qrCard.elements.qrcode).toBe('hello ')

      act(() => {
        qrSwitch.click()
      })
      expect(container.querySelector('[data-fc-qr-input]')).toBeNull()
      qrCard = { ...qrCard, elements: { ...qrCard.elements, qrcode: 'https://a.com' } }
      renderQrInsp()
      const reopenedInput = container.querySelector<HTMLInputElement>('[data-fc-qr-input]')!
      act(() => {
        reopenedInput.focus()
        inputSetter.call(reopenedInput, '')
        reopenedInput.dispatchEvent(new Event('input', { bubbles: true }))
      })
      expect(container.querySelector('[data-fc-qr-input]')).not.toBeNull()
    } finally {
      scratch.remove()
    }
  })

  it('filters pasted page breaks, splits list items at caret, applies multi-block bold cleanly, preserves inline nodes on shortcut conversion, resets task Enter checked state, and expands inline markup paste', () => {
    const scratch = document.createElement('div')
    document.body.appendChild(scratch)
    const sel = window.getSelection()!
    const opts = { pageBreakLabel: '分页符', template: 'article' as const }
    try {
      buildRichBodyDom(scratch, parseMarkdownBlocks('保留我'), opts)
      const keepRange = document.createRange()
      keepRange.selectNodeContents(scratch.querySelector('p')!)
      sel.removeAllRanges()
      sel.addRange(keepRange)
      expect(insertPlainTextAsRichBlocks(scratch, '---page---', opts)).toBe(false)
      expect(scratch.textContent).toBe('保留我')

      keepRange.collapse(false)
      sel.removeAllRanges()
      sel.addRange(keepRange)
      expect(insertPlainTextAsRichBlocks(scratch, '上段\n\n---page---\n\n下段', opts)).toBe(true)
      expect(scratch.querySelector('[data-fc-block="pageBreak"]')).toBeNull()
      expect(serializeRichBodyToMarkdown(scratch)).toBe('保留我\n\n上段\n\n下段')

      buildRichBodyDom(scratch, parseMarkdownBlocks(''), opts)
      const p0 = scratch.querySelector('p')!
      const inlinePasteRange = document.createRange()
      inlinePasteRange.selectNodeContents(p0)
      sel.removeAllRanges()
      sel.addRange(inlinePasteRange)
      expect(
        insertPlainTextAsRichBlocks(
          scratch,
          '~~旧字~~ [文档](https://example.com) $100 __粗体__ _斜体_ keep_snake_case',
          opts,
        ),
      ).toBe(true)
      expect(scratch.querySelector('del')?.textContent).toBe('旧字')
      expect(scratch.querySelector('[data-fc-inline="link"]')?.textContent).toBe('文档')
      expect(scratch.textContent).toContain('$100')
      expect(scratch.querySelector('strong')?.textContent).toBe('粗体')
      expect(scratch.querySelector('em')?.textContent).toBe('斜体')
      expect(scratch.textContent).toContain('keep_snake_case')

      buildRichBodyDom(scratch, parseMarkdownBlocks('- [x] 已完成 一半\n- [ ] 后续'), opts)
      const taskText = scratch.querySelector('li')!.firstChild as Text
      const liSplitRange = document.createRange()
      liSplitRange.setStart(taskText, 4)
      liSplitRange.collapse(true)
      sel.removeAllRanges()
      sel.addRange(liSplitRange)
      const liSplit = splitRichBodyAtCaret(scratch)
      expect(liSplit.beforeMarkdown).toBe('- [x] 已完成')
      expect(liSplit.afterMarkdown).toBe('- [ ] 一半\n- [ ] 后续')

      buildRichBodyDom(scratch, parseMarkdownBlocks('第一段\n\n第二段'), opts)
      const ps = scratch.querySelectorAll('p')
      const multiRange = document.createRange()
      multiRange.setStart(ps[0]!.firstChild!, 0)
      multiRange.setEnd(ps[1]!.lastChild!, 3)
      sel.removeAllRanges()
      sel.addRange(multiRange)
      expect(applyRichFormatCommand(scratch, 'bold', { pageBreakLabel: '分页符' })).toBe(true)
      expect(serializeRichBodyToMarkdown(scratch)).toBe('**第一段**\n\n**第二段**')

      const shortcutP = document.createElement('p')
      shortcutP.dataset.fcBlock = 'paragraph'
      const leadTxt = document.createTextNode('# ')
      const strongEl = document.createElement('strong')
      strongEl.textContent = '重点'
      const emEl = document.createElement('em')
      emEl.textContent = '标注'
      shortcutP.append(leadTxt, strongEl, emEl)
      scratch.replaceChildren(shortcutP)
      const scRange = document.createRange()
      scRange.setStart(leadTxt, 2)
      scRange.collapse(true)
      sel.removeAllRanges()
      sel.addRange(scRange)
      expect(tryConvertMarkdownShortcut(scratch)).toBe(true)
      expect(scratch.querySelector('h1[data-level="1"] strong')?.textContent).toBe('重点')
      expect(scratch.querySelector('h1 em')?.textContent).toBe('标注')

      buildRichBodyDom(scratch, parseMarkdownBlocks('- [x] 已办任务'), opts)
      const doneLiText = scratch.querySelector('li')!.firstChild as Text
      const enterRange = document.createRange()
      enterRange.setStart(doneLiText, 4)
      enterRange.collapse(true)
      sel.removeAllRanges()
      sel.addRange(enterRange)
      expect(
        handleRichEditorKeyDown(
          scratch,
          new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
          { pageBreakLabel: '分页符' },
        ),
      ).toBe(true)
      const taskItems = scratch.querySelectorAll<HTMLElement>('li[data-checked]')
      expect(taskItems).toHaveLength(2)
      expect(taskItems[0]!.dataset.checked).toBe('true')
      expect(taskItems[1]!.dataset.checked).toBe('false')
    } finally {
      scratch.remove()
    }
  })

  it('keeps splitRichBodyAtCaret non-mutating and restores full pre-split text and list items on single EditorView Undo', () => {
    const scratch = document.createElement('div')
    document.body.appendChild(scratch)
    const sel = window.getSelection()!
    const opts = { pageBreakLabel: '分页符', template: 'article' as const }
    const { container, root } = mount()
    try {
      setLocalePreference('zh-CN')
      buildRichBodyDom(scratch, parseMarkdownBlocks('前半句内容后半句内容'), opts)
      const beforeParaHtml = scratch.innerHTML
      const paraText = scratch.querySelector('p')!.firstChild as Text
      const pRange = document.createRange()
      pRange.setStart(paraText, 5)
      pRange.collapse(true)
      sel.removeAllRanges()
      sel.addRange(pRange)
      const pSplit = splitRichBodyAtCaret(scratch)
      expect(pSplit.beforeMarkdown).toBe('前半句内容')
      expect(pSplit.afterMarkdown).toBe('后半句内容')
      expect(scratch.innerHTML).toBe(beforeParaHtml)
      expect(serializeRichBodyToMarkdown(scratch)).toBe('前半句内容后半句内容')

      buildRichBodyDom(scratch, parseMarkdownBlocks('- [x] 已完成 一半\n- [ ] 后续'), opts)
      const beforeListHtml = scratch.innerHTML
      const liText = scratch.querySelector('li')!.firstChild as Text
      const liRange = document.createRange()
      liRange.setStart(liText, 4)
      liRange.collapse(true)
      sel.removeAllRanges()
      sel.addRange(liRange)
      const liSplit = splitRichBodyAtCaret(scratch)
      expect(liSplit.beforeMarkdown).toBe('- [x] 已完成')
      expect(liSplit.afterMarkdown).toBe('- [ ] 一半\n- [ ] 后续')
      expect(scratch.innerHTML).toBe(beforeListHtml)
      expect(serializeRichBodyToMarkdown(scratch)).toBe('- [x] 已完成 一半\n- [ ] 后续')

      const comboCard = createDefaultCard({
        id: 'c_w5_combo02',
        title: '分句测试',
        markdown: '前半句内容后半句内容',
      })
      act(() => {
        root.render(
          <EditorView
            key="w5-combo-para"
            initialCard={comboCard}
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
      const stageNode = richBody.querySelector('p')!.firstChild as Text
      const splitRange = document.createRange()
      splitRange.setStart(stageNode, 5)
      splitRange.collapse(true)
      act(() => {
        richBody.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
        richBody.focus()
        sel.removeAllRanges()
        sel.addRange(splitRange)
        container.querySelector<HTMLButtonElement>('[data-fc-fmt="pageBreak"]')?.click()
      })
      expect(container.querySelector('[data-fc-card]')?.getAttribute('data-page')).toBe('2')
      expect(container.querySelector('[data-fc-rich-body]')?.textContent).toContain('后半句内容')
      act(() => {
        window.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true }),
        )
      })
      expect(container.querySelector('[data-fc-card]')?.getAttribute('data-page')).toBe('1')
      expect(
        serializeRichBodyToMarkdown(container.querySelector<HTMLElement>('[data-fc-rich-body]')!),
      ).toBe('前半句内容后半句内容')

      const listCard = createDefaultCard({
        id: 'c_w5_combo02_list',
        title: '列表拆分',
        markdown: '- 第一项前半 第一项后半\n- 第二项',
      })
      act(() => {
        root.render(
          <EditorView
            key="w5-combo-list"
            initialCard={listCard}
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
      const listRich = container.querySelector<HTMLElement>('[data-fc-rich-body]')!
      const listNode = listRich.querySelector('li')!.firstChild as Text
      const listRange = document.createRange()
      listRange.setStart(listNode, 5)
      listRange.collapse(true)
      act(() => {
        listRich.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
        listRich.focus()
        sel.removeAllRanges()
        sel.addRange(listRange)
        container.querySelector<HTMLButtonElement>('[data-fc-fmt="pageBreak"]')?.click()
      })
      expect(container.querySelector('[data-fc-card]')?.getAttribute('data-page')).toBe('2')
      act(() => {
        window.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true }),
        )
      })
      expect(container.querySelector('[data-fc-card]')?.getAttribute('data-page')).toBe('1')
      expect(
        serializeRichBodyToMarkdown(container.querySelector<HTMLElement>('[data-fc-rich-body]')!),
      ).toBe('- 第一项前半 第一项后半\n- 第二项')
    } finally {
      scratch.remove()
    }
  })

  it('resolves caret directly on .richBody container and bare direct-child text/inline nodes', () => {
    const scratch = document.createElement('div')
    document.body.appendChild(scratch)
    const sel = window.getSelection()!
    const opts = { pageBreakLabel: '分页符', template: 'article' as const }
    try {
      buildRichBodyDom(scratch, parseMarkdownBlocks('甲段\n\n乙段'), opts)
      const containerRange = document.createRange()
      containerRange.setStart(scratch, 1)
      containerRange.collapse(true)
      sel.removeAllRanges()
      sel.addRange(containerRange)
      const containerSplit = splitRichBodyAtCaret(scratch)
      expect(containerSplit.beforeMarkdown).toBe('甲段')
      expect(containerSplit.afterMarkdown).toBe('乙段')
      expect(scratch.children).toHaveLength(2)

      buildRichBodyDom(scratch, parseMarkdownBlocks('第一\n\n***\n\n第二'), opts)
      const hrBackspaceRange = document.createRange()
      hrBackspaceRange.setStart(scratch, 2)
      hrBackspaceRange.collapse(true)
      sel.removeAllRanges()
      sel.addRange(hrBackspaceRange)
      expect(
        handleRichEditorKeyDown(
          scratch,
          new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }),
          { pageBreakLabel: '分页符' },
        ),
      ).toBe(true)
      expect(scratch.querySelector('[data-fc-block="hr"]')).toBeNull()

      const enterAfterRange = document.createRange()
      enterAfterRange.setStart(scratch, 1)
      enterAfterRange.collapse(true)
      sel.removeAllRanges()
      sel.addRange(enterAfterRange)
      expect(
        handleRichEditorKeyDown(
          scratch,
          new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
          { pageBreakLabel: '分页符' },
        ),
      ).toBe(true)
      expect(scratch.querySelectorAll('p')).toHaveLength(3)

      buildRichBodyDom(scratch, parseMarkdownBlocks('首段'), opts)
      const boldContainerRange = document.createRange()
      boldContainerRange.setStart(scratch, 1)
      boldContainerRange.collapse(true)
      sel.removeAllRanges()
      sel.addRange(boldContainerRange)
      expect(applyRichFormatCommand(scratch, 'bold', { pageBreakLabel: '分页符' })).toBe(true)
      expect(scratch.querySelector(':scope > strong')).toBeNull()
      expect(scratch.querySelector('p > strong')).not.toBeNull()

      const bareStrong = document.createElement('strong')
      bareStrong.textContent = '粗'
      scratch.replaceChildren(bareStrong)
      const bareInlineRange = document.createRange()
      bareInlineRange.setStart(bareStrong.firstChild!, 1)
      bareInlineRange.collapse(true)
      sel.removeAllRanges()
      sel.addRange(bareInlineRange)
      expect(applyRichFormatCommand(scratch, 'italic', { pageBreakLabel: '分页符' })).toBe(true)
      expect(scratch.querySelector(':scope > strong, :scope > em')).toBeNull()
      expect(scratch.querySelector('p em')).not.toBeNull()

      const bareText = document.createTextNode('裸文本')
      scratch.replaceChildren(bareText)
      const bareRange = document.createRange()
      bareRange.setStart(bareText, 3)
      bareRange.collapse(true)
      sel.removeAllRanges()
      sel.addRange(bareRange)
      expect(insertPlainTextAsRichBlocks(scratch, '追加', opts)).toBe(true)
      expect([...scratch.childNodes].every((n) => n.nodeType === Node.ELEMENT_NODE)).toBe(true)
      expect(scratch.querySelector('p')?.textContent).toBe('裸文本追加')
    } finally {
      scratch.remove()
    }
  })

  it('preserves first block tail in splitRichBodyAtCaret across multi-block and multi-item selections', () => {
    const scratch = document.createElement('div')
    document.body.appendChild(scratch)
    const sel = window.getSelection()!
    const opts = { pageBreakLabel: '分页符', template: 'article' as const }
    try {
      buildRichBodyDom(scratch, parseMarkdownBlocks('Alpha Beta\n\nGamma Delta'), opts)
      const ps = scratch.querySelectorAll('p')
      const multiSplitRange = document.createRange()
      multiSplitRange.setStart(ps[0]!.firstChild!, 6)
      multiSplitRange.setEnd(ps[1]!.firstChild!, 5)
      sel.removeAllRanges()
      sel.addRange(multiSplitRange)
      const multiSplit = splitRichBodyAtCaret(scratch)
      expect(multiSplit.beforeMarkdown).toBe('Alpha')
      expect(multiSplit.afterMarkdown).toBe('Beta\n\nGamma Delta')
      expect(serializeRichBodyToMarkdown(scratch)).toBe('Alpha Beta\n\nGamma Delta')

      buildRichBodyDom(scratch, parseMarkdownBlocks('- First Tail\n- Second'), opts)
      const lis = scratch.querySelectorAll('li')
      const listMultiRange = document.createRange()
      listMultiRange.setStart(lis[0]!.firstChild!, 6)
      listMultiRange.setEnd(lis[1]!.firstChild!, 3)
      sel.removeAllRanges()
      sel.addRange(listMultiRange)
      const listMultiSplit = splitRichBodyAtCaret(scratch)
      expect(listMultiSplit.beforeMarkdown).toBe('- First')
      expect(listMultiSplit.afterMarkdown).toBe('- Tail\n- Second')
    } finally {
      scratch.remove()
    }
  })

  it('restores clean empty paragraph on blur when blank card has only a ghost shortcut block', () => {
    const { container, root } = mount()
    const sel = window.getSelection()!
    const blankCard = createDefaultCard({ id: 'c_v3_h03', title: '', markdown: '' })
    act(() => {
      root.render(
        <CardRenderer
          card={blankCard}
          editable={true}
          onTitleEdit={() => {}}
          onBodyEdit={() => {}}
        />,
      )
    })
    const blankRich = container.querySelector<HTMLElement>('[data-fc-rich-body]')!
    act(() => {
      blankRich.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
      blankRich.focus()
      const p = blankRich.querySelector('p')!
      const tn = document.createTextNode('> ')
      p.replaceChildren(tn)
      const r = document.createRange()
      r.setStart(tn, 2)
      r.collapse(true)
      sel.removeAllRanges()
      sel.addRange(r)
      blankRich.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(blankRich.querySelector('blockquote')).not.toBeNull()
    act(() => {
      blankRich.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
    })
    expect(blankRich.querySelector('h1,h2,h3,h4,h5,h6,blockquote,ul,ol')).toBeNull()
    expect(blankRich.querySelector('p')).not.toBeNull()
    expect(blankRich.dataset.fcEmpty).toBe('true')
  })

  it('prevents Enter from cloning data-qa-role="q" onto new lines', () => {
    const scratch = document.createElement('div')
    document.body.appendChild(scratch)
    const sel = window.getSelection()!
    try {
      buildRichBodyDom(scratch, parseMarkdownBlocks('Q: 问题？'), {
        pageBreakLabel: '分页符',
        template: 'qa',
      })
      const qP = scratch.querySelector<HTMLElement>('[data-fc-block="qa"][data-qa-role="q"]')!
      const qEndRange = document.createRange()
      qEndRange.setStart(qP.firstChild!, 3)
      qEndRange.collapse(true)
      sel.removeAllRanges()
      sel.addRange(qEndRange)
      expect(
        handleRichEditorKeyDown(
          scratch,
          new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
          { pageBreakLabel: '分页符' },
        ),
      ).toBe(true)
      const qaNext = qP.nextElementSibling as HTMLElement | null
      expect(qaNext?.tagName).toBe('P')
      expect(qaNext?.dataset.fcBlock).toBe('paragraph')
      expect(qaNext?.dataset.qaRole).toBeUndefined()
    } finally {
      scratch.remove()
    }
  })

  it('strips zero-width space anchors when pressing Enter to exit an empty list item or end of heading', () => {
    const scratch = document.createElement('div')
    document.body.appendChild(scratch)
    const sel = window.getSelection()!
    try {
      scratch.innerHTML = '<ul data-fc-block="list"><li><strong>\u200B</strong></li></ul>'
      const zwspNode = scratch.querySelector('li strong')!.firstChild as Text
      const zwspLiRange = document.createRange()
      zwspLiRange.setStart(zwspNode, 1)
      zwspLiRange.collapse(true)
      sel.removeAllRanges()
      sel.addRange(zwspLiRange)
      expect(
        handleRichEditorKeyDown(
          scratch,
          new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
          { pageBreakLabel: '分页符' },
        ),
      ).toBe(true)
      expect(scratch.querySelector('ul')).toBeNull()
      expect(scratch.querySelector('p')).not.toBeNull()

      scratch.innerHTML =
        '<h1 data-fc-block="heading" data-level="1">标题<strong>\u200B</strong></h1>'
      const hZwsp = scratch.querySelector('h1 strong')!.firstChild as Text
      const hEndRange = document.createRange()
      hEndRange.setStart(hZwsp, 1)
      hEndRange.collapse(true)
      sel.removeAllRanges()
      sel.addRange(hEndRange)
      expect(
        handleRichEditorKeyDown(
          scratch,
          new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
          { pageBreakLabel: '分页符' },
        ),
      ).toBe(true)
      expect(scratch.querySelector('h1')?.nextElementSibling?.tagName).toBe('P')
    } finally {
      scratch.remove()
    }
  })

  it('preserves bare direct-child Text nodes before and after blockEl in splitRichBodyAtCaret', () => {
    const scratch = document.createElement('div')
    document.body.appendChild(scratch)
    const sel = window.getSelection()!
    try {
      const p = document.createElement('p')
      p.textContent = '中段正文'
      scratch.replaceChildren(
        document.createTextNode('裸前文'),
        p,
        document.createTextNode('裸后文'),
      )

      const midRange = document.createRange()
      midRange.setStart(p.firstChild!, 2)
      midRange.collapse(true)
      sel.removeAllRanges()
      sel.addRange(midRange)
      const midSplit = splitRichBodyAtCaret(scratch)
      expect(midSplit.beforeMarkdown).toBe('裸前文\n\n中段')
      expect(midSplit.afterMarkdown).toBe('正文\n\n裸后文')

      const startRange = document.createRange()
      startRange.setStart(p.firstChild!, 0)
      startRange.collapse(true)
      sel.removeAllRanges()
      sel.addRange(startRange)
      const startSplit = splitRichBodyAtCaret(scratch)
      expect(startSplit.beforeMarkdown).toBe('裸前文')
      expect(startSplit.afterMarkdown).toBe('中段正文\n\n裸后文')
    } finally {
      sel.removeAllRanges()
      scratch.remove()
    }
  })

  it('clears ghost shortcut elements on blur on non-empty pages while preserving existing content', () => {
    const { container, root } = mount()
    const card = createDefaultCard({ id: 'c_r_l1', title: '', markdown: '保留正文' })
    act(() => {
      root.render(
        <CardRenderer card={card} editable={true} onTitleEdit={() => {}} onBodyEdit={() => {}} />,
      )
    })
    const richBody = container.querySelector<HTMLElement>('[data-fc-rich-body]')!
    act(() => {
      richBody.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
      const bq = document.createElement('blockquote')
      bq.appendChild(document.createElement('br'))
      const ul = document.createElement('ul')
      const li = document.createElement('li')
      li.appendChild(document.createElement('br'))
      ul.appendChild(li)
      richBody.appendChild(bq)
      richBody.appendChild(ul)
      richBody.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
    })
    expect(richBody.querySelector('h1,h2,h3,h4,h5,h6,blockquote,ul,ol')).toBeNull()
    expect(richBody.textContent).toContain('保留正文')
  })

  it('maintains edit, blur, undo, and static parity with ghost paragraph cleanup, empty-title height, live Q:/A: shortcuts, zero-flicker undo/redo, and vertical empty height', () => {
    const { container, root, unmount } = mount()
    const sel = window.getSelection()!
    const origRaf = globalThis.requestAnimationFrame
    const origCancelRaf = globalThis.cancelAnimationFrame
    try {
      setLocalePreference('zh-CN')

      const parityCard = createDefaultCard({
        id: 'c_parity_static',
        template: 'article',
        title: '对照标题',
        markdown: '## 小节标题\n\n> 引用一段话\n\n包含==高亮文本==的段落',
      })
      act(() => {
        root.render(<CardRenderer card={parityCard} editable={false} />)
      })
      const parityRich = container.querySelector<HTMLElement>('[data-fc-rich-body]')!
      expect(parityRich.className).toBe(studioCss.richBody)
      expect(parityRich.getAttribute('contenteditable')).toBeNull()
      expect(parityRich.querySelector('h2[data-fc-block="heading"]')?.textContent).toBe('小节标题')
      expect(parityRich.querySelector('blockquote[data-fc-block="blockquote"]')?.textContent).toBe(
        '引用一段话',
      )
      expect(parityRich.querySelector('mark')?.textContent).toBe('高亮文本')

      const qaParityCard = createDefaultCard({
        id: 'c_qa_parity',
        template: 'qa',
        title: '',
        markdown: 'Q: 问一\n\nQ: 问二\n\nA: 答二\n\nQ: 问三',
      })
      act(() => {
        root.render(<CardRenderer card={qaParityCard} editable={false} />)
      })
      const qaRows = [
        ...container.querySelectorAll<HTMLElement>('[data-fc-rich-body] [data-fc-block="qa"]'),
      ]
      expect(qaRows).toHaveLength(4)
      expect(qaRows.map((r) => r.dataset.qaRole)).toEqual(['q', 'q', 'a', 'q'])

      const qaFallbackQuoteCard = createDefaultCard({
        id: 'c_qa_fallback_quote',
        template: 'qa',
        title: '',
        markdown: '问题首行\n\n> 引用回答\n\n普通回答',
      })
      act(() => {
        root.render(<CardRenderer card={qaFallbackQuoteCard} editable={false} />)
      })
      const qaAnswerBox = container.querySelector<HTMLElement>('[data-fc-rich-body][data-fc-qa-a]')!
      expect(qaAnswerBox.dataset.fcQaFallbackQ).toBe('true')
      expect(container.querySelector('[data-fc-qa-q]')?.textContent).toBe('问')
      const qaAnswerChildren = [...qaAnswerBox.children] as HTMLElement[]
      expect(qaAnswerChildren.map((c) => c.tagName)).toEqual(['P', 'BLOCKQUOTE', 'P'])
      expect(qaAnswerChildren[1]!.textContent).toBe('引用回答')
      expect(qaAnswerChildren[2]!.textContent).toBe('普通回答')

      const nonEmptyBlurCard = createDefaultCard({
        id: 'c_ghost_p',
        title: '',
        markdown: '首段',
      })
      act(() => {
        root.render(
          <CardRenderer
            card={nonEmptyBlurCard}
            editable={true}
            onTitleEdit={() => {}}
            onBodyEdit={() => {}}
          />,
        )
      })
      const nonEmptyRich = container.querySelector<HTMLElement>('[data-fc-rich-body]')!
      act(() => {
        nonEmptyRich.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
        const ghostP = document.createElement('p')
        ghostP.dataset.fcBlock = 'paragraph'
        ghostP.appendChild(document.createElement('br'))
        nonEmptyRich.appendChild(ghostP)
        nonEmptyRich.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
      })
      expect(nonEmptyRich.querySelectorAll('p')).toHaveLength(1)
      expect(nonEmptyRich.textContent).toBe('首段')

      act(() => {
        nonEmptyRich.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
        nonEmptyRich.querySelector('p')!.appendChild(document.createTextNode('\u200B'))
        nonEmptyRich.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
      })
      expect(nonEmptyRich.textContent).toBe('首段')
      expect(nonEmptyRich.textContent).not.toContain('\u200B')

      const emptyBlurCard = createDefaultCard({
        id: 'c_ghost_empty',
        template: 'qa',
        title: '',
        markdown: '',
      })
      act(() => {
        root.render(
          <CardRenderer
            card={emptyBlurCard}
            editable={true}
            onTitleEdit={() => {}}
            onBodyEdit={() => {}}
          />,
        )
      })
      const emptyRich = container.querySelector<HTMLElement>('[data-fc-rich-body]')!
      act(() => {
        emptyRich.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
        const extraP = document.createElement('p')
        extraP.appendChild(document.createElement('br'))
        emptyRich.appendChild(extraP)
        emptyRich.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
      })
      expect(emptyRich.children).toHaveLength(1)
      expect(emptyRich.firstElementChild?.tagName).toBe('P')

      act(() => {
        emptyRich.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
        emptyRich.focus()
        const p = emptyRich.querySelector('p')!
        const qText = document.createTextNode('Q: ')
        p.replaceChildren(qText)
        const r = document.createRange()
        r.setStart(qText, 3)
        r.collapse(true)
        sel.removeAllRanges()
        sel.addRange(r)
        emptyRich.dispatchEvent(new Event('input', { bubbles: true }))
      })
      const convertedQ = emptyRich.querySelector<HTMLElement>('[data-fc-block="qa"]')
      expect(convertedQ?.dataset.qaRole).toBe('q')
      expect(convertedQ?.textContent).toBe('')

      act(() => {
        emptyRich.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
      })
      expect(emptyRich.querySelector('[data-fc-block="qa"]')).toBeNull()

      act(() => {
        emptyRich.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
        emptyRich.focus()
        const p = emptyRich.querySelector('p')!
        const aText = document.createTextNode('A: ')
        p.replaceChildren(aText)
        const r = document.createRange()
        r.setStart(aText, 3)
        r.collapse(true)
        sel.removeAllRanges()
        sel.addRange(r)
        emptyRich.dispatchEvent(new Event('input', { bubbles: true }))
      })
      const convertedA = emptyRich.querySelector<HTMLElement>('[data-fc-block="qa"]')
      expect(convertedA?.dataset.qaRole).toBe('a')

      act(() => {
        emptyRich.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
      })
      expect(emptyRich.querySelector('[data-fc-block="qa"]')).toBeNull()
      expect(emptyRich.children).toHaveLength(1)

      act(() => {
        emptyRich.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
        emptyRich.querySelector('p')!.textContent = '   '
        emptyRich.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
      })
      expect(emptyRich.textContent).toBe('')
      expect(emptyRich.children).toHaveLength(1)
      expect(emptyRich.firstElementChild?.tagName).toBe('P')
      expect(emptyRich.firstElementChild?.firstElementChild?.tagName).toBe('BR')

      act(() => {
        emptyRich.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
        const ghostStrong = document.createElement('strong')
        ghostStrong.appendChild(document.createElement('br'))
        emptyRich.querySelector('p')!.replaceChildren(ghostStrong)
        emptyRich.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
      })
      expect(emptyRich.querySelector('strong')).toBeNull()
      expect(emptyRich.textContent).toBe('')
      expect(emptyRich.children).toHaveLength(1)
      expect(emptyRich.firstElementChild?.firstElementChild?.tagName).toBe('BR')

      const qaProtectCard = createDefaultCard({
        id: 'c_qa_protect',
        template: 'qa',
        title: '',
        markdown: 'Q: 原始问题',
      })
      act(() => {
        root.render(
          <CardRenderer
            key={qaProtectCard.id}
            card={qaProtectCard}
            editable={true}
            onTitleEdit={() => {}}
            onBodyEdit={() => {}}
          />,
        )
      })
      const qaProtectRich = container.querySelector<HTMLElement>('[data-fc-rich-body]')!
      for (const prefix of ['1. ', '- ', 'A: ']) {
        act(() => {
          qaProtectRich.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
          qaProtectRich.focus()
          const qaP = qaProtectRich.querySelector<HTMLElement>('[data-fc-block="qa"]')!
          const tn = document.createTextNode(`${prefix}原始问题`)
          qaP.replaceChildren(tn)
          const r = document.createRange()
          r.setStart(tn, prefix.length)
          r.collapse(true)
          sel.removeAllRanges()
          sel.addRange(r)
          qaProtectRich.dispatchEvent(new Event('input', { bubbles: true }))
        })
        const keptQa = qaProtectRich.querySelector<HTMLElement>('[data-fc-block="qa"]')
        expect(keptQa).not.toBeNull()
        expect(keptQa?.dataset.qaRole).toBe('q')
        expect(qaProtectRich.querySelector('ol,ul')).toBeNull()
        expect(qaProtectRich.querySelectorAll('[data-qa-role="a"]')).toHaveLength(0)
      }
      act(() => {
        const qaP = qaProtectRich.querySelector<HTMLElement>('[data-fc-block="qa"]')!
        const tn = qaP.firstChild as Text
        const r = document.createRange()
        r.setStart(tn, 0)
        r.collapse(true)
        sel.removeAllRanges()
        sel.addRange(r)
        qaProtectRich.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }),
        )
      })
      expect(qaProtectRich.querySelector('[data-fc-block="qa"]')).toBeNull()
      const unwrappedP = qaProtectRich.querySelector<HTMLElement>('[data-fc-block="paragraph"]')
      expect(unwrappedP).not.toBeNull()
      expect(unwrappedP?.dataset.qaRole).toBeUndefined()
      expect(unwrappedP?.textContent).toContain('原始问题')

      const imgSvgCard = createDefaultCard({
        id: 'c_img_svg_click',
        title: '图片卡片',
        markdown: '正文',
        content: {
          markdown: '正文',
          images: [
            {
              id: 'img_svg_1',
              src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
            },
            {
              id: 'img_svg_2',
              src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
            },
          ],
        },
      })
      let svgClickBodyStarts = 0
      act(() => {
        root.render(
          <CardRenderer
            key={imgSvgCard.id}
            card={imgSvgCard}
            editable={true}
            onStartBodyEdit={() => {
              svgClickBodyStarts += 1
            }}
            onTitleEdit={() => {}}
            onBodyEdit={() => {}}
            onReorderImages={() => {}}
            onRemoveImage={() => {}}
          />,
        )
      })
      const gripSvg = container.querySelector('[data-fc-image-grid] [data-fc-img-grip] svg')
      expect(gripSvg).not.toBeNull()
      act(() => {
        gripSvg!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
      })
      expect(svgClickBodyStarts).toBe(0)

      const articleShortcutCard = createDefaultCard({
        id: 'c_article_no_qa',
        template: 'article',
        title: '',
        markdown: '',
      })
      act(() => {
        root.render(
          <CardRenderer
            card={articleShortcutCard}
            editable={true}
            onTitleEdit={() => {}}
            onBodyEdit={() => {}}
          />,
        )
      })
      const artRich = container.querySelector<HTMLElement>('[data-fc-rich-body]')!
      act(() => {
        artRich.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
        artRich.focus()
        const p = artRich.querySelector('p')!
        const qText = document.createTextNode('Q: ')
        p.replaceChildren(qText)
        const r = document.createRange()
        r.setStart(qText, 3)
        r.collapse(true)
        sel.removeAllRanges()
        sel.addRange(r)
        artRich.dispatchEvent(new Event('input', { bubbles: true }))
      })
      expect(artRich.querySelector('[data-fc-block="qa"]')).toBeNull()

      for (const [tpl, fontSize, expectedMinH] of [
        ['cover', 16, '45px'],
        ['article', 16, '31px'],
        ['note', 20, '35px'],
        ['quote', 18, '21px'],
      ] as const) {
        const titleCard = createDefaultCard({
          id: `c_title_min_${tpl}`,
          template: tpl,
          typography: { ...DEFAULT_TYPOGRAPHY, fontSize },
          title: '',
          markdown: '',
        })
        act(() => {
          root.render(
            <CardRenderer
              card={titleCard}
              editable={true}
              onTitleEdit={() => {}}
              onBodyEdit={() => {}}
            />,
          )
        })
        expect(container.querySelector<HTMLElement>('[data-fc-card-title]')?.style.minHeight).toBe(
          expectedMinH,
        )
      }

      const vertAutoEmpty = createDefaultCard({
        id: 'c_vert_auto_empty',
        size: { preset: 'auto' },
        typography: { ...DEFAULT_TYPOGRAPHY, direction: 'vertical' },
        title: '',
        markdown: '',
      })
      act(() => {
        root.render(
          <CardRenderer
            card={vertAutoEmpty}
            editable={true}
            onTitleEdit={() => {}}
            onBodyEdit={() => {}}
          />,
        )
      })
      expect(container.querySelector<HTMLElement>('[data-fc-card-body]')?.style.minHeight).toBe(
        '160px',
      )

      const vertFixedEmpty = createDefaultCard({
        id: 'c_vert_fixed_empty',
        size: { preset: '3:4' },
        typography: { ...DEFAULT_TYPOGRAPHY, direction: 'vertical' },
        title: '',
        markdown: '',
      })
      act(() => {
        root.render(
          <CardRenderer
            card={vertFixedEmpty}
            editable={true}
            onTitleEdit={() => {}}
            onBodyEdit={() => {}}
          />,
        )
      })
      expect(['0', '0px']).toContain(
        container.querySelector<HTMLElement>('[data-fc-card-body]')?.style.minHeight,
      )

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
      let nowMs = 10_000
      const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => nowMs)
      try {
        const flickerCard = createDefaultCard({
          id: 'c_undo_zero_flicker',
          title: '零闪烁',
          markdown: '初始正文',
        })
        act(() => {
          root.render(
            <EditorView
              key="undo-zero-flicker"
              initialCard={flickerCard}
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
        const fRich = container.querySelector<HTMLElement>('[data-fc-rich-body]')!
        act(() => {
          fRich.focus()
          fRich.innerHTML = '<p data-fc-block="paragraph">第一版</p>'
          fRich.dispatchEvent(new Event('input', { bubbles: true }))
        })
        nowMs += 5_000
        act(() => {
          fRich.innerHTML = '<p data-fc-block="paragraph">第二版</p>'
          fRich.dispatchEvent(new Event('input', { bubbles: true }))
        })
        const undoBtn = container.querySelector<HTMLButtonElement>('[aria-label="撤销"]')!
        const redoBtn = container.querySelector<HTMLButtonElement>('[aria-label="重做"]')!
        act(() => {
          undoBtn.click()
        })
        expect(
          container.querySelector('[data-fc-format-bar]')?.getAttribute('data-fc-editing'),
        ).toBe('true')
        expect(fRich.getAttribute('data-fc-editing')).toBe('true')
        expect(document.activeElement).toBe(fRich)
        expect(fRich.textContent).toBe('第一版')
        expect(rafQueue.size).toBe(1)

        act(() => {
          undoBtn.click()
        })
        expect(rafQueue.size).toBe(1)
        expect(fRich.textContent).toBe('初始正文')
        expect(fRich.getAttribute('data-fc-editing')).toBe('true')

        const cb = [...rafQueue.values()][0]!
        rafQueue.clear()
        act(() => {
          cb(16)
        })
        expect(document.activeElement).toBe(fRich)
        expect(fRich.textContent).toBe('初始正文')

        act(() => {
          redoBtn.click()
        })
        expect(
          container.querySelector('[data-fc-format-bar]')?.getAttribute('data-fc-editing'),
        ).toBe('true')
        expect(fRich.getAttribute('data-fc-editing')).toBe('true')
        expect(fRich.textContent).toBe('第一版')
        expect(rafQueue.size).toBe(1)

        const redoCb = [...rafQueue.values()][0]!
        rafQueue.clear()
        act(() => {
          redoCb(16)
        })
        expect(document.activeElement).toBe(fRich)

        act(() => {
          fRich.focus()
          const tn = fRich.querySelector('p')!.firstChild as Text
          const r = document.createRange()
          r.setStart(tn, tn.data.length)
          r.collapse(true)
          sel.removeAllRanges()
          sel.addRange(r)
          fRich.dispatchEvent(
            new KeyboardEvent('keydown', {
              key: 'b',
              ctrlKey: true,
              bubbles: true,
              cancelable: true,
            }),
          )
        })
        expect(fRich.querySelector('strong')?.textContent).toBe('\u200B')
        act(() => {
          fRich.blur()
        })
        expect(fRich.querySelector('strong')).toBeNull()
        expect(fRich.textContent).toBe('第一版')
        expect(fRich.textContent).not.toContain('\u200B')

        nowMs += 100
        act(() => {
          fRich.focus()
          fRich.innerHTML = '<p data-fc-block="paragraph">第三版</p>'
          fRich.dispatchEvent(new Event('input', { bubbles: true }))
        })
        expect(fRich.textContent).toBe('第三版')
        act(() => {
          undoBtn.click()
        })
        expect(fRich.textContent).toBe('第一版')
        expect(rafQueue.size).toBe(1)

        const escapePendingCb = [...rafQueue.values()][0]!
        act(() => {
          fRich.dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
          )
        })
        expect(rafQueue.size).toBe(0)
        expect(document.activeElement).not.toBe(fRich)
        expect(fRich.getAttribute('data-fc-editing')).toBeNull()
        act(() => {
          escapePendingCb(16)
        })
        expect(document.activeElement).not.toBe(fRich)
        expect(fRich.getAttribute('data-fc-editing')).toBeNull()

        nowMs += 1_000
        act(() => {
          fRich.focus()
          fRich.innerHTML = '<p data-fc-block="paragraph">第四版</p>'
          fRich.dispatchEvent(new Event('input', { bubbles: true }))
        })
        act(() => {
          undoBtn.click()
        })
        expect(rafQueue.size).toBe(1)
        const blurPendingCb = [...rafQueue.values()][0]!
        const otherBtn = container.querySelector<HTMLButtonElement>('[data-fc-open-export]')!
        act(() => {
          otherBtn.focus()
        })
        expect(rafQueue.size).toBe(0)
        expect(document.activeElement).toBe(otherBtn)
        act(() => {
          blurPendingCb(16)
        })
        expect(document.activeElement).toBe(otherBtn)
        expect(fRich.getAttribute('data-fc-editing')).toBeNull()

        nowMs += 1_000
        act(() => {
          fRich.focus()
          fRich.innerHTML = '<p data-fc-block="paragraph">第五版</p>'
          fRich.dispatchEvent(new Event('input', { bubbles: true }))
        })
        nowMs += 1_000
        act(() => {
          fRich.innerHTML = '<p data-fc-block="paragraph">第六版</p>'
          fRich.dispatchEvent(new Event('input', { bubbles: true }))
        })
        act(() => {
          undoBtn.click()
        })
        expect(fRich.textContent).toBe('第五版')
        act(() => {
          fRich.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
          fRich.blur()
        })
        nowMs += 100
        act(() => {
          fRich.focus()
          fRich.innerHTML = '<p data-fc-block="paragraph">第七版</p>'
          fRich.dispatchEvent(new Event('input', { bubbles: true }))
        })
        expect(fRich.textContent).toBe('第七版')
        act(() => {
          undoBtn.click()
        })
        expect(fRich.textContent).toBe('第五版')
      } finally {
        nowSpy.mockRestore()
      }
    } finally {
      unmount()
      globalThis.requestAnimationFrame = origRaf
      globalThis.cancelAnimationFrame = origCancelRaf
    }
  })

  it('cleans ghost nodes on blur for non-canonical Markdown cards', () => {
    const { container, root } = mount()
    for (const [id, md, assertClean] of [
      [
        'c_noncanon_hr',
        '---',
        (rich: HTMLElement) => {
          expect(rich.querySelector('p')).toBeNull()
          expect(rich.querySelectorAll('[data-fc-block="hr"]')).toHaveLength(1)
        },
      ],
      [
        'c_noncanon_em',
        '_斜体_',
        (rich: HTMLElement) => {
          expect(rich.querySelectorAll('p')).toHaveLength(1)
          expect(rich.querySelector('em')?.textContent).toBe('斜体')
        },
      ],
    ] as const) {
      const card = createDefaultCard({ id, title: '', markdown: md })
      act(() => {
        root.render(
          <CardRenderer
            key={id}
            card={card}
            editable={true}
            onTitleEdit={() => {}}
            onBodyEdit={() => {}}
          />,
        )
      })
      const rich = container.querySelector<HTMLElement>('[data-fc-rich-body]')!
      act(() => {
        rich.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
        const ghostP = document.createElement('p')
        ghostP.dataset.fcBlock = 'paragraph'
        ghostP.appendChild(document.createElement('br'))
        rich.appendChild(ghostP)
        rich.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
      })
      assertClean(rich)
    }
  })

  it('cleans empty inline formatting ghosts on blur for non-empty cards', () => {
    const { container, root } = mount()
    const card = createDefaultCard({ id: 'c_inline_ghost_nonempty', title: '', markdown: '正文' })
    act(() => {
      root.render(
        <CardRenderer card={card} editable={true} onTitleEdit={() => {}} onBodyEdit={() => {}} />,
      )
    })
    const rich = container.querySelector<HTMLElement>('[data-fc-rich-body]')!

    act(() => {
      rich.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
      const mark = document.createElement('mark')
      mark.textContent = ' '
      rich.querySelector('p')!.appendChild(mark)
      rich.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
    })
    expect(rich.querySelector('mark')).toBeNull()
    expect(rich.querySelector('p')?.innerHTML).toBe('正文')

    act(() => {
      rich.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
      const strong = document.createElement('strong')
      strong.appendChild(document.createElement('br'))
      rich.querySelector('p')!.appendChild(strong)
      rich.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
    })
    expect(rich.querySelector('strong')).toBeNull()
    expect(rich.querySelector('br')).toBeNull()
    expect(rich.querySelector('p')?.innerHTML).toBe('正文')
  })

  it('cancels pending Undo restore rAF on immediate Ctrl+B format or body edit', () => {
    const { container, root, unmount } = mount()
    const sel = window.getSelection()!
    const origRaf = globalThis.requestAnimationFrame
    const origCancelRaf = globalThis.cancelAnimationFrame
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
    let nowMs = 20_000
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => nowMs)
    try {
      setLocalePreference('zh-CN')
      const card = createDefaultCard({ id: 'c_undo_cancel_raf', title: '标题', markdown: '初始' })
      act(() => {
        root.render(
          <EditorView
            key="undo-cancel-raf"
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
      const rich = container.querySelector<HTMLElement>('[data-fc-rich-body]')!
      const undoBtn = container.querySelector<HTMLButtonElement>('[aria-label="撤销"]')!

      act(() => {
        rich.focus()
        rich.innerHTML = '<p data-fc-block="paragraph">甲乙丙丁</p>'
        rich.dispatchEvent(new Event('input', { bubbles: true }))
      })
      nowMs += 5_000
      act(() => {
        rich.innerHTML = '<p data-fc-block="paragraph">甲乙丙丁戊</p>'
        rich.dispatchEvent(new Event('input', { bubbles: true }))
      })
      act(() => {
        undoBtn.click()
      })
      expect(rich.textContent).toBe('甲乙丙丁')
      expect(rafQueue.size).toBe(1)

      const fmtPendingCb = [...rafQueue.values()][0]!
      act(() => {
        const tn = rich.querySelector('p')!.firstChild as Text
        const r = document.createRange()
        r.setStart(tn, 1)
        r.setEnd(tn, 2)
        sel.removeAllRanges()
        sel.addRange(r)
        rich.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: 'b',
            ctrlKey: true,
            bubbles: true,
            cancelable: true,
          }),
        )
      })
      expect(rafQueue.size).toBe(0)
      expect(rich.querySelector('strong')?.textContent).toBe('乙')
      const boldAnchor = sel.anchorNode
      const boldOffset = sel.anchorOffset
      act(() => {
        fmtPendingCb(16)
      })
      expect(sel.anchorNode).toBe(boldAnchor)
      expect(sel.anchorOffset).toBe(boldOffset)

      nowMs += 5_000
      act(() => {
        rich.innerHTML = '<p data-fc-block="paragraph">第三版</p>'
        rich.dispatchEvent(new Event('input', { bubbles: true }))
      })
      act(() => {
        undoBtn.click()
      })
      expect(rafQueue.size).toBe(1)

      const editPendingCb = [...rafQueue.values()][0]!
      let editedLeadText: Text | null = null
      act(() => {
        const p = rich.querySelector('p')!
        const lead = p.firstChild as Text
        lead.data = '甲X'
        editedLeadText = lead
        const r = document.createRange()
        r.setStart(lead, 2)
        r.collapse(true)
        sel.removeAllRanges()
        sel.addRange(r)
        rich.dispatchEvent(new Event('input', { bubbles: true }))
      })
      expect(rafQueue.size).toBe(0)
      act(() => {
        editPendingCb(16)
      })
      expect(sel.anchorNode).toBe(editedLeadText)
      expect(sel.anchorOffset).toBe(2)
    } finally {
      unmount()
      nowSpy.mockRestore()
      globalThis.requestAnimationFrame = origRaf
      globalThis.cancelAnimationFrame = origCancelRaf
      sel.removeAllRanges()
    }
  })
})
