import { describe, expect, it } from 'vitest'
import { computeStageFitScale, resolveCardCanvas } from '../src/shared/constants.ts'
import { computeMaxAutoImageHeight } from '../src/shared/image-layout.ts'
import { parseMarkdownBlocks } from '../src/shared/markdown.ts'
import {
  computeCardAvailableHeight,
  detectPageOverflow,
  detectSingleBlockClip,
  paginateCard,
  splitSinglePageIntoPages,
} from '../src/shared/paginator.ts'
import {
  createDefaultCard,
  DEFAULT_TYPOGRAPHY,
  deleteCardPage,
  duplicateCardPage,
  getCardSearchableText,
  insertCardPage,
  migrateCardDocument,
  reorderCardPages,
  splitCardPageOnOverflow,
  updateCardPage,
} from '../src/shared/schema.ts'

describe('independent multi-page deck & overflow splitter', () => {
  it('keeps independent slides stable and detects single-page overflow without mutating sibling pages', () => {
    const longMd = Array.from({ length: 12 })
      .map(
        (_, i) =>
          `## 小节 ${i + 1}\n\n这是第 ${i + 1} 段较长的中文内容，用来验证在固定 3:4 尺寸卡片下自动拆页引擎能否在段落边界优雅断开，并且永远不会把标题孤零零留在页尾。`,
      )
      .join('\n\n')

    const singleOverflowCard = createDefaultCard({
      title: '长文自动拆页测试',
      size: { preset: '3:4' },
      markdown: longMd,
    })
    const beforeSplit = paginateCard(singleOverflowCard)
    expect(beforeSplit.pages).toHaveLength(1)
    expect(beforeSplit.pages[0]?.overflowDetected).toBe(true)
    expect(beforeSplit.overflowDetected).toBe(true)

    const { card: splitCard, addedCount } = splitCardPageOnOverflow(singleOverflowCard, 0)
    expect(addedCount).toBeGreaterThanOrEqual(2)
    expect(splitCard.content.pages.length).toBeGreaterThanOrEqual(3)

    const afterSplit = paginateCard(splitCard)
    expect(afterSplit.pages).toHaveLength(splitCard.content.pages.length)
    for (const pg of afterSplit.pages) {
      const lastBlock = pg.blocks[pg.blocks.length - 1]
      if (pg.blocks.length > 1) {
        expect(lastBlock?.type).not.toBe('heading')
      }
    }
    expect(afterSplit.pages[0]?.title).toBe('长文自动拆页测试')
    expect(afterSplit.pages[1]?.title).toBe('')
  })

  it('supports explicit ---page--- creation and per-page independent title, body, images, add, duplicate, reorder, and delete', () => {
    const manualCard = createDefaultCard({
      title: '封面标题',
      size: { preset: '3:4' },
      markdown: '第一页内容\n\n---page---\n\n第二页内容',
    })
    expect(manualCard.content.pages).toHaveLength(2)
    expect(paginateCard(manualCard).pages).toHaveLength(2)
    expect(paginateCard(manualCard).pages[0]?.title).toBe('封面标题')
    expect(paginateCard(manualCard).pages[1]?.title).toBe('')

    const withPage2Details = updateCardPage(manualCard, 1, (pg) => ({
      ...pg,
      title: '第二页独立标题',
      images: [{ id: 'img_p2', src: 'data:image/png;base64,iVBORw0KGgo=' }],
    }))
    const rendered = paginateCard(withPage2Details)
    expect(rendered.pages[0]?.showTitle).toBe(true)
    expect(rendered.pages[0]?.showImages).toBe(false)
    expect(rendered.pages[1]?.showTitle).toBe(true)
    expect(rendered.pages[1]?.title).toBe('第二页独立标题')
    expect(rendered.pages[1]?.showImages).toBe(true)
    expect(rendered.pages[1]?.images.map((i) => i.id)).toEqual(['img_p2'])
    expect(getCardSearchableText(withPage2Details)).toContain('第二页独立标题')

    const { card: afterAdd, insertedIndex } = insertCardPage(withPage2Details, 2, {
      title: '第三页',
      markdown: '第三页正文',
    })
    expect(insertedIndex).toBe(2)
    expect(afterAdd.content.pages).toHaveLength(3)

    const { card: afterDup, duplicatedIndex } = duplicateCardPage(afterAdd, 1)
    expect(duplicatedIndex).toBe(2)
    expect(afterDup.content.pages).toHaveLength(4)
    expect(afterDup.content.pages[2]?.title).toBe('第二页独立标题')
    expect(afterDup.content.pages[2]?.images).toHaveLength(1)

    const reordered = reorderCardPages(afterDup, 3, 0)
    expect(reordered.content.pages[0]?.title).toBe('第三页')
    expect(reordered.title).toBe('第三页')

    const { card: afterDel, nextIndex } = deleteCardPage(reordered, 0)
    expect(afterDel.content.pages).toHaveLength(3)
    expect(nextIndex).toBe(0)
    expect(afterDel.content.pages[0]?.title).toBe('封面标题')

    const clearedPage2 = updateCardPage(afterDel, 1, (pg) => ({ ...pg, markdown: '' }))
    expect(clearedPage2.content.pages).toHaveLength(3)
    expect(clearedPage2.content.pages[2]?.markdown).toBe(afterDel.content.pages[2]?.markdown)
  })

  it('migrates legacy multi-page schema v1 cards automatically and round-trips losslessly', () => {
    const longMd = Array.from({ length: 10 })
      .map(
        (_, i) =>
          `## 章节 ${i + 1}\n\n这是一段用于验证旧版单流长卡片在升级为独立多页模式时自动迁移为多张独立页面的内容。`,
      )
      .join('\n\n')

    const migrated = migrateCardDocument({
      schema: 1,
      id: 'c_legacy_multi',
      title: '旧版长文卡片',
      size: { preset: '3:4' },
      paginate: true,
      content: { markdown: longMd, images: [], pageBreaks: ['auto'] },
    })
    expect(migrated).not.toBeNull()
    expect(migrated!.content.pages.length).toBeGreaterThanOrEqual(2)
    expect(migrated!.content.pages[0]?.title).toBe('旧版长文卡片')
    expect(JSON.parse(JSON.stringify(migrated))).toStrictEqual(migrated)

    const roundTrip = migrateCardDocument(migrated)
    expect(roundTrip).toStrictEqual(migrated)
  })

  it('preserves pages non-destructively in auto-height mode and computes wide/5:4/custom budgets', () => {
    const wide169 = createDefaultCard({
      size: { preset: '16:9' },
      markdown: '横版演示卡片正文内容。',
    })
    const wideCustom = createDefaultCard({
      size: { preset: 'custom', customWidth: 1800, customHeight: 1000 },
      markdown: '横版海报自定义尺寸正文。',
    })
    const mini54 = createDefaultCard({
      size: { preset: '5:4' },
      markdown: Array.from({ length: 6 })
        .map((_, i) => `第 ${i + 1} 段小程序 5:4 卡片正文内容，用来检验短画布分页能力。`)
        .join('\n\n'),
    })
    const customA4 = createDefaultCard({
      size: { preset: 'custom', customWidth: 1240, customHeight: 1754 },
      markdown: Array.from({ length: 10 })
        .map((_, i) => `第 ${i + 1} 段电子 A4 竖版卡片正文内容，测试自定义画布下的分页表现。`)
        .join('\n\n'),
    })

    expect(computeCardAvailableHeight(wide169, false, false).contentWidth).toBeGreaterThan(480)
    expect(computeCardAvailableHeight(wideCustom, false, false).contentWidth).toBeGreaterThan(480)
    expect(computeCardAvailableHeight(mini54, false, false).contentWidth).toBe(272)
    expect(
      splitSinglePageIntoPages(mini54, mini54.content.pages[0]!, (i) => `p_${i + 1}`).length,
    ).toBeGreaterThanOrEqual(2)
    expect(
      splitSinglePageIntoPages(customA4, customA4.content.pages[0]!, (i) => `p_${i + 1}`).length,
    ).toBeGreaterThanOrEqual(2)

    const multiAuto = createDefaultCard({
      size: { preset: 'auto' },
      content: {
        pages: [
          { id: 'p_1', title: '长图第一页', markdown: '段落一', images: [] },
          { id: 'p_2', title: '长图第二页', markdown: '段落二', images: [] },
        ],
      },
    })
    const autoRes = paginateCard(multiAuto)
    expect(autoRes.pages).toHaveLength(2)
    expect(autoRes.overflowDetected).toBe(false)
  })

  it('never flags unsplittable single-paragraph pages or inline Markdown markup as overflowing', () => {
    const singleBigLine = createDefaultCard({
      size: { preset: '2.35:1' },
      typography: {
        fontPair: 'wenkai',
        fontSize: 40,
        letterSpacing: 0.02,
        lineHeight: 1.75,
        paragraphSpacing: 0.8,
        align: 'left',
        direction: 'horizontal',
      },
      markdown: '单行大字号正文 alphaToken',
    })
    expect(paginateCard(singleBigLine).overflowDetected).toBe(false)

    const inlineSyntaxRich = createDefaultCard({
      title: '补加的第三页标题',
      size: { preset: '3:4' },
      elements: {
        signature: true,
        timestamp: 'time-date',
        pageNumber: 'fraction',
        qrcode: 'https://deepseek.com',
        cornerMark: null,
        showTitle: true,
        showFooter: true,
        imagePosition: 'bottom',
        imageGap: 'medium',
        imageRadius: 'medium',
      },
      markdown: [
        '## 综合语法',
        '支持 **粗体**、*斜体*、~~删除~~、==高亮== 与 [链接](https://deepseek.com)。',
        '',
        '> 引用短句内容',
        '',
        '- [x] 已完成任务',
        '- [ ] 待办任务',
      ].join('\n'),
    })
    expect(paginateCard(inlineSyntaxRich).overflowDetected).toBe(false)
  })

  it('reserves horizontal side-arrow clearance for multi-page wide cards without shrinking desktop 3:4 height fit', () => {
    const wide169 = resolveCardCanvas({ preset: '16:9' })
    const narrowMulti = computeStageFitScale(wide169, 660, 620, false, true)
    const narrowSingle = computeStageFitScale(wide169, 660, 620, false, false)
    expect(narrowMulti).toBeLessThan(narrowSingle)
    expect(wide169.logicalWidth * narrowMulti).toBeLessThanOrEqual(660 - 112 + 1)

    const portrait34 = resolveCardCanvas({ preset: '3:4' })
    expect(computeStageFitScale(portrait34, 760, 720, false, true)).toBe(
      computeStageFitScale(portrait34, 760, 720, false, false),
    )

    const clippedSinglePara = createDefaultCard({
      size: { preset: '2.35:1' },
      markdown: '超长单段文本 '.repeat(80).trim(),
    })
    const clippedRes = paginateCard(clippedSinglePara)
    expect(clippedRes.overflowDetected).toBe(false)
    expect(
      detectSingleBlockClip(
        clippedSinglePara,
        clippedSinglePara.content.pages[0]!,
        clippedRes.pages[0]!.blocks,
      ),
    ).toBe(true)

    const verticalShort = createDefaultCard({
      size: { preset: '3:4' },
      typography: {
        fontPair: 'wenkai',
        fontSize: 16,
        letterSpacing: 0.02,
        lineHeight: 1.75,
        paragraphSpacing: 0.8,
        align: 'left',
        direction: 'vertical',
      },
      markdown: '短句竖排测试。',
    })
    const vShortRes = paginateCard(verticalShort)
    expect(vShortRes.overflowDetected).toBe(false)
    expect(
      detectSingleBlockClip(
        verticalShort,
        verticalShort.content.pages[0]!,
        vShortRes.pages[0]!.blocks,
      ),
    ).toBe(false)

    const verticalClipped = createDefaultCard({
      size: { preset: '3:4' },
      typography: {
        fontPair: 'wenkai',
        fontSize: 16,
        letterSpacing: 0.02,
        lineHeight: 1.75,
        paragraphSpacing: 0.8,
        align: 'left',
        direction: 'vertical',
      },
      markdown: '竖排长文溢出测试内容，'.repeat(30),
    })
    const vClippedRes = paginateCard(verticalClipped)
    expect(vClippedRes.overflowDetected).toBe(false)
    expect(
      detectSingleBlockClip(
        verticalClipped,
        verticalClipped.content.pages[0]!,
        vClippedRes.pages[0]!.blocks,
      ),
    ).toBe(true)

    const h235 = computeMaxAutoImageHeight(255)!
    const h54 = computeMaxAutoImageHeight(288)!
    const h169 = computeMaxAutoImageHeight(338)!
    const h11 = computeMaxAutoImageHeight(360)!
    const h34 = computeMaxAutoImageHeight(480)!
    const h916 = computeMaxAutoImageHeight(640)!
    expect(h235).toBeGreaterThanOrEqual(48)
    expect(h54).toBeGreaterThanOrEqual(h235)
    expect(h169).toBeGreaterThan(h54)
    expect(h169).toBeLessThanOrEqual(75)
    expect(h11).toBeGreaterThan(h169)
    expect(h34).toBeGreaterThan(h11)
    expect(h916).toBeGreaterThan(h34)
    expect(h916).toBeLessThanOrEqual(220)
    expect(computeMaxAutoImageHeight(null)).toBeUndefined()
  })

  it('never truncates user text past MAX_CARD_PAGES on overflow split or legacy migration', () => {
    const prefixPages = Array.from({ length: 18 }, (_, i) => ({
      id: `p_${i + 1}`,
      title: `Page ${i + 1}`,
      markdown: `Body ${i + 1}`,
      images: [],
    }))
    const tailSections = Array.from(
      { length: 8 },
      (_, i) =>
        `## TAIL_SEC_${i + 1}\n\n这是一个用于触发多页拆分并验证超限合并保留尾部内容的长段落 ${i + 1}。`,
    ).join('\n\n')
    const card19 = createDefaultCard({
      size: { preset: '3:4' },
      content: {
        pages: [
          ...prefixPages,
          { id: 'p_19', title: 'Page 19', markdown: tailSections, images: [] },
        ],
      },
    })
    const { card: split19, addedCount } = splitCardPageOnOverflow(card19, 18)
    expect(addedCount).toBe(1)
    expect(split19.content.pages).toHaveLength(20)
    const combined19 = split19.content.pages.map((p) => p.markdown).join('\n\n')
    for (let i = 1; i <= 8; i += 1) {
      expect(combined19).toContain(`TAIL_SEC_${i}`)
    }

    const full20 = createDefaultCard({
      size: { preset: '3:4' },
      content: {
        pages: [
          { id: 'p_1', title: 'Full 1', markdown: tailSections, images: [] },
          ...Array.from({ length: 19 }, (_, i) => ({
            id: `p_${i + 2}`,
            title: `Page ${i + 2}`,
            markdown: `Keep ${i + 2}`,
            images: [],
          })),
        ],
      },
    })
    const noopSplit = splitCardPageOnOverflow(full20, 0)
    expect(noopSplit.addedCount).toBe(0)
    expect(noopSplit.card.content.pages[0]?.markdown).toContain('TAIL_SEC_8')

    const legacyLongMd = Array.from(
      { length: 48 },
      (_, i) =>
        `## LEGACY_SEC_${i + 1}\n\n这是第 ${i + 1} 节较长的旧版单流长文内容，用于验证超过二十页时系统会把末尾内容合并保留。`,
    ).join('\n\n')
    const migrated = migrateCardDocument({
      id: 'legacy.v1/bad',
      title: '超长旧卡',
      size: { preset: '3:4' },
      paginate: true,
      content: { markdown: legacyLongMd, images: [], pageBreaks: ['auto'] },
    })
    expect(migrated).not.toBeNull()
    expect(migrated!.id).toBe('legacyv1bad')
    expect(migrated!.content.pages).toHaveLength(20)
    expect(migrated!.content.pages[19]?.markdown).toContain('LEGACY_SEC_48')

    const blankIdMigrated = migrateCardDocument({
      id: '///',
      content: { markdown: 'ok' },
    })
    expect(blankIdMigrated?.id).toMatch(/^c_\d{8}_\d{6}_[a-z0-9]{4}$/)
  })

  it('aligns computeCardAvailableHeight chrome for post header/footer gating and note direction', () => {
    const postHiddenFooter = createDefaultCard({
      template: 'post',
      size: { preset: '3:4' },
      elements: {
        showTitle: false,
        showFooter: false,
        signature: true,
        timestamp: 'off',
        pageNumber: 'off',
        qrcode: null,
      },
    })
    const postHeaderOnly = createDefaultCard({
      template: 'post',
      size: { preset: '3:4' },
      elements: {
        showTitle: false,
        showFooter: true,
        signature: true,
        timestamp: 'off',
        pageNumber: 'off',
        qrcode: null,
      },
    })
    const postWithTimestamp = createDefaultCard({
      template: 'post',
      size: { preset: '3:4' },
      elements: {
        showTitle: false,
        showFooter: true,
        signature: true,
        timestamp: 'time-date',
        pageNumber: 'off',
        qrcode: null,
      },
    })
    const postWithQr = createDefaultCard({
      template: 'post',
      size: { preset: '3:4' },
      elements: {
        showTitle: false,
        showFooter: true,
        signature: true,
        timestamp: 'off',
        pageNumber: 'off',
        qrcode: 'https://deepseek.com',
      },
    })
    const postWithFootnote = createDefaultCard({
      template: 'post',
      size: { preset: '3:4' },
      elements: {
        showTitle: false,
        showFooter: true,
        signature: true,
        timestamp: 'off',
        pageNumber: 'off',
        qrcode: null,
        footnote: { footnoteText: '自定义脚注' },
      },
    })

    const postWithTsAndFootnote = createDefaultCard({
      template: 'post',
      size: { preset: '3:4' },
      elements: {
        showTitle: false,
        showFooter: true,
        signature: true,
        timestamp: 'time-date',
        pageNumber: 'off',
        qrcode: null,
        footnote: { footnoteText: '自定义脚注' },
      },
    })
    const postNoSignature = createDefaultCard({
      template: 'post',
      size: { preset: '3:4' },
      elements: {
        showTitle: false,
        showFooter: true,
        signature: false,
        timestamp: 'off',
        pageNumber: 'off',
        qrcode: null,
      },
    })

    const hiddenAvail = computeCardAvailableHeight(postHiddenFooter, false, false).availHeight
    const headerOnlyAvail = computeCardAvailableHeight(postHeaderOnly, false, false).availHeight
    const withTsAvail = computeCardAvailableHeight(postWithTimestamp, false, false).availHeight
    const withQrAvail = computeCardAvailableHeight(postWithQr, false, false).availHeight
    const withFnAvail = computeCardAvailableHeight(postWithFootnote, false, false).availHeight
    const withTsFnAvail = computeCardAvailableHeight(
      postWithTsAndFootnote,
      false,
      false,
    ).availHeight
    const noSigAvail = computeCardAvailableHeight(postNoSignature, false, false).availHeight

    expect(hiddenAvail).toBe(392)
    expect(noSigAvail).toBe(392)
    expect(headerOnlyAvail).toBe(hiddenAvail - 46)
    expect(withTsAvail).toBe(headerOnlyAvail - 32)
    expect(withQrAvail).toBe(headerOnlyAvail - 61)
    expect(withFnAvail).toBe(headerOnlyAvail - 37)
    expect(withTsFnAvail).toBe(headerOnlyAvail - 37)

    const noteHorizontal = createDefaultCard({
      template: 'note',
      size: { preset: '3:4' },
      elements: {
        showTitle: false,
        showFooter: false,
        signature: false,
        timestamp: 'off',
        pageNumber: 'off',
        qrcode: null,
      },
      typography: { ...DEFAULT_TYPOGRAPHY, direction: 'horizontal' },
    })
    const noteVertical = createDefaultCard({
      template: 'note',
      size: { preset: '3:4' },
      elements: {
        showTitle: false,
        showFooter: false,
        signature: false,
        timestamp: 'off',
        pageNumber: 'off',
        qrcode: null,
      },
      typography: { ...DEFAULT_TYPOGRAPHY, direction: 'vertical' },
    })

    const noteHorizAvail = computeCardAvailableHeight(noteHorizontal, false, false).availHeight
    const noteVertAvail = computeCardAvailableHeight(noteVertical, false, false).availHeight
    expect(noteHorizAvail).toBe(392 - 16)
    expect(noteVertAvail).toBe(392)
  })

  it('aligns list template pagination gap, paragraph pill gutter, and non-final row dividers', () => {
    const baseElements = {
      showTitle: false,
      showFooter: false,
      signature: false,
      timestamp: 'off' as const,
      pageNumber: 'off' as const,
      qrcode: null,
    }
    const eightItems = Array.from({ length: 8 }, (_, i) => `- 第 ${i + 1} 项`).join('\n')
    const wideGapTypo = {
      ...DEFAULT_TYPOGRAPHY,
      fontSize: 16,
      lineHeight: 1.5,
      paragraphSpacing: 2.0,
      letterSpacing: 0,
    }
    const articleWideGap = createDefaultCard({
      template: 'article',
      size: { preset: '3:4' },
      elements: baseElements,
      typography: wideGapTypo,
      markdown: eightItems,
    })
    const listWideGap = createDefaultCard({
      template: 'list',
      size: { preset: '3:4' },
      elements: baseElements,
      typography: wideGapTypo,
      markdown: eightItems,
    })
    expect(paginateCard(articleWideGap).overflowDetected).toBe(true)
    expect(paginateCard(listWideGap).overflowDetected).toBe(false)

    const twelveItems = Array.from({ length: 12 }, (_, i) => `- 第 ${i + 1} 项`).join('\n')
    const listTightGap = createDefaultCard({
      template: 'list',
      size: { preset: '3:4' },
      elements: baseElements,
      typography: {
        ...DEFAULT_TYPOGRAPHY,
        fontSize: 16,
        lineHeight: 1.5,
        paragraphSpacing: 0.4,
        letterSpacing: 0,
      },
      markdown: twelveItems,
    })
    expect(paginateCard(listTightGap).overflowDetected).toBe(true)
    const splitPages = splitSinglePageIntoPages(
      listTightGap,
      listTightGap.content.pages[0]!,
      (i) => `p_${i + 1}`,
    )
    expect(splitPages.length).toBe(2)

    const twoParasBoundary = createDefaultCard({
      template: 'list',
      size: { preset: '3:4' },
      elements: baseElements,
      typography: {
        ...DEFAULT_TYPOGRAPHY,
        fontSize: 16,
        lineHeight: 1.45,
        paragraphSpacing: 0.4,
        letterSpacing: 0,
      },
      markdown: `${'字'.repeat(120)}\n\n${'字'.repeat(120)}`,
    })
    expect(paginateCard(twoParasBoundary).overflowDetected).toBe(false)

    const nineGutteredParas = Array.from({ length: 9 }, () => '字'.repeat(17)).join('\n\n')
    const listGuttered = createDefaultCard({
      template: 'list',
      size: { preset: '3:4' },
      elements: baseElements,
      typography: {
        ...DEFAULT_TYPOGRAPHY,
        fontSize: 16,
        lineHeight: 1.75,
        paragraphSpacing: 0.5,
        letterSpacing: 0,
      },
      markdown: nineGutteredParas,
    })
    expect(paginateCard(listGuttered).overflowDetected).toBe(true)
  })

  it('aligns split lines after multi-line dangerous HTML stripping, accounts for rule/footer/vertical-gap budgets, and avoids Page 1 orphan headings', () => {
    const longBody = Array.from({ length: 10 })
      .map(
        (_, i) =>
          `## Section ${i + 1}\n\nLine body for section ${i + 1} that takes multiple lines when rendered inside the 3:4 card width budget.`,
      )
      .join('\n\n')
    const htmlCard = createDefaultCard({
      size: { preset: '3:4' },
      markdown: `<script>\nwindow.evil = 1\nconsole.log(2)\n</script>\n\n${longBody}`,
    })
    const htmlSplit = splitSinglePageIntoPages(
      htmlCard,
      htmlCard.content.pages[0]!,
      (i) => `p_${i + 1}`,
    )
    expect(htmlSplit.length).toBeGreaterThanOrEqual(2)
    for (const pg of htmlSplit) {
      expect(pg.markdown).not.toContain('</script>')
      expect(pg.markdown).not.toContain('window.evil')
    }
    expect(htmlSplit[0]?.markdown.startsWith('## Section 1')).toBe(true)

    const baseEl = {
      showTitle: false,
      showFooter: false,
      signature: false,
      timestamp: 'off' as const,
      pageNumber: 'off' as const,
      qrcode: null,
    }
    const listBase = computeCardAvailableHeight(
      createDefaultCard({ template: 'list', size: { preset: '3:4' }, elements: baseEl }),
      true,
      false,
    ).availHeight
    const articleNoTitle = computeCardAvailableHeight(
      createDefaultCard({ template: 'article', size: { preset: '3:4' }, elements: baseEl }),
      true,
      false,
    ).availHeight
    expect(articleNoTitle).toBe(listBase)

    const coverNoTitle = computeCardAvailableHeight(
      createDefaultCard({ template: 'cover', size: { preset: '3:4' }, elements: baseEl }),
      true,
      false,
    ).availHeight
    expect(coverNoTitle).toBe(listBase)

    const listWithTitle = computeCardAvailableHeight(
      createDefaultCard({
        template: 'list',
        size: { preset: '3:4' },
        title: 'Title',
        elements: { ...baseEl, showTitle: true },
      }),
      true,
      false,
    ).availHeight
    const articleWithTitle = computeCardAvailableHeight(
      createDefaultCard({
        template: 'article',
        size: { preset: '3:4' },
        title: 'Title',
        elements: { ...baseEl, showTitle: true },
      }),
      true,
      false,
    ).availHeight
    expect(articleWithTitle).toBe(listWithTitle - 16)

    const sigOnlyFooter = computeCardAvailableHeight(
      createDefaultCard({
        template: 'article',
        size: { preset: '3:4' },
        elements: { ...baseEl, showFooter: true, signature: true },
      }),
      true,
      false,
    ).availHeight
    const sigAndFootnote = computeCardAvailableHeight(
      createDefaultCard({
        template: 'article',
        size: { preset: '3:4' },
        elements: {
          ...baseEl,
          showFooter: true,
          signature: true,
          footnote: { footnoteText: 'Custom Footnote' },
        },
      }),
      true,
      false,
    ).availHeight
    expect(sigOnlyFooter - sigAndFootnote).toBe(26)

    const verticalGapsCard = createDefaultCard({
      size: { preset: '3:4' },
      typography: {
        ...DEFAULT_TYPOGRAPHY,
        fontSize: 16,
        lineHeight: 1.75,
        paragraphSpacing: 1.8,
        direction: 'vertical',
      },
      markdown: ['一', '二', '三', '四', '五', '六', '七'].join('\n\n'),
    })
    const vRes = paginateCard(verticalGapsCard)
    expect(
      detectSingleBlockClip(
        verticalGapsCard,
        verticalGapsCard.content.pages[0]!,
        vRes.pages[0]!.blocks,
      ),
    ).toBe(true)

    const tightFirstCard = createDefaultCard({
      title: 'Very Long Cover Heading Title That Occupies Space On Page One',
      size: { preset: '3:4' },
      elements: {
        showTitle: true,
        showFooter: true,
        signature: true,
        timestamp: 'time-date',
        pageNumber: 'fraction',
        qrcode: 'https://deepseek.com',
        imagePosition: 'top',
        imageHeight: 170,
      },
      content: {
        images: [{ id: 'img_1', src: 'data:image/png;base64,iVBORw0KGgo=' }],
        markdown: `## Lead Heading\n\n${'字'.repeat(95)}`,
      },
    })
    const splitOrphan = splitSinglePageIntoPages(
      tightFirstCard,
      tightFirstCard.content.pages[0]!,
      (i) => `p_${i + 1}`,
    )
    expect(splitOrphan.length).toBe(2)
    expect(splitOrphan[0]?.markdown).toBe('')
    expect(splitOrphan[1]?.markdown).toContain('## Lead Heading')
  })

  it('V3-M04: keeps heading(s) together with an immediately following oversized block instead of emitting a heading-only page', () => {
    const oversizedBody = '字'.repeat(420)
    const card = createDefaultCard({
      size: { preset: '3:4' },
      markdown: `短导语。\n\n## Orphaned Heading\n\n${oversizedBody}`,
    })
    const pages = splitSinglePageIntoPages(card, card.content.pages[0]!, (i) => `p_${i + 1}`)
    expect(pages).toHaveLength(2)
    expect(pages[1]?.markdown).toContain('## Orphaned Heading')
    expect(pages[1]?.markdown).toContain(oversizedBody)

    const stackedCard = createDefaultCard({
      size: { preset: '3:4' },
      markdown: `短导语。\n\n## First Heading\n\n### Second Heading\n\n${oversizedBody}`,
    })
    const stackedPages = splitSinglePageIntoPages(
      stackedCard,
      stackedCard.content.pages[0]!,
      (i) => `p_${i + 1}`,
    )
    expect(stackedPages).toHaveLength(2)
    expect(stackedPages[1]?.markdown).toContain('## First Heading')
    expect(stackedPages[1]?.markdown).toContain('### Second Heading')
    expect(stackedPages[1]?.markdown).toContain(oversizedBody)
  })

  it('R-M2: keeps consecutive headings attached to their following non-heading block across budgets', () => {
    const card = createDefaultCard({
      size: { preset: '3:4' },
      markdown: `## H1\n\n### H2\n\n${'字'.repeat(190)}`,
    })
    const pages = splitSinglePageIntoPages(card, card.content.pages[0]!, (i) => `p_${i + 1}`)
    expect(pages).toHaveLength(1)
    for (const pg of pages) {
      const blocks = parseMarkdownBlocks(pg.markdown)
      expect(blocks.length > 0 && blocks.every((b) => b.type === 'heading')).toBe(false)
    }
    expect(pages[0]?.markdown).toContain('## H1')
    expect(pages[0]?.markdown).toContain('### H2')
    expect(pages[0]?.markdown).toContain('字'.repeat(190))

    const withNext = createDefaultCard({
      size: { preset: '3:4' },
      markdown: `## H1\n\n### H2\n\n${'字'.repeat(190)}\n\n下一段正文`,
    })
    const pagesWithNext = splitSinglePageIntoPages(
      withNext,
      withNext.content.pages[0]!,
      (i) => `p_${i + 1}`,
    )
    expect(pagesWithNext).toHaveLength(2)
    for (const pg of pagesWithNext) {
      const blocks = parseMarkdownBlocks(pg.markdown)
      expect(blocks.length > 0 && blocks.every((b) => b.type === 'heading')).toBe(false)
    }
    expect(pagesWithNext[0]?.markdown).toContain('## H1')
    expect(pagesWithNext[0]?.markdown).toContain('### H2')
    expect(pagesWithNext[1]?.markdown).toBe('下一段正文')
  })

  it('Wave B: keeps paginateCard consistent across single-page edits and typography or template changes', () => {
    const base = createDefaultCard({
      title: '多页缓存校准',
      size: { preset: '5:4' },
      content: {
        pages: [
          { id: 'p_1', title: '第一页', markdown: '短第一页正文', images: [] },
          {
            id: 'p_2',
            title: '第二页',
            markdown: Array(12).fill('第二页连续段落。').join('\n\n'),
            images: [],
          },
          { id: 'p_3', title: '第三页', markdown: '第三页结尾段。', images: [] },
        ],
      },
    })

    const initial = paginateCard(base)
    expect(initial.pages).toHaveLength(3)
    const p2StartBefore = initial.pages[1]!.startBlockIndex

    const editedPage1 = updateCardPage(base, 0, (pg) => ({
      ...pg,
      markdown: '第一页新增一段\n\n第一页第二段\n\n第一页第三段',
    }))
    const afterEdit = paginateCard(editedPage1)
    expect(afterEdit.pages[0]!.blocks).toHaveLength(3)
    expect(afterEdit.pages[1]!.startBlockIndex).toBe(p2StartBefore + 2)
    expect(afterEdit.pages[1]!.markdown).toBe(base.content.pages[1]!.markdown)
    expect(afterEdit.pages[2]!.pageNumber).toBe(3)
    expect(afterEdit.pages[2]!.totalPages).toBe(3)

    const shortSingle = createDefaultCard({
      size: { preset: '3:4' },
      typography: { ...DEFAULT_TYPOGRAPHY, fontSize: 14 },
      markdown: '第一句。\n\n第二句。\n\n第三句。\n\n第四句。\n\n第五句。\n\n第六句。',
    })
    expect(paginateCard(shortSingle).overflowDetected).toBe(false)

    const enlarged = {
      ...shortSingle,
      typography: { ...shortSingle.typography, fontSize: 40 },
    }
    expect(paginateCard(enlarged).overflowDetected).toBe(true)

    const cleanRef = paginateCard({
      ...editedPage1,
      typography: { ...editedPage1.typography, fontSize: 28 },
      template: 'list',
    })
    expect(cleanRef.pages).toHaveLength(3)
    expect(cleanRef.pages[0]!.overflowDetected).toBe(
      paginateCard({
        ...editedPage1,
        content: {
          ...editedPage1.content,
          pages: editedPage1.content.pages.map((p) => ({ ...p })),
        },
        typography: { ...editedPage1.typography, fontSize: 28 },
        template: 'list',
      }).pages[0]!.overflowDetected,
    )
  })

  it('Wave 2 (Bug 3c): detects vertical clipping on crowded lists without false-positive on 3-item list or note', () => {
    const verticalCrowdedList = createDefaultCard({
      template: 'list',
      size: { preset: '3:4' },
      title: '竖排多条列表',
      typography: {
        ...DEFAULT_TYPOGRAPHY,
        fontSize: 16,
        lineHeight: 1.75,
        direction: 'vertical',
      },
      markdown: Array.from({ length: 9 }, (_, i) => `${i + 1}. 第 ${i + 1} 项竖排列表内容`).join(
        '\n',
      ),
    })
    const crowdedRes = paginateCard(verticalCrowdedList)
    expect(crowdedRes.overflowDetected).toBe(false)
    expect(crowdedRes.pages[0]?.singleBlockClipped).toBe(true)
    expect(
      detectSingleBlockClip(
        verticalCrowdedList,
        verticalCrowdedList.content.pages[0]!,
        crowdedRes.pages[0]!.blocks,
      ),
    ).toBe(true)

    const verticalThreeList = createDefaultCard({
      template: 'list',
      size: { preset: '3:4' },
      title: '竖排三项清单',
      typography: {
        ...DEFAULT_TYPOGRAPHY,
        fontSize: 16,
        lineHeight: 1.75,
        direction: 'vertical',
      },
      markdown: '1. 第一项要点\n2. 第二项要点\n3. 第三项要点',
    })
    const threeListRes = paginateCard(verticalThreeList)
    expect(threeListRes.overflowDetected).toBe(false)
    expect(threeListRes.pages[0]?.singleBlockClipped).toBe(false)

    const verticalThreeNote = createDefaultCard({
      template: 'note',
      size: { preset: '3:4' },
      title: '竖排三段便签',
      typography: {
        ...DEFAULT_TYPOGRAPHY,
        fontSize: 16,
        lineHeight: 1.75,
        direction: 'vertical',
      },
      markdown: '第一段正文。\n\n第二段正文。\n\n第三段正文。',
    })
    const threeNoteRes = paginateCard(verticalThreeNote)
    expect(threeNoteRes.overflowDetected).toBe(false)
    expect(threeNoteRes.pages[0]?.singleBlockClipped).toBe(false)
  })

  it('Wave 2 (Bug 4): detects 2.35:1 realAvail <= 0 single-block clipping when 40px title, top images, and QR leave no vertical budget', () => {
    const wideTightSingleBlock = createDefaultCard({
      template: 'article',
      size: { preset: '2.35:1' },
      title: '横版超紧标题',
      typography: {
        ...DEFAULT_TYPOGRAPHY,
        fontSize: 40,
        lineHeight: 1.75,
        direction: 'horizontal',
      },
      elements: {
        showTitle: true,
        showFooter: true,
        signature: true,
        qrcode: 'https://deepseek.com',
        imagePosition: 'top',
      },
      content: {
        images: [
          { id: 'img_1', src: 'data:image/png;base64,iVBORw0KGgo=' },
          { id: 'img_2', src: 'data:image/png;base64,iVBORw0KGgo=' },
        ],
        markdown: '单行大字号正文内容。',
      },
    })
    const wideRes = paginateCard(wideTightSingleBlock)
    expect(wideRes.overflowDetected).toBe(false)
    expect(wideRes.pages[0]?.singleBlockClipped).toBe(true)
    expect(
      detectSingleBlockClip(
        wideTightSingleBlock,
        wideTightSingleBlock.content.pages[0]!,
        wideRes.pages[0]!.blocks,
      ),
    ).toBe(true)
  })

  it('Wave 3 (M1): splits two short paragraphs when 0 <= rawAvailHeight < 64 and realAvail < used <= 64', () => {
    const tightBudgetCard = createDefaultCard({
      template: 'article',
      size: { preset: '2.35:1' },
      title: '短标题',
      typography: {
        ...DEFAULT_TYPOGRAPHY,
        fontSize: 14,
        lineHeight: 1.4,
        paragraphSpacing: 0.5,
        direction: 'horizontal',
      },
      elements: {
        showTitle: true,
        showFooter: true,
        signature: true,
        timestamp: 'off',
        pageNumber: 'off',
        qrcode: 'https://deepseek.com',
        imagePosition: 'top',
        imageHeight: 60,
      },
      content: {
        images: [{ id: 'img_1', src: 'data:image/png;base64,iVBORw0KGgo=' }],
        markdown: '第一段。\n\n第二段。',
      },
    })
    const before = paginateCard(tightBudgetCard)
    expect(before.overflowDetected).toBe(true)

    const splitPages = splitSinglePageIntoPages(
      tightBudgetCard,
      tightBudgetCard.content.pages[0]!,
      (i) => `p_${i + 1}`,
    )
    expect(splitPages.length).toBeGreaterThanOrEqual(2)

    const after = paginateCard({
      ...tightBudgetCard,
      content: { ...tightBudgetCard.content, pages: [...splitPages] },
    })
    expect(after.overflowDetected).toBe(false)
  })

  it('V-02: keeps vertical quote and list blocks unclipped on V6-25 while clipping long vertical prose', () => {
    const v625Card = createDefaultCard({
      template: 'article',
      size: { preset: '3:4' },
      title: '竖排古韵',
      typography: {
        ...DEFAULT_TYPOGRAPHY,
        fontSize: 18,
        lineHeight: 1.75,
        paragraphSpacing: 0.8,
        direction: 'vertical',
      },
      markdown: '> 青灯读卷，纸墨留香。\n\n1. 竖排列表第一条\n2. 竖排列表第二条',
    })
    const v625Res = paginateCard(v625Card)
    expect(v625Res.pages[0]?.singleBlockClipped).toBe(false)

    const crowdedVerticalPara = createDefaultCard({
      template: 'article',
      size: { preset: '3:4' },
      title: '竖排折行溢出',
      typography: {
        ...DEFAULT_TYPOGRAPHY,
        fontSize: 18,
        lineHeight: 1.75,
        paragraphSpacing: 0.8,
        direction: 'vertical',
      },
      markdown: '竖排正文测试溢出，'.repeat(30),
    })
    expect(paginateCard(crowdedVerticalPara).pages[0]?.singleBlockClipped).toBe(true)
  })

  it('C-02: enforces 520px vertical body cap in auto-height mode for CJK text', () => {
    const vertAutoTypo = {
      ...DEFAULT_TYPOGRAPHY,
      fontSize: 16,
      lineHeight: 1.75,
      direction: 'vertical' as const,
    }
    const longCjkAuto = createDefaultCard({
      template: 'article',
      size: { preset: 'auto' },
      title: '竖排长图正文',
      typography: vertAutoTypo,
      markdown: '竖排长图溢出实测，'.repeat(40),
    })
    expect(paginateCard(longCjkAuto).pages[0]?.singleBlockClipped).toBe(true)

    const shortAuto = createDefaultCard({
      template: 'article',
      size: { preset: 'auto' },
      title: '竖排长图短句',
      typography: vertAutoTypo,
      markdown: '短句竖排测试。',
    })
    expect(paginateCard(shortAuto).pages[0]?.singleBlockClipped).toBe(false)
  })

  it('N-02: reserves 14px note header on page 1 when totalPages > 1 and invalidates cache on page count changes', () => {
    const body = `${'字'.repeat(18 * 12)}\n\n${'字'.repeat(18)}`
    const onePageNote = createDefaultCard({
      template: 'note',
      size: { preset: '3:4' },
      elements: {
        showTitle: false,
        showFooter: false,
        signature: false,
        timestamp: 'off',
        pageNumber: 'fraction',
        qrcode: null,
      },
      typography: {
        ...DEFAULT_TYPOGRAPHY,
        fontSize: 16,
        lineHeight: 1.65,
        letterSpacing: 0,
        direction: 'horizontal',
      },
      markdown: body,
    })

    const singleRes = paginateCard(onePageNote)
    expect(singleRes.pages).toHaveLength(1)
    expect(singleRes.pages[0]?.overflowDetected).toBe(false)
    expect(singleRes.pages[0]?.singleBlockClipped).toBe(false)

    const { card: twoPageNote } = insertCardPage(onePageNote, 1, {
      title: '',
      markdown: '第二页',
    })
    expect(twoPageNote.content.pages[0]).toBe(onePageNote.content.pages[0])

    const twoRes = paginateCard(twoPageNote)
    expect(twoRes.pages).toHaveLength(2)
    expect(twoRes.pages[0]?.overflowDetected).toBe(true)

    const { card: backToOne } = deleteCardPage(twoPageNote, 1)
    expect(backToOne.content.pages[0]).toBe(onePageNote.content.pages[0])
    expect(paginateCard(backToOne).pages[0]?.overflowDetected).toBe(false)

    const p1Blocks = parseMarkdownBlocks(body)
    expect(detectPageOverflow(twoPageNote, twoPageNote.content.pages[0]!, p1Blocks, 1)).toBe(true)
    expect(detectPageOverflow(twoPageNote, twoPageNote.content.pages[0]!, p1Blocks, 1, 1)).toBe(
      false,
    )

    const twoPageNoNum = {
      ...twoPageNote,
      elements: { ...twoPageNote.elements, pageNumber: 'off' as const },
    }
    expect(paginateCard(twoPageNoNum).pages[0]?.overflowDetected).toBe(false)

    const articleOne = { ...onePageNote, template: 'article' as const }
    const articleTwo = { ...twoPageNote, template: 'article' as const }
    expect(computeCardAvailableHeight(articleOne, false, false)).toEqual(
      computeCardAvailableHeight(articleTwo, false, false),
    )
    expect(paginateCard(articleOne).pages[0]?.overflowDetected).toBe(
      paginateCard(articleTwo).pages[0]?.overflowDetected,
    )
  })

  it('N-02 follow-up: budgets split pages with multi-page note header while keeping fitting 1-page notes unsplit', () => {
    const p1 = '字'.repeat(19)
    const p2 = '第二段'
    const p3 = '字'.repeat(19)
    const p4 = '第四段'
    const noteElements = {
      showTitle: false,
      showFooter: false,
      signature: false,
      timestamp: 'off' as const,
      pageNumber: 'fraction' as const,
      qrcode: null,
    }
    const noteTypography = {
      ...DEFAULT_TYPOGRAPHY,
      fontSize: 16,
      lineHeight: 1.6,
      letterSpacing: 0,
      direction: 'horizontal' as const,
    }

    const fittingNote = createDefaultCard({
      template: 'note',
      size: { preset: '5:4' },
      elements: noteElements,
      typography: noteTypography,
      markdown: `${p1}\n\n${p2}\n\n${p3}`,
    })
    expect(paginateCard(fittingNote).pages[0]?.overflowDetected).toBe(false)
    expect(splitCardPageOnOverflow(fittingNote, 0).addedCount).toBe(0)

    const overflowNote = createDefaultCard({
      template: 'note',
      size: { preset: '5:4' },
      elements: noteElements,
      typography: noteTypography,
      markdown: `${p1}\n\n${p2}\n\n${p3}\n\n${p4}`,
    })
    expect(paginateCard(overflowNote).pages[0]?.overflowDetected).toBe(true)

    const { card: splitOnce, addedCount } = splitCardPageOnOverflow(overflowNote, 0)
    expect(addedCount).toBe(1)
    expect(splitOnce.content.pages).toHaveLength(2)
    const postSplit = paginateCard(splitOnce)
    expect(postSplit.overflowDetected).toBe(false)
    expect(postSplit.pages.every((pg) => !pg.overflowDetected)).toBe(true)
    expect(splitCardPageOnOverflow(splitOnce, 0).addedCount).toBe(0)

    const noPageNumNote = createDefaultCard({
      template: 'note',
      size: { preset: '5:4' },
      elements: { ...noteElements, pageNumber: 'off' },
      typography: noteTypography,
      markdown: `${p1}\n\n${p2}\n\n${p3}\n\n${p4}`,
    })
    const { card: noNumSplit } = splitCardPageOnOverflow(noPageNumNote, 0)
    expect(noNumSplit.content.pages[0]?.markdown).toBe(`${p1}\n\n${p2}\n\n${p3}`)
    expect(paginateCard(noNumSplit).overflowDetected).toBe(false)

    const articleOverflow = createDefaultCard({
      template: 'article',
      size: { preset: '5:4' },
      elements: noteElements,
      typography: noteTypography,
      markdown: `${p1}\n\n${p2}\n\n${p3}\n\n${p4}`,
    })
    const { card: articleSplit } = splitCardPageOnOverflow(articleOverflow, 0)
    expect(paginateCard(articleSplit).overflowDetected).toBe(false)

    const fiveParas = Array.from({ length: 5 }, (_, i) => `第 ${i + 1} 条便笺内容`).join('\n\n')
    const fittingParaNote = createDefaultCard({
      template: 'note',
      size: { preset: '1:1' },
      overrides: { padding: 'compact' },
      elements: {
        showTitle: false,
        showFooter: true,
        signature: false,
        timestamp: 'off',
        pageNumber: 'fraction',
        qrcode: null,
      },
      typography: noteTypography,
      markdown: fiveParas,
    })
    expect(paginateCard(fittingParaNote).pages[0]?.overflowDetected).toBe(false)
    expect(splitCardPageOnOverflow(fittingParaNote, 0).addedCount).toBe(0)

    const titledParaNote = createDefaultCard({
      template: 'note',
      size: { preset: '1:1' },
      overrides: { padding: 'compact' },
      title: '便笺标题',
      elements: {
        showTitle: true,
        showFooter: true,
        signature: false,
        timestamp: 'off',
        pageNumber: 'fraction',
        qrcode: null,
      },
      typography: noteTypography,
      markdown: fiveParas,
    })
    expect(paginateCard(titledParaNote).pages[0]?.overflowDetected).toBe(true)
    const { card: splitParaNote, addedCount: paraAdded } = splitCardPageOnOverflow(
      titledParaNote,
      0,
    )
    expect(paraAdded).toBe(1)
    expect(paginateCard(splitParaNote).overflowDetected).toBe(false)
  })
})
