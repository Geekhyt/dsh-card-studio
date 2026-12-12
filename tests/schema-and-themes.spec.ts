import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  API_ROUTES,
  appendWorkspaceQuery,
  CARD_LOGICAL_WIDTH,
  CARD_WIDE_LOGICAL_WIDTH,
  CUSTOM_SIZE_MAX_PX,
  CUSTOM_SIZE_MIN_PX,
  CUSTOM_SIZE_SUGGESTIONS,
  clampCustomPx,
  computeStageFitScale,
  resolveCardCanvas,
  resolveExportDimensions,
  SIZE_PRESETS,
  sanitizeFileNameBase,
  sliceCodePoints,
} from '../src/shared/constants.ts'
import { FONT_PAIRINGS, ROLE_FONT_CHOICES, resolveFontStacks } from '../src/shared/fonts.ts'
import { MESSAGES, toTraditional } from '../src/shared/i18n.ts'
import { reorderItems, resolveImageGridLayout } from '../src/shared/image-layout.ts'
import { paginateCard, resolveCardMetrics } from '../src/shared/paginator.ts'
import {
  createDefaultCard,
  DEFAULT_BRAND,
  DEFAULT_SETTINGS,
  isAvatarShape,
  isTemplateId,
  localizeBrandDefaults,
  MAX_CARD_PAGES,
  migrateCardDocument,
  normalizeCardId,
  normalizeHexColor,
  normalizeTimestampFormat,
  pushRecentColor,
  resolveCardFootnote,
  sanitizeRecentColors,
  validateThemeJson,
} from '../src/shared/schema.ts'
import { normalizeLocale } from '../src/shared/shell-meta.ts'
import { TEMPLATES } from '../src/shared/templates.ts'
import {
  BUILTIN_THEMES,
  buildCustomGradientTheme,
  buildMeshGradientCss,
  contrastRatio,
  GUOSE_THEMES,
  HIGHLIGHT_PRESETS,
  inferToneFromBackground,
  inferToneFromColor,
  MOSE_THEMES,
  midpointHex,
  NIHONG_THEMES,
  parseHexRgb,
  relativeLuminance,
  resolveCardPalette,
  resolveHighlightStyle,
  resolveThemeById,
  TIANGUANG_THEMES,
  ZHIGAN_THEMES,
} from '../src/shared/themes.ts'

describe('schema and 48 built-in themes', () => {
  it('ships all 48 built-in themes across 5 series', () => {
    expect(TIANGUANG_THEMES).toHaveLength(12)
    expect(NIHONG_THEMES).toHaveLength(10)
    expect(MOSE_THEMES).toHaveLength(8)
    expect(GUOSE_THEMES).toHaveLength(12)
    expect(ZHIGAN_THEMES).toHaveLength(6)
    expect(BUILTIN_THEMES).toHaveLength(48)
    const ids = new Set(BUILTIN_THEMES.map((t) => t.id))
    expect(ids.size).toBe(48)
  })

  it('maintains WCAG >= 4.5:1 body contrast across all 48 themes on solid surface', () => {
    for (const theme of BUILTIN_THEMES) {
      const palette = resolveCardPalette(theme, 'solid')
      const ratio = contrastRatio(palette.ink, palette.paperBg)
      expect(ratio, `${theme.id} contrast`).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('produces deterministic mesh gradients per seed', () => {
    const a = buildMeshGradientCss(['#FAD9C4', '#F3C6E8', '#CFE0FB'], 42)
    const b = buildMeshGradientCss(['#FAD9C4', '#F3C6E8', '#CFE0FB'], 42)
    const c = buildMeshGradientCss(['#FAD9C4', '#F3C6E8', '#CFE0FB'], 99)
    expect(a).toBe(b)
    expect(a).not.toBe(c)
  })

  it('validates theme JSON with field-level diagnostics', () => {
    const valid = validateThemeJson(TIANGUANG_THEMES[0])
    expect(valid.ok).toBe(true)
    expect(valid.errors).toHaveLength(0)

    const invalid = validateThemeJson({
      schema: 2,
      id: 'bad id!',
      name: {},
      tone: 'neon',
      ink: 'red',
      accent: 'blue',
      surface: { fill: 'white', opacity: 2 },
      background: { type: 'linear', stops: ['#fff'] },
    })
    expect(invalid.ok).toBe(false)
    expect(invalid.errors.some((e) => e.includes('schema:'))).toBe(true)
    expect(invalid.errors.some((e) => e.includes('id:'))).toBe(true)
    expect(invalid.errors.some((e) => e.includes('name.zh-CN:'))).toBe(true)
    expect(invalid.errors.some((e) => e.includes('tone:'))).toBe(true)
    expect(invalid.errors.some((e) => e.includes('surface.opacity:'))).toBe(true)
    expect(invalid.errors.some((e) => e.includes('background.stops:'))).toBe(true)
  })

  it('migrates partial legacy cards safely into schema v1', () => {
    const legacy = {
      id: 'c_legacy_1',
      title: '旧卡片',
      markdown: '第一段正文',
      size: '1:1',
      typography: { fontSize: 99, align: 'center' },
      elements: { timestamp: false, cornerMark: '个人角标' },
    }
    const migrated = migrateCardDocument(legacy)
    expect(migrated).not.toBeNull()
    expect(migrated!.schema).toBe(1)
    expect(migrated!.size.preset).toBe('1:1')
    expect(migrated!.typography.fontSize).toBe(40)
    expect(migrated!.elements.timestamp).toBe('off')
    expect(migrated!.elements.cornerMark?.text).toBe('个人角标')
    expect(migrated!.content.markdown).toBe('第一段正文')

    const def = createDefaultCard({ markdown: 'Hello' })
    expect(def.schema).toBe(1)
    expect(def.content.markdown).toBe('Hello')

    const legacyLink = migrateCardDocument({
      id: 'c_legacy_link_1',
      kind: 'link',
      template: 'link',
      title: '旧版链接卡片',
      content: { markdown: '保留原有正文摘要' },
      elements: { qrcode: 'https://example.com/post' },
      source: {
        type: 'link',
        url: 'https://example.com/post',
        platform: 'generic',
        siteName: 'example.com',
        fetchedAt: '2026-01-01T00:00:00.000Z',
      },
    })
    expect(legacyLink).not.toBeNull()
    expect(legacyLink!.kind).toBe('custom')
    expect(legacyLink!.template).toBe('article')
    expect(legacyLink!.source).toEqual({ type: 'manual' })
    expect(legacyLink!.title).toBe('旧版链接卡片')
    expect(legacyLink!.content.markdown).toBe('保留原有正文摘要')
    expect(legacyLink!.elements.qrcode).toBe('https://example.com/post')
    expect(JSON.parse(JSON.stringify(legacyLink))).toStrictEqual(legacyLink)

    const legacyChat = migrateCardDocument({
      id: 'c_legacy_chat_1',
      kind: 'chat',
      template: 'quote',
      title: '旧版对话卡片',
      content: { markdown: '保留原有内容' },
      source: { type: 'session', sessionId: 'sess_1', messageId: 'msg_1' },
    })
    expect(legacyChat).not.toBeNull()
    expect(legacyChat!.kind).toBe('custom')
    expect(legacyChat!.template).toBe('quote')
    expect(legacyChat!.source).toEqual({ type: 'manual' })
    expect(legacyChat!.content.markdown).toBe('保留原有内容')
    expect(JSON.parse(JSON.stringify(legacyChat))).toStrictEqual(legacyChat)

    expect(TEMPLATES.map((t) => t.id)).toEqual([
      'note',
      'quote',
      'article',
      'qa',
      'list',
      'cover',
      'post',
    ])
    const legacyCodeAndDeadFields = migrateCardDocument({
      schema: 1,
      id: 'c_legacy_code',
      title: 'Legacy Code Card',
      template: 'code',
      templateLocked: true,
      typography: { fontPair: 'wenkai', latinFontOverride: 'inter' },
      content: { markdown: 'Legacy note paragraph.\n\nSecond paragraph.', pageBreaks: ['auto'] },
    })
    expect(legacyCodeAndDeadFields).not.toBeNull()
    expect(legacyCodeAndDeadFields!.template).toBe('article')
    expect(legacyCodeAndDeadFields!.content.markdown).toBe(
      'Legacy note paragraph.\n\nSecond paragraph.',
    )
    expect('templateLocked' in legacyCodeAndDeadFields!).toBe(false)
    expect('pageBreaks' in legacyCodeAndDeadFields!.content).toBe(false)
    expect('latinFontOverride' in legacyCodeAndDeadFields!.typography).toBe(false)
    expect(JSON.parse(JSON.stringify(legacyCodeAndDeadFields))).toStrictEqual(
      legacyCodeAndDeadFields,
    )
  })

  it('resolves and migrates per-card custom footnotes losslessly', () => {
    const raw = {
      id: 'c_fn_1',
      title: '脚注测试',
      content: { markdown: '正文内容' },
      elements: {
        signature: true,
        footnote: {
          author: '林微因',
          handle: '@lin-notes',
          footnoteText: '每周一更新 · 原创手记',
          qrLabel: '扫码订阅专栏',
          avatarMode: 'emoji',
          avatarEmoji: '🌿',
          avatarShape: 'rounded',
        },
      },
    }
    const migrated = migrateCardDocument(raw)
    expect(migrated).not.toBeNull()
    expect(JSON.parse(JSON.stringify(migrated))).toEqual(migrated)

    const resolved = resolveCardFootnote(migrated!, DEFAULT_BRAND, '扫码查看')
    expect(resolved.author).toBe('林微因')
    expect(resolved.handle).toBe('@lin-notes')
    expect(resolved.footnoteText).toBe('每周一更新 · 原创手记')
    expect(resolved.qrLabel).toBe('扫码订阅专栏')
    expect(resolved.avatarMode).toBe('emoji')
    expect(resolved.avatarEmoji).toBe('🌿')
    expect(resolved.avatarShape).toBe('rounded')
    expect(resolved.accentColor).toBe(DEFAULT_BRAND.accentColor)

    const fallbackCard = createDefaultCard({ markdown: '默认继承' })
    const fallbackResolved = resolveCardFootnote(fallbackCard, DEFAULT_BRAND, '扫码查看')
    expect(fallbackResolved.author).toBe(DEFAULT_BRAND.author)
    expect(fallbackResolved.avatarMode).toBe('text')
    expect(fallbackResolved.avatarText).toBe(DEFAULT_BRAND.avatarText)
    expect(fallbackResolved.qrLabel).toBe('扫码查看')
  })

  it('migrates legacy iso timestamp, sanitizes timestampText losslessly, and accepts square avatar and post template', () => {
    expect(normalizeTimestampFormat('iso')).toBe('date')
    expect(normalizeTimestampFormat(false)).toBe('off')
    expect(normalizeTimestampFormat('locale-date')).toBe('locale-date')
    expect(normalizeTimestampFormat('unknown', 'lunar')).toBe('lunar')
    expect(isAvatarShape('square')).toBe(true)
    expect(isAvatarShape('star')).toBe(false)
    expect(isTemplateId('post')).toBe(true)

    const longText = 'X'.repeat(80)
    const migrated = migrateCardDocument({
      id: 'c_v2_1',
      template: 'post',
      title: '动态卡片',
      content: { markdown: '内容' },
      elements: {
        timestamp: 'iso',
        timestampText: longText,
        footnote: { avatarShape: 'square' },
      },
    })
    expect(migrated).not.toBeNull()
    expect(migrated!.template).toBe('post')
    expect(migrated!.elements.timestamp).toBe('date')
    expect(migrated!.elements.timestampText).toBe('X'.repeat(64))
    expect(migrated!.elements.footnote?.avatarShape).toBe('square')
    expect(JSON.parse(JSON.stringify(migrated))).toStrictEqual(migrated)

    const unlocked = migrateCardDocument({
      id: 'c_v2_2',
      content: { markdown: '未锁定日期' },
      elements: { timestamp: 'locale-date', timestampText: 123 },
    })
    expect(unlocked).not.toBeNull()
    expect(unlocked!.elements.timestamp).toBe('locale-date')
    expect('timestampText' in unlocked!.elements).toBe(false)
    expect(JSON.parse(JSON.stringify(unlocked))).toStrictEqual(unlocked)

    const emptyLocked = migrateCardDocument({
      id: 'c_v2_3',
      content: { markdown: '清空输入仍锁定' },
      elements: { timestamp: 'date', timestampText: '' },
    })
    expect(emptyLocked!.elements.timestampText).toBe('')
    expect(JSON.parse(JSON.stringify(emptyLocked))).toStrictEqual(emptyLocked)

    const fromDefault = createDefaultCard({ timestamp: 'lunar', markdown: '默认农历' })
    expect(fromDefault.elements.timestamp).toBe('lunar')
    expect('timestampText' in fromDefault.elements).toBe(false)
    expect(JSON.parse(JSON.stringify(fromDefault))).toStrictEqual(fromDefault)
  })

  it('resolves all 8 built-in sizes, wide 600px adaptation, custom clamping, and exact export dimensions', () => {
    expect(SIZE_PRESETS).toHaveLength(8)
    expect(SIZE_PRESETS.filter((s) => s.tier === 'core').map((s) => s.id)).toEqual([
      '3:4',
      '1:1',
      '9:16',
      '16:9',
      'auto',
    ])
    expect(SIZE_PRESETS.filter((s) => s.tier === 'social').map((s) => s.id)).toEqual([
      '2.35:1',
      '4:5',
      '5:4',
    ])
    expect(CUSTOM_SIZE_SUGGESTIONS).toHaveLength(4)

    expect(clampCustomPx(100, 1080)).toBe(CUSTOM_SIZE_MIN_PX)
    expect(clampCustomPx(9999, 1080)).toBe(CUSTOM_SIZE_MAX_PX)
    expect(clampCustomPx(1234.6, 1080)).toBe(1235)
    expect(clampCustomPx(Number.NaN, 1080)).toBe(1080)
    expect(clampCustomPx('', 1440)).toBe(1440)

    const c34 = resolveCardCanvas({ preset: '3:4' })
    expect(c34).toEqual({
      preset: '3:4',
      logicalWidth: CARD_LOGICAL_WIDTH,
      logicalHeight: 480,
      targetWidth: 1080,
      targetHeight: 1440,
      isWide: false,
      isAuto: false,
      shortLabel: '3:4',
    })
    expect(resolveExportDimensions(c34, 3)).toEqual({ width: 1080, height: 1440 })
    expect(resolveExportDimensions(c34, 1)).toEqual({ width: 360, height: 480 })

    const c169 = resolveCardCanvas({ preset: '16:9' })
    expect(c169.logicalWidth).toBe(CARD_WIDE_LOGICAL_WIDTH)
    expect(c169.logicalHeight).toBe(338)
    expect(c169.isWide).toBe(true)
    expect(resolveExportDimensions(c169, 3)).toEqual({ width: 1920, height: 1080 })
    expect(resolveExportDimensions(c169, 2)).toEqual({ width: 1280, height: 720 })

    const c235 = resolveCardCanvas({ preset: '2.35:1' })
    expect(c235.logicalWidth).toBe(CARD_WIDE_LOGICAL_WIDTH)
    expect(c235.logicalHeight).toBe(255)
    expect(c235.isWide).toBe(true)
    expect(resolveExportDimensions(c235, 3)).toEqual({ width: 1800, height: 766 })

    const c54 = resolveCardCanvas({ preset: '5:4' })
    expect(c54.logicalWidth).toBe(CARD_LOGICAL_WIDTH)
    expect(c54.logicalHeight).toBe(288)
    expect(c54.isWide).toBe(false)
    expect(c54.shortLabel).toBe('5:4')
    expect(resolveExportDimensions(c54, 3)).toEqual({ width: 1040, height: 832 })

    const cAuto = resolveCardCanvas({ preset: 'auto' })
    expect(cAuto.isAuto).toBe(true)
    expect(cAuto.logicalHeight).toBeNull()
    expect(resolveExportDimensions(cAuto, 3)).toEqual({ width: 1080, height: null })

    const cCustomPortrait = resolveCardCanvas({
      preset: 'custom',
      customWidth: 1240,
      customHeight: 1754,
    })
    expect(cCustomPortrait.logicalWidth).toBe(CARD_LOGICAL_WIDTH)
    expect(cCustomPortrait.logicalHeight).toBe(509)
    expect(cCustomPortrait.isWide).toBe(false)
    expect(cCustomPortrait.shortLabel).toBe('1240×1754')
    expect(resolveExportDimensions(cCustomPortrait, 1)).toEqual({ width: 1240, height: 1754 })
    expect(resolveExportDimensions(cCustomPortrait, 3)).toEqual({ width: 1240, height: 1754 })

    const cCustomWide = resolveCardCanvas({
      preset: 'custom',
      customWidth: 1800,
      customHeight: 1000,
    })
    expect(cCustomWide.logicalWidth).toBe(CARD_WIDE_LOGICAL_WIDTH)
    expect(cCustomWide.logicalHeight).toBe(333)
    expect(cCustomWide.isWide).toBe(true)
    expect(resolveExportDimensions(cCustomWide, 2)).toEqual({ width: 1800, height: 1000 })
  })

  it('migrates built-in 5:4 and custom card sizes losslessly without undefined properties', () => {
    const m54 = migrateCardDocument({
      id: 'c_mini_54',
      size: { preset: '5:4', customWidth: 999 },
      content: { markdown: '小程序封面' },
    })
    expect(m54).not.toBeNull()
    expect(m54!.size).toEqual({ preset: '5:4' })
    expect('customWidth' in m54!.size).toBe(false)
    expect('customHeight' in m54!.size).toBe(false)
    expect(JSON.parse(JSON.stringify(m54))).toStrictEqual(m54)

    const mCustom = migrateCardDocument({
      id: 'c_custom_clamped',
      size: { preset: 'custom', customWidth: 120, customHeight: 9999 },
      content: { markdown: '自定义尺寸' },
    })
    expect(mCustom).not.toBeNull()
    expect(mCustom!.size).toEqual({
      preset: 'custom',
      customWidth: CUSTOM_SIZE_MIN_PX,
      customHeight: CUSTOM_SIZE_MAX_PX,
    })
    expect(JSON.parse(JSON.stringify(mCustom))).toStrictEqual(mCustom)
  })

  it('ships 100% SIL OFL 1.1 native-SC fonts with zero proprietary OS or disputed font stacks and migrates legacy role aliases', () => {
    const forbiddenPattern =
      /(?<!Zhuque )FangSong|STFangsong|PingFang|Songti SC|Kaiti SC|STKaiti|STSong|Hiragino|LXGW Neo ZhiSong|ZCOOL QingKe HuangYou|ZCOOL XiaoWei|Ma Shan Zheng|Cactus Classical Serif|Chiron Sung HK/i

    expect(FONT_PAIRINGS).toHaveLength(8)
    for (const pair of FONT_PAIRINGS) {
      expect(pair.license, `${pair.id} license`).toBe('SIL OFL 1.1')
      expect(pair.googleFontQuery.trim().length, `${pair.id} query`).toBeGreaterThan(0)
      expect(pair.googleFontQuery, `${pair.id} no TC WenKai`).not.toContain('LXGW+WenKai+TC')
      expect(pair.titleFamily, `${pair.id} titleFamily`).not.toMatch(forbiddenPattern)
      expect(pair.bodyFamily, `${pair.id} bodyFamily`).not.toMatch(forbiddenPattern)
      expect(pair.titleFamily, `${pair.id} no TC family`).not.toContain('LXGW WenKai TC')
      expect(pair.bodyFamily, `${pair.id} no TC family`).not.toContain('LXGW WenKai TC')
    }

    const expectedWenkaiUrls = [
      'https://cdn.jsdelivr.net/npm/lxgw-wenkai-webfont@1.7.0/lxgwwenkai-regular.css',
      'https://cdn.jsdelivr.net/npm/lxgw-wenkai-webfont@1.7.0/lxgwwenkai-bold.css',
    ]
    const expectedDeyiUrls = [
      'https://cdn.jsdelivr.net/npm/@chinese-fonts/dyh@3.0.0/dist/SmileySans-Oblique/result.css',
    ]
    const expectedFangsongUrls = [
      'https://cdn.jsdelivr.net/npm/@chinese-fonts/zqfs@3.0.0/dist/ZhuqueFangsong-Regular/result.css',
    ]
    const expectedChillUrls = [
      'https://cdn.jsdelivr.net/npm/@chinese-fonts/hcqyt@2.0.0/dist/ChillRoundFRegular/result.css',
      'https://cdn.jsdelivr.net/npm/@chinese-fonts/hcqyt@2.0.0/dist/ChillRoundFBold/result.css',
    ]
    const expectedYozaiUrls = [
      'https://cdn.jsdelivr.net/npm/@chinese-fonts/yozai@3.0.0/dist/Yozai-Regular/result.css',
      'https://cdn.jsdelivr.net/npm/@chinese-fonts/yozai@3.0.0/dist/Yozai-Bold/result.css',
    ]

    const pairById = (id: string) => FONT_PAIRINGS.find((p) => p.id === id)
    const roleById = (id: string) => ROLE_FONT_CHOICES.find((c) => c.id === id)

    expect(pairById('wenkai')?.stylesheetUrls).toEqual(expectedWenkaiUrls)
    expect(roleById('wenkai')?.stylesheetUrls).toEqual(expectedWenkaiUrls)
    expect(pairById('deyi')?.stylesheetUrls).toEqual(expectedDeyiUrls)
    expect(roleById('smiley-sans')?.stylesheetUrls).toEqual(expectedDeyiUrls)
    expect(pairById('fangsong')?.stylesheetUrls).toEqual(expectedFangsongUrls)
    expect(roleById('zhuque-fangsong')?.stylesheetUrls).toEqual(expectedFangsongUrls)
    expect(pairById('xinzhisong')?.stylesheetUrls).toEqual(expectedChillUrls)
    expect(roleById('chill-round')?.stylesheetUrls).toEqual([expectedChillUrls[0]])
    expect(pairById('xiaowei')?.googleFontQuery).toContain('LXGW+Marker+Gothic')
    expect(pairById('kaishu')?.stylesheetUrls).toEqual(expectedYozaiUrls)
    expect(roleById('yozai')?.stylesheetUrls).toEqual(expectedYozaiUrls)

    expect(ROLE_FONT_CHOICES).toHaveLength(10)
    for (const choice of ROLE_FONT_CHOICES) {
      expect(choice.license, `${choice.id} license`).toBe('SIL OFL 1.1')
      expect((choice.googleFontQuery ?? '').trim().length, `${choice.id} query`).toBeGreaterThan(0)
      expect(choice.googleFontQuery ?? '', `${choice.id} no TC WenKai`).not.toContain(
        'LXGW+WenKai+TC',
      )
      expect(choice.css, `${choice.id} css`).not.toMatch(forbiddenPattern)
      expect(choice.css, `${choice.id} no TC family`).not.toContain('LXGW WenKai TC')
    }

    const legacyResolved = resolveFontStacks('wenkai', {
      title: 'system-sans',
      body: 'system-serif',
    })
    expect(legacyResolved.title).toContain('Noto Sans SC')
    expect(legacyResolved.body).toContain('Noto Serif SC')
    expect(legacyResolved.title).not.toMatch(forbiddenPattern)
    expect(legacyResolved.body).not.toMatch(forbiddenPattern)
    const legacyKai = resolveFontStacks('wenkai', { body: 'system-kai' })
    expect(legacyKai.body).toContain("'LXGW WenKai'")
    expect(legacyKai.body).not.toContain('LXGW WenKai TC')
    expect(legacyKai.body).not.toMatch(forbiddenPattern)

    expect(resolveFontStacks('wenkai', { title: 'qingke' }).title).toContain('Smiley Sans Oblique')
    expect(resolveFontStacks('wenkai', { title: 'cactus-serif' }).title).toContain(
      'Zhuque Fangsong',
    )
    expect(resolveFontStacks('wenkai', { title: 'chiron-sung' }).title).toContain('Noto Serif SC')
    expect(resolveFontStacks('wenkai', { title: 'xiaowei' }).title).toContain('LXGW Marker Gothic')
    expect(resolveFontStacks('wenkai', { title: 'mashanzheng' }).title).toContain('Yozai')
  })

  it('computes inline image grid layout, reorders items, and migrates image format fields losslessly', () => {
    const base = createDefaultCard({ markdown: '插图测试' })
    const single169 = resolveImageGridLayout(
      { ...base.elements, imageAspect: '16:9', imageScale: 80, imageFit: 'contain' },
      1,
      300,
    )
    expect(single169.cols).toBe(1)
    expect(single169.scalePct).toBe(80)
    expect(single169.fit).toBe('contain')
    expect(single169.itemHeight).toBe(Math.round(240 * (9 / 16)))

    const customHeight = resolveImageGridLayout(
      { ...base.elements, imageCols: 2, imageHeight: 220, imageGap: 'spacious' },
      3,
      300,
    )
    expect(customHeight.cols).toBe(2)
    expect(customHeight.rows).toBe(2)
    expect(customHeight.itemHeight).toBe(220)
    expect(customHeight.totalHeight).toBe(220 * 2 + 10)

    expect(reorderItems(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a'])
    expect(reorderItems(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b'])
    expect(reorderItems(['a', 'b'], 1, 1)).toEqual(['a', 'b'])

    const migrated = migrateCardDocument({
      id: 'c_img_fmt',
      content: {
        markdown: '带插图正文',
        images: [
          { id: 'i1', src: 'data:image/png;base64,AAAA', alt: 'one', posX: 150, posY: -10 },
          { id: 'i2', src: 'data:image/png;base64,BBBB', posX: 25, posY: 75 },
        ],
      },
      elements: {
        imagePosition: 'top',
        imageFit: 'contain',
        imageAspect: '16:9',
        imageCols: 2,
        imageScale: 75,
        imageHeight: 180,
      },
    })
    expect(migrated).not.toBeNull()
    expect(migrated!.content.images[0]?.posX).toBe(100)
    expect(migrated!.content.images[0]?.posY).toBe(0)
    expect(migrated!.content.images[1]?.posX).toBe(25)
    expect(migrated!.content.images[1]?.posY).toBe(75)
    expect(migrated!.elements.imagePosition).toBe('top')
    expect(migrated!.elements.imageFit).toBe('contain')
    expect(migrated!.elements.imageAspect).toBe('16:9')
    expect(migrated!.elements.imageCols).toBe(2)
    expect(migrated!.elements.imageScale).toBe(75)
    expect(migrated!.elements.imageHeight).toBe(180)
    expect(JSON.parse(JSON.stringify(migrated))).toStrictEqual(migrated)
  })

  it('normalizes, deduplicates, and caps recent custom solid colors at 6 entries', () => {
    expect(normalizeHexColor(' #a1b2c3 ')).toBe('#A1B2C3')
    expect(normalizeHexColor('#abc')).toBe('#AABBCC')
    expect(normalizeHexColor(' #0f8 ')).toBe('#00FF88')
    expect(normalizeHexColor('#12')).toBeNull()
    expect(normalizeHexColor('rgb(0,0,0)')).toBeNull()
    expect(
      sanitizeRecentColors([
        '#ff00aa',
        'bad',
        '#FF00AA',
        '#112233',
        '#445566',
        '#778899',
        '#abcdef',
        '#123456',
        '#654321',
      ]),
    ).toEqual(['#FF00AA', '#112233', '#445566', '#778899', '#ABCDEF', '#123456'])
    const pushed = pushRecentColor(
      ['#C8452D', '#2F4B6E', '#3D7A5A', '#F2B134', '#D9C7DD', '#1C1B19'],
      '#3d7a5a',
    )
    expect(pushed).toEqual(['#3D7A5A', '#C8452D', '#2F4B6E', '#F2B134', '#D9C7DD', '#1C1B19'])
    const added = pushRecentColor(pushed, '#0088ff')
    expect(added).toEqual(['#0088FF', '#3D7A5A', '#C8452D', '#2F4B6E', '#F2B134', '#D9C7DD'])
  })

  it('resolves card highlight presets, accent-follow, custom hex, and migrates overrides losslessly', () => {
    expect(HIGHLIGHT_PRESETS).toHaveLength(6)
    const defLight = resolveHighlightStyle(undefined, '#C8452D', false)
    const defDark = resolveHighlightStyle(undefined, '#C8452D', true)
    expect(defLight.bg).toBe('rgba(254, 240, 138, 0.72)')
    expect(defDark.bg).toBe('rgba(250, 204, 21, 0.24)')

    const pinkLight = resolveHighlightStyle('#F472B6', '#C8452D', false)
    expect(pinkLight.bg).toContain('rgba(244, 114, 182,')
    expect(pinkLight.resolvedHex).toBe('#F472B6')

    const accentDark = resolveHighlightStyle('accent', '#3D7A5A', true)
    expect(accentDark.bg).toContain('rgba(61, 122, 90,')
    expect(accentDark.resolvedHex).toBe('#3D7A5A')

    const migrated = migrateCardDocument({
      id: 'c_hl_test',
      content: { markdown: '含==高亮文字==正文' },
      overrides: { highlightColor: ' #60a5fa ' },
    })
    expect(migrated?.overrides?.highlightColor).toBe('#60A5FA')
    expect(JSON.parse(JSON.stringify(migrated))).toStrictEqual(migrated)

    const migratedAccent = migrateCardDocument({
      id: 'c_hl_accent',
      content: { markdown: '==主题高亮==' },
      overrides: { highlightColor: 'accent' },
    })
    expect(migratedAccent?.overrides?.highlightColor).toBe('accent')
  })

  it('splits explicit ---page---, validates theme inkMuted/blur/dim, preserves page[0] title fallback, localizes zh-TW platform hints, and normalizes zh_TW', () => {
    const twoPageBreak = createDefaultCard({
      markdown: '第一页内容\n\n---page---\n\n第二页内容',
    })
    expect(twoPageBreak.content.pages).toHaveLength(2)

    const badTheme = validateThemeJson({
      ...TIANGUANG_THEMES[0],
      inkMuted: 'red; background: url(https://evil.test)',
      background: {
        type: 'image',
        dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
        blur: Number.NaN,
        dim: Number.POSITIVE_INFINITY,
      },
    })
    expect(badTheme.ok).toBe(false)
    expect(badTheme.errors.some((e) => e.includes('inkMuted:'))).toBe(true)
    expect(badTheme.errors.some((e) => e.includes('background.blur:'))).toBe(true)
    expect(badTheme.errors.some((e) => e.includes('background.dim:'))).toBe(true)

    const omittedPageTitle = migrateCardDocument({
      title: 'Top Level Title',
      content: {
        pages: [{ id: 'p_1', markdown: 'Body' }],
      },
    })
    expect(omittedPageTitle?.title).toBe('Top Level Title')
    expect(omittedPageTitle?.content.pages[0]?.title).toBe('Top Level Title')

    const explicitEmptyPageTitle = migrateCardDocument({
      title: 'Ignored Top Title',
      content: {
        pages: [{ id: 'p_1', title: '', markdown: 'Body' }],
      },
    })
    expect(explicitEmptyPageTitle?.title).toBe('')
    expect(explicitEmptyPageTitle?.content.pages[0]?.title).toBe('')

    expect(normalizeLocale('zh_TW')).toBe('zh-TW')
    expect(normalizeLocale('zh_HK')).toBe('zh-TW')

    const twHints = SIZE_PRESETS.map((s) => ({ id: s.id, hint: s.platformHintTw }))
    expect(twHints.find((x) => x.id === '3:4')?.hint).toBe('小紅書 / 圖文首推')
    expect(twHints.find((x) => x.id === '2.35:1')?.hint).toBe('微信公眾號封面')
    expect(twHints.find((x) => x.id === '5:4')?.hint).toBe('微信小程式轉發封面')
    for (const item of twHints) {
      expect(typeof item.hint).toBe('string')
      expect(item.hint.length).toBeGreaterThan(0)
    }
  })

  it('V3-M05: caps explicit ---page--- at MAX_CARD_PAGES and ignores legacy monoFontOverride harmlessly', () => {
    const twentyFivePages = Array.from({ length: 25 }, (_, i) => `Page ${i + 1}`).join(
      '\n\n---page---\n\n',
    )
    const created = createDefaultCard({ markdown: twentyFivePages })
    expect(created.content.pages).toHaveLength(MAX_CARD_PAGES)
    expect(created.content.pages[MAX_CARD_PAGES - 1]?.markdown).toContain('Page 25')

    const migrated = migrateCardDocument({ markdown: twentyFivePages, paginate: false })
    expect(migrated).not.toBeNull()
    expect(migrated!.content.pages).toHaveLength(MAX_CARD_PAGES)
    expect(migrated!.content.pages[MAX_CARD_PAGES - 1]?.markdown).toContain('Page 25')

    const legacyMono = migrateCardDocument({
      markdown: '普通正文',
      typography: { monoFontOverride: 'jetbrains-mono' },
    })
    expect(legacyMono).not.toBeNull()
    expect('monoFontOverride' in legacyMono!.typography).toBe(false)
  })

  it('V3-L03: trims solid/paper color and image dataUrl in validateThemeJson and prevents built-in theme ID shadowing', () => {
    const baseTheme = {
      schema: 1,
      id: 'custom/trimmed',
      name: { 'zh-CN': '修剪主题', en: 'Trimmed' },
      series: 'custom',
      tone: 'light',
      ink: '#111111',
      inkMuted: '#666666',
      accent: '#C8452D',
      surface: { fill: '#FFFFFF', opacity: 0.9 },
    }
    const solidRes = validateThemeJson({
      ...baseTheme,
      background: { type: 'solid', color: '  #F5EFE4  ' },
    })
    expect(solidRes.ok).toBe(true)
    expect(solidRes.value?.background).toEqual({ type: 'solid', color: '#F5EFE4' })

    const paperRes = validateThemeJson({
      ...baseTheme,
      background: { type: 'paper', color: ' #D8BC95 ', pattern: 'kraft' },
    })
    expect(paperRes.ok).toBe(true)
    expect(paperRes.value?.background).toEqual({
      type: 'paper',
      color: '#D8BC95',
      pattern: 'kraft',
    })

    const imgRes = validateThemeJson({
      ...baseTheme,
      background: { type: 'image', dataUrl: '  data:image/png;base64,iVBORw0KGgo=  ' },
    })
    expect(imgRes.ok).toBe(true)
    expect(imgRes.value?.background).toMatchObject({
      type: 'image',
      dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
    })

    const builtin = TIANGUANG_THEMES[0]!
    const shadowedCustom = {
      ...builtin,
      name: { 'zh-CN': '恶意覆盖', 'zh-TW': '惡意覆蓋', en: 'Shadowed' },
    }
    expect(resolveThemeById(builtin.id, [shadowedCustom]).name.en).toBe(builtin.name.en)
  })

  it('V3-M10: enforces readable light accent contrast when dark themes receive a light solid override while keeping curated dark theme accent', () => {
    const luori = resolveThemeById('nihong/luori')
    const darkLuori = resolveCardPalette(luori, 'solid')
    expect(darkLuori.tone).toBe('dark')
    expect(darkLuori.accent).toBe('#FFD8B8')

    const lightLuoriSolid = resolveCardPalette(luori, 'solid', {
      type: 'solid',
      color: '#FFFFFF',
    })
    expect(lightLuoriSolid.tone).toBe('light')
    expect(contrastRatio(lightLuoriSolid.accent, '#FFFFFF')).toBeGreaterThanOrEqual(3)

    const zhusha = resolveThemeById('guose/zhusha')
    const lightZhushaSolid = resolveCardPalette(zhusha, 'solid', {
      type: 'solid',
      color: '#FFFFFF',
    })
    expect(lightZhushaSolid.tone).toBe('light')
    expect(contrastRatio(lightZhushaSolid.accent, '#FFFFFF')).toBeGreaterThanOrEqual(3)
  })

  it('Wave A: defaults language to auto, brand handle to @你的账号, and localizes 1:1 Chinese platform hints', () => {
    expect(DEFAULT_SETTINGS.language).toBe('auto')
    expect(DEFAULT_BRAND.handle).toBe('@你的账号')
    const oneToOne = SIZE_PRESETS.find((s) => s.id === '1:1')
    expect(oneToOne?.platformHintZh).toBe('朋友圈 / 社交方图')
    expect(oneToOne?.platformHintTw).toBe('朋友圈 / 社群方圖')
    expect(oneToOne?.platformHintEn).toBeTruthy()
  })

  it('Wave 2a: defaults cover alignment to center while preserving explicit align', () => {
    const coverDefault = createDefaultCard({ template: 'cover' })
    expect(coverDefault.typography.align).toBe('center')

    const coverExplicitLeft = createDefaultCard({
      template: 'cover',
      typography: {
        fontPair: 'wenkai',
        fontSize: 16,
        letterSpacing: 0.02,
        lineHeight: 1.75,
        paragraphSpacing: 0.8,
        align: 'left',
        direction: 'horizontal',
      },
    })
    expect(coverExplicitLeft.typography.align).toBe('left')
  })

  it('Wave 2b: sets tone crossover at 0.21, checks surface=none against paper/linear/mesh bg, and prevents invisible #FFFFFF/#000000 highlights', () => {
    expect(inferToneFromColor('#9D9D9D')).toBe('light')
    expect(inferToneFromColor('#3D7A5A')).toBe('dark')

    const customKraftPaleAccent = {
      ...resolveThemeById('zhigan/niupizhi'),
      id: 'custom/kraft-pale',
      accent: '#C9B18B',
    }
    const kraftNone = resolveCardPalette(customKraftPaleAccent, 'none')
    expect(contrastRatio(kraftNone.accent, '#D8BC95')).toBeGreaterThanOrEqual(3)

    const customLinearPaleAccent = {
      ...resolveThemeById('tianguang/maitian'),
      id: 'custom/linear-pale',
      accent: '#E6C97A',
    }
    const linearNone = resolveCardPalette(customLinearPaleAccent, 'none')
    expect(contrastRatio(linearNone.accent, '#F9DFB0')).toBeGreaterThanOrEqual(3)

    const customMeshPaleAccent = {
      ...resolveThemeById('tianguang/chenwu'),
      id: 'custom/mesh-pale',
      background: { type: 'mesh' as const, colors: ['#D8C8B8', '#CFC0B0'], seed: 1 },
      accent: '#BFA995',
    }
    const meshNone = resolveCardPalette(customMeshPaleAccent, 'none')
    expect(contrastRatio(meshNone.accent, '#D4C4B4')).toBeGreaterThanOrEqual(3)

    const whiteLightHl = resolveHighlightStyle('#FFFFFF', '#C8452D', false)
    expect(whiteLightHl.bg).not.toMatch(/^rgba\(\s*255\s*,\s*255\s*,\s*255\s*,/)
    expect(whiteLightHl.resolvedHex).toBe('#FFFFFF')

    const blackDarkHl = resolveHighlightStyle('#000000', '#F0A08C', true)
    expect(blackDarkHl.bg).not.toMatch(/^rgba\(\s*0\s*,\s*0\s*,\s*0\s*,/)
    expect(blackDarkHl.resolvedHex).toBe('#000000')
  })

  it('Proposal A: enforces distinct title scale hierarchy across all 7 templates', () => {
    const baseTypo = {
      fontPair: 'wenkai' as const,
      fontSize: 16,
      letterSpacing: 0.02,
      lineHeight: 1.75,
      paragraphSpacing: 0.8,
      align: 'left' as const,
      direction: 'horizontal' as const,
    }
    const sizeFor = (
      template: 'quote' | 'post' | 'note' | 'qa' | 'list' | 'article' | 'cover',
      fontSize = 16,
    ) =>
      resolveCardMetrics(createDefaultCard({ template, typography: { ...baseTypo, fontSize } }))
        .titleFs

    expect(sizeFor('quote')).toBe(13)
    expect(sizeFor('post')).toBe(18)
    expect(sizeFor('note')).toBe(20)
    expect(sizeFor('qa')).toBe(21)
    expect(sizeFor('list')).toBe(21)
    expect(sizeFor('article')).toBe(24)
    expect(sizeFor('cover')).toBe(36)
    expect(sizeFor('post', 20)).toBeLessThan(sizeFor('article', 20))
    expect(sizeFor('post', 32)).toBe(Math.round(32 * 1.12))
    expect(sizeFor('article', 28)).toBe(Math.round(28 * 1.18))

    const bannerCover = resolveCardMetrics(
      createDefaultCard({
        template: 'cover',
        size: { preset: '2.35:1' },
        typography: baseTypo,
      }),
    )
    expect(bannerCover.titleFs).toBe(26)
  })

  it('Wave 3: rejects non-hex strings in parseHexRgb without producing NaN in resolveHighlightStyle or contrastRatio', () => {
    const badHl = resolveHighlightStyle('red', '#C8452D', false)
    expect(badHl.bg).not.toContain('NaN')
    expect(badHl.selectionBg).not.toContain('NaN')
    expect(badHl.resolvedHex).toBe('#FACC15')
    const badContrast = contrastRatio('#GGGGGG', '#FFFFFF')
    expect(Number.isNaN(badContrast)).toBe(false)
    expect(badContrast).toBe(1)
    expect(parseHexRgb('red')).toBeNull()
    expect(parseHexRgb('#GGGGGG')).toBeNull()
  })

  it('Gradient Proposal A: ships 3-stop AA gradients across frosted/solid/none, restores dark curated accents, and prevents OKLCH midpoint chroma collapse', () => {
    const gradThemes = [...TIANGUANG_THEMES, ...NIHONG_THEMES, ...MOSE_THEMES]
    expect(gradThemes).toHaveLength(30)

    const blend = (
      bg: readonly [number, number, number],
      fg: readonly [number, number, number],
      alpha: number,
    ): readonly [number, number, number] => [
      bg[0] * (1 - alpha) + fg[0] * alpha,
      bg[1] * (1 - alpha) + fg[1] * alpha,
      bg[2] * (1 - alpha) + fg[2] * alpha,
    ]
    const ratio = (la: number, lb: number) => (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
    const toChroma = ([r, g, b]: readonly [number, number, number]) => {
      const lin = (v: number) => {
        const s = v / 255
        return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
      }
      const lr = lin(r)
      const lg = lin(g)
      const lb = lin(b)
      const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb)
      const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb)
      const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb)
      const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
      const bv = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
      return Math.hypot(a, bv)
    }

    for (const theme of gradThemes) {
      expect(theme.background.type, theme.id).toBe('linear')
      if (theme.background.type !== 'linear') continue
      expect(theme.background.angle, theme.id).toBe(135)
      expect(theme.background.stops, theme.id).toHaveLength(3)

      const stopRgbs = theme.background.stops.map((s) => parseHexRgb(s)!)
      const cAvg = (toChroma(stopRgbs[0]!) + toChroma(stopRgbs[2]!)) / 2
      if (cAvg > 0.01) {
        const cDropPct = ((cAvg - toChroma(stopRgbs[1]!)) / cAvg) * 100
        expect(cDropPct, `${theme.id} midpoint chroma drop`).toBeLessThan(25)
      }

      const frostPal = resolveCardPalette(theme, 'frosted')
      const nonePal = resolveCardPalette(theme, 'none')
      const solidPal = resolveCardPalette(theme, 'solid')
      const isDark = theme.tone === 'dark'
      const frostOverlay: readonly [number, number, number] = isDark
        ? [18, 17, 16]
        : [255, 255, 255]
      const frostAlpha = isDark ? 0.44 : 0.68

      const frostInkLum = relativeLuminance(parseHexRgb(frostPal.ink)!)
      const noneInkLum = relativeLuminance(parseHexRgb(nonePal.ink)!)
      for (const rgb of stopRgbs) {
        expect(
          ratio(frostInkLum, relativeLuminance(blend(rgb, frostOverlay, frostAlpha))),
          `${theme.id} frosted ink AA`,
        ).toBeGreaterThanOrEqual(4.5)
        expect(
          ratio(noneInkLum, relativeLuminance(rgb)),
          `${theme.id} none ink AA`,
        ).toBeGreaterThanOrEqual(4.5)
      }

      if (isDark) {
        expect(frostPal.accent, `${theme.id} frosted dark accent`).toBe(theme.accent)
        expect(solidPal.accent, `${theme.id} solid dark accent`).toBe(theme.accent)
        const accLum = relativeLuminance(parseHexRgb(frostPal.accent)!)
        for (const rgb of stopRgbs) {
          expect(
            ratio(accLum, relativeLuminance(blend(rgb, frostOverlay, frostAlpha))),
            `${theme.id} frosted dark accent AA`,
          ).toBeGreaterThanOrEqual(4.5)
        }
        const noneAccLum = relativeLuminance(parseHexRgb(nonePal.accent)!)
        for (const rgb of stopRgbs) {
          expect(
            ratio(noneAccLum, relativeLuminance(rgb)),
            `${theme.id} none dark accent AA`,
          ).toBeGreaterThanOrEqual(4.5)
        }
      }
    }

    expect(resolveCardPalette(resolveThemeById('nihong/shenhai'), 'frosted').accent).toBe('#9ED4FF')
    expect(resolveCardPalette(resolveThemeById('nihong/jiguang'), 'frosted').accent).toBe('#BDFCE8')
    expect(resolveCardPalette(resolveThemeById('mose/molv'), 'frosted').accent).toBe('#9CE2C3')
    expect(resolveCardPalette(resolveThemeById('guose/songlv'), 'frosted').accent).toBe('#D6F5E3')
    expect(resolveCardPalette(resolveThemeById('zhigan/lanshai'), 'frosted').accent).toBe('#D4E9FF')

    const darkOverrideOnLight = resolveCardPalette(resolveThemeById('tianguang/chenwu'), 'solid', {
      type: 'solid',
      color: '#111111',
    })
    expect(darkOverrideOnLight.tone).toBe('dark')
    expect(contrastRatio(darkOverrideOnLight.accent, '#1F1E1B')).toBeGreaterThanOrEqual(4.5)
  })

  it('Custom Gradient: computes midpoint hex and builds valid custom gradient ThemeDefinitions with readable accents and sequential labels', () => {
    expect(midpointHex('#000000', '#FFFFFF')).toBe('#808080')
    expect(midpointHex('#DDD4F6', '#F9F1CF')).toMatch(/^#[0-9A-F]{6}$/)
    expect(midpointHex('xyz', '#FFFFFF')).toBe('#FFFFFF')

    const lightTheme = buildCustomGradientTheme(90, ['#dbeafe', '#fce7f3', '#fef3c7'], [])
    expect(validateThemeJson(lightTheme).ok).toBe(true)
    expect(lightTheme.id).toMatch(/^custom\/grad-/)
    expect(lightTheme.series).toBe('custom')
    expect(lightTheme.tone).toBe('light')
    expect(lightTheme.name['zh-CN']).toBe('自定义渐变 1')
    expect(lightTheme.name['zh-TW']).toBe('自訂漸層 1')
    expect(lightTheme.name.en).toBe('Custom Gradient 1')
    expect(lightTheme.background).toEqual({
      type: 'linear',
      angle: 90,
      stops: ['#DBEAFE', '#FCE7F3', '#FEF3C7'],
    })
    expect(contrastRatio(lightTheme.accent, '#FFFFFF')).toBeGreaterThanOrEqual(3)

    const darkTheme = buildCustomGradientTheme(225, ['#1e3a8a', '#312e81'], [lightTheme])
    expect(validateThemeJson(darkTheme).ok).toBe(true)
    expect(darkTheme.tone).toBe('dark')
    expect(darkTheme.name['zh-CN']).toBe('自定义渐变 2')
    expect(darkTheme.id).not.toBe(lightTheme.id)
    expect(
      contrastRatio(resolveCardPalette(darkTheme, 'frosted').accent, '#1F1E1B'),
    ).toBeGreaterThanOrEqual(4.5)
  })

  it('F-03: infers dark tone for dark+light spanning gradients and enforces >=3:1 light surface accent contrast', () => {
    const spanStops = ['#1E1B4B', '#DDD6FE'] as const
    const spanBg = { type: 'linear' as const, angle: 135, stops: spanStops }
    expect(inferToneFromBackground(spanBg)).toBe('dark')
    const spanTheme = buildCustomGradientTheme(135, spanStops, [])
    expect(spanTheme.tone).toBe('dark')
    const spanNone = resolveCardPalette(spanTheme, 'none')
    expect(spanNone.tone).toBe('dark')
    expect(contrastRatio(spanNone.ink, '#1E1B4B')).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(spanNone.accent, '#1E1B4B')).toBeGreaterThanOrEqual(3)

    const grayBg = { type: 'linear' as const, angle: 135, stops: ['#808080', '#808080'] }
    const grayTheme = buildCustomGradientTheme(135, ['#808080', '#808080'], [])
    expect(grayTheme.tone).toBe('light')
    expect(inferToneFromBackground(grayBg)).toBe('light')
    const grayFrosted = resolveCardPalette(grayTheme, 'frosted')
    expect(contrastRatio(grayTheme.accent, '#D6D6D6')).toBeGreaterThanOrEqual(3)
    expect(contrastRatio(grayFrosted.accent, '#D6D6D6')).toBeGreaterThanOrEqual(3)
    const rawGrayFrosted = resolveCardPalette({ ...grayTheme, accent: '#808080' }, 'frosted')
    expect(contrastRatio(rawGrayFrosted.accent, '#D6D6D6')).toBeGreaterThanOrEqual(3)

    const warmTheme = buildCustomGradientTheme(135, ['#FFE000', '#FF8000'], [])
    expect(warmTheme.tone).toBe('light')
    const warmNone = resolveCardPalette(warmTheme, 'none')
    expect(contrastRatio(warmNone.accent, '#FF8000')).toBeGreaterThanOrEqual(3)
    const rawWarmNone = resolveCardPalette({ ...warmTheme, accent: '#FFE000' }, 'none')
    expect(contrastRatio(rawWarmNone.accent, '#FF8000')).toBeGreaterThanOrEqual(3)

    expect(
      inferToneFromBackground({ type: 'linear', angle: 135, stops: ['#FFFFFF', '#F5F5F5'] }),
    ).toBe('light')
    expect(
      inferToneFromBackground({
        type: 'linear',
        angle: 135,
        stops: ['#12110F', '#1E2D4A', '#09101E'],
      }),
    ).toBe('dark')
  })

  it('F-07: keeps themes/catalog.json strictly synced with BUILTIN_THEMES', () => {
    const catalogPath = resolve(import.meta.dirname, '..', 'themes/catalog.json')
    const catalog = JSON.parse(readFileSync(catalogPath, 'utf8')) as unknown
    expect(catalog).toEqual(BUILTIN_THEMES)
  })

  it('F-13: preserves 松 in pine terms and 導 in 引导 while translating 宽松/松开/导出/导入 phrases', () => {
    expect(toTraditional('松煙')).toBe('松煙')
    expect(toTraditional('松烟')).toBe('松煙')
    expect(toTraditional('松绿')).toBe('松綠')
    expect(toTraditional('宽松')).toBe('寬鬆')
    expect(toTraditional('松开')).toBe('放開')
    expect(toTraditional('导出')).toBe('匯出')
    expect(toTraditional('导入')).toBe('匯入')
    expect(toTraditional('引导')).toBe('引導')
    expect(MESSAGES['zh-TW'].densitySpacious).toBe('寬鬆')
    expect(MESSAGES['zh-TW'].imgDropTop).toBe('放開新增到內文上方')
    expect(MESSAGES['zh-TW'].exportRetry).toBe('重試匯出')
    expect(MESSAGES['zh-TW'].settingsFontImport).toContain('匯入')
  })

  it('uses single-layer borderless padding for surface=none and invalidates pagination cache on surface toggle', () => {
    const base = createDefaultCard({
      template: 'quote',
      size: { preset: '1:1' },
      surface: 'frosted',
    })
    const frostedMedium = resolveCardMetrics(base)
    expect(frostedMedium.pad).toEqual({ outer: 20, inner: 24 })
    expect(frostedMedium.innerWidth).toBe(272)

    const noneMedium = resolveCardMetrics({ ...base, surface: 'none' })
    expect(noneMedium.pad).toEqual({ outer: 0, inner: 28 })
    expect(noneMedium.paperRadius).toBe(0)
    expect(noneMedium.innerWidth).toBe(304)

    expect(
      resolveCardMetrics({ ...base, surface: 'none', overrides: { padding: 'compact' } }).pad,
    ).toEqual({ outer: 0, inner: 20 })
    expect(
      resolveCardMetrics({ ...base, surface: 'none', overrides: { padding: 'spacious' } }).pad,
    ).toEqual({ outer: 0, inner: 36 })

    const denseMarkdown = Array.from(
      { length: 3 },
      (_, i) => `段落${i + 1}：测试透明底板单层留白缓存更新。`,
    ).join('\n\n')
    const sharedPage = { id: 'p_cache', title: '缓存校验', markdown: denseMarkdown, images: [] }
    const frostedCard = createDefaultCard({
      template: 'article',
      size: { preset: '1:1' },
      surface: 'frosted',
      content: { markdown: denseMarkdown, images: [], pages: [sharedPage] },
    })
    const resFrosted = paginateCard(frostedCard)
    const resNone = paginateCard({ ...frostedCard, surface: 'none' })
    expect(resFrosted.pages[0]?.overflowDetected).toBe(true)
    expect(resNone.pages[0]?.overflowDetected).toBe(false)
  })

  it('Unit 2: preserves UTF-16 surrogate pairs, formats workspace asset queries, deduplicates multi-collision page IDs, and prefixes Windows reserved card IDs', () => {
    expect(sliceCodePoints('A🎉', 2)).toBe('A🎉')
    expect(sliceCodePoints('🎉🎊✨', 2)).toBe('🎉🎊')
    expect(sliceCodePoints('A🎉', 0)).toBe('')
    expect(sanitizeFileNameBase('A🎉', 'fallback', 2)).toBe('A🎉')

    const tsInput = `${'A'.repeat(63)}🎉`
    const createdTsCard = createDefaultCard({ elements: { timestampText: tsInput } })
    expect(createdTsCard.elements.timestampText).toBe(tsInput)
    expect(() => encodeURIComponent(createdTsCard.elements.timestampText ?? '')).not.toThrow()

    const migratedTsCard = migrateCardDocument({ elements: { timestampText: tsInput } })
    expect(migratedTsCard?.elements.timestampText).toBe(tsInput)
    expect(() => encodeURIComponent(migratedTsCard?.elements.timestampText ?? '')).not.toThrow()

    const wsPath = '/tmp/my ws'
    const assetUrl = `${API_ROUTES.assets}/abc123.png`
    expect(appendWorkspaceQuery(assetUrl, wsPath)).toBe(
      `${assetUrl}?workspace=${encodeURIComponent(wsPath)}`,
    )
    expect(appendWorkspaceQuery(`${assetUrl}?v=1`, wsPath)).toBe(
      `${assetUrl}?v=1&workspace=${encodeURIComponent(wsPath)}`,
    )
    expect(appendWorkspaceQuery(`${assetUrl}?workspace=%2Fkeep`, wsPath)).toBe(
      `${assetUrl}?workspace=%2Fkeep`,
    )
    expect(appendWorkspaceQuery('data:image/png;base64,AAA', wsPath)).toBe(
      'data:image/png;base64,AAA',
    )
    expect(appendWorkspaceQuery('https://example.com/a.png', wsPath)).toBe(
      'https://example.com/a.png',
    )
    expect(appendWorkspaceQuery(assetUrl, undefined)).toBe(assetUrl)
    expect(appendWorkspaceQuery(assetUrl, '   ')).toBe(assetUrl)

    const collisionPages = [
      { id: 'p_1', title: '1', markdown: 'a', images: [] },
      { id: 'p_1_3', title: '2', markdown: 'b', images: [] },
      { id: 'p_1', title: '3', markdown: 'c', images: [] },
    ]
    const createdCollision = createDefaultCard({ content: { pages: collisionPages } })
    const createdIds = createdCollision.content.pages.map((p) => p.id)
    expect(new Set(createdIds).size).toBe(3)
    expect(createdIds).toEqual(['p_1', 'p_1_3', 'p_1_4'])

    const migratedCollision = migrateCardDocument({
      id: 'c_collision',
      content: { pages: collisionPages },
    })
    const migratedIds = migratedCollision?.content.pages.map((p) => p.id) ?? []
    expect(new Set(migratedIds).size).toBe(3)
    expect(migratedIds).toEqual(['p_1', 'p_1_3', 'p_1_4'])

    expect(normalizeCardId('CON')).toBe('card_CON')
    expect(normalizeCardId('nul')).toBe('card_nul')
    expect(normalizeCardId('Com1')).toBe('card_Com1')
    expect(normalizeCardId('LPT9')).toBe('card_LPT9')
    expect(normalizeCardId('con_1')).toBe('con_1')
    expect(migrateCardDocument({ id: 'CON', title: 'Win' })?.id).toBe('card_CON')
  })

  it('R4-P1-01: preserves wide custom canvas aspect ratios and fits extreme wide/tall canvases on stage', () => {
    const cases = [
      { w: 1584, h: 396, expectedW: 720, expectedH: 180 },
      { w: 2400, h: 400, expectedW: 1080, expectedH: 180 },
      { w: 4096, h: 240, expectedW: 3072, expectedH: 180 },
      { w: 1500, h: 500, expectedW: 600, expectedH: 200 },
      { w: 1754, h: 1240, expectedW: 600, expectedH: 424 },
    ] as const

    for (const item of cases) {
      const canvas = resolveCardCanvas({
        preset: 'custom',
        customWidth: item.w,
        customHeight: item.h,
      })
      expect(canvas.logicalWidth, `${item.w}x${item.h} width`).toBe(item.expectedW)
      expect(canvas.logicalHeight, `${item.w}x${item.h} height`).toBe(item.expectedH)
      expect(canvas.isWide).toBe(true)
      expect(Math.abs(canvas.logicalWidth / canvas.logicalHeight! - item.w / item.h)).toBeLessThan(
        0.01,
      )
      expect(resolveExportDimensions(canvas, 3)).toEqual({ width: item.w, height: item.h })
    }

    const extremeWide = resolveCardCanvas({
      preset: 'custom',
      customWidth: 4096,
      customHeight: 240,
    })
    const wideScale = computeStageFitScale(extremeWide, 760, 620, false)
    expect(wideScale).toBeGreaterThanOrEqual(0.1)
    expect(extremeWide.logicalWidth * wideScale).toBeLessThanOrEqual(760 - 56 + 1)
    expect(extremeWide.logicalHeight! * wideScale).toBeLessThanOrEqual(620 - 48 + 1)

    const extremeTall = resolveCardCanvas({
      preset: 'custom',
      customWidth: 240,
      customHeight: 4096,
    })
    const tallScale = computeStageFitScale(extremeTall, 760, 720, false)
    expect(tallScale).toBeGreaterThanOrEqual(0.1)
    expect(extremeTall.logicalWidth * tallScale).toBeLessThanOrEqual(760 - 56 + 1)
    expect(extremeTall.logicalHeight! * tallScale).toBeLessThanOrEqual(720 - 48 + 1)
  })

  it('R4-P1-03: localizes factory DEFAULT_BRAND strings while preserving user edits and intentional blanks', () => {
    const enDefaults = {
      name: MESSAGES.en.defaultBrandName,
      author: MESSAGES.en.defaultBrandAuthor,
      handle: MESSAGES.en.defaultBrandHandle,
      avatarText: MESSAGES.en.defaultBrandAvatarText,
    }
    const twDefaults = {
      name: MESSAGES['zh-TW'].defaultBrandName,
      author: MESSAGES['zh-TW'].defaultBrandAuthor,
      handle: MESSAGES['zh-TW'].defaultBrandHandle,
      avatarText: MESSAGES['zh-TW'].defaultBrandAvatarText,
    }

    const localizedEn = localizeBrandDefaults(DEFAULT_BRAND, enDefaults)
    expect(localizedEn.name).toBe('Default Profile')
    expect(localizedEn.author).toBe('Your Name')
    expect(localizedEn.handle).toBe('@yourhandle')
    expect(localizedEn.avatarText).toBe('C')

    const localizedTw = localizeBrandDefaults(DEFAULT_BRAND, twDefaults)
    expect(localizedTw.name).toBe('預設名片')
    expect(localizedTw.author).toBe('你的署名')
    expect(localizedTw.handle).toBe('@你的帳號')
    expect(localizedTw.avatarText).toBe('方')

    const blankUserBrand = {
      ...DEFAULT_BRAND,
      author: '',
      handle: '',
      avatarText: '',
    }
    const localizedBlank = localizeBrandDefaults(blankUserBrand, enDefaults)
    expect(localizedBlank.name).toBe('Default Profile')
    expect(localizedBlank.author).toBe('')
    expect(localizedBlank.handle).toBe('')
    expect(localizedBlank.avatarText).toBe('')

    const customBrand = {
      ...DEFAULT_BRAND,
      name: 'Studio',
      author: 'Alice',
      handle: '@alice',
      avatarText: 'A',
    }
    expect(localizeBrandDefaults(customBrand, enDefaults)).toBe(customBrand)

    const card = createDefaultCard({ markdown: 'Hello' })
    expect(
      resolveCardFootnote(card, blankUserBrand, MESSAGES.en.qrScanDefault, enDefaults.avatarText)
        .avatarText,
    ).toBe('C')
  })
})
