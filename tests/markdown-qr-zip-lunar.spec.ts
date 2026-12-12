import { describe, expect, it } from 'vitest'
import { formatCardTimestamp } from '../src/shared/lunar.ts'
import {
  applyChineseTypography,
  parseInline,
  parseMarkdownBlocks,
  stripDangerousHtml,
  stripMarkdownForPreview,
} from '../src/shared/markdown.ts'
import { generateQrMatrix, qrMatrixToSvgPath } from '../src/shared/qrcode.ts'
import { crc32, createZipArchive } from '../src/shared/zip.ts'

describe('markdown, QR code, ZIP, and lunar timestamps', () => {
  it('parses editorial markdown and strips script/iframe injections', () => {
    const md = [
      '# 标题一',
      '<script>alert(1)</script><iframe src="https://evil.test"></iframe>',
      '正文包含 **加粗**、==高亮==、~~删除线~~ 与 [安全链接](https://example.com) 及 [危险](javascript:alert(1))。',
      '> 引用段落内容',
      '- [x] 已完成任务',
      '- [ ] 待办事项',
    ].join('\n')

    const blocks = parseMarkdownBlocks(md)
    expect(blocks.some((b) => b.type === 'heading')).toBe(true)
    expect(blocks.some((b) => b.type === 'blockquote')).toBe(true)
    expect(blocks.some((b) => b.type === 'listItem' && b.checked === true)).toBe(true)
    expect(blocks.some((b) => b.type === 'listItem' && b.checked === false)).toBe(true)
    const paraBlock = blocks.find((b) => b.type === 'paragraph')
    expect(paraBlock?.type).toBe('paragraph')
    if (paraBlock?.type === 'paragraph') {
      expect(JSON.stringify(paraBlock.inline)).not.toContain('javascript:')
      expect(JSON.stringify(paraBlock.inline)).not.toContain('alert(1)')
      expect(paraBlock.inline.some((n) => n.type === 'highlight')).toBe(true)
      expect(paraBlock.inline.some((n) => n.type === 'del')).toBe(true)
    }
    expect(JSON.stringify(blocks)).not.toContain('<script>')
    expect(JSON.stringify(blocks)).not.toContain('evil.test')
    expect(applyChineseTypography('使用DSH插件')).toContain('\u2009')
  })

  it('generates valid QR matrices with 3 finder patterns and SVG paths', () => {
    const qr = generateQrMatrix('https://github.com/Geekhyt/dsh-card-studio')
    expect(qr.version).toBeGreaterThanOrEqual(1)
    expect(qr.size).toBe(qr.version * 4 + 17)
    expect(qr.modules[0]).toBe(1)
    expect(qr.modules[qr.size - 1]).toBe(1)
    expect(qr.modules[(qr.size - 1) * qr.size]).toBe(1)
    const svg = qrMatrixToSvgPath(qr, 2)
    expect(svg.viewBox).toBe(`0 0 ${qr.size + 4} ${qr.size + 4}`)
    expect(svg.path.startsWith('M')).toBe(true)
  })

  it('creates standard ZIP archives with valid PK headers and CRC32', () => {
    const bytes = createZipArchive([
      { name: 'card-01.png', data: new TextEncoder().encode('PAGE1') },
      { name: 'card-02.png', data: new TextEncoder().encode('PAGE2') },
    ])
    expect(bytes[0]).toBe(0x50)
    expect(bytes[1]).toBe(0x4b)
    expect(bytes[2]).toBe(0x03)
    expect(bytes[3]).toBe(0x04)
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926)
  })

  it('formats all 4 timestamp styles including Chinese lunar calendar', () => {
    const iso = '2026-12-02T12:00:00Z'
    expect(formatCardTimestamp(iso, 'off')).toBe('')
    expect(formatCardTimestamp(iso, 'date')).toBe('2026.12.02')
    expect(formatCardTimestamp(iso, 'locale-date', 'zh-CN')).toBe('2026年12月2日')
    expect(formatCardTimestamp(iso, 'locale-date', 'zh-TW')).toBe('2026年12月2日')
    expect(formatCardTimestamp(iso, 'locale-date', 'en')).toBe('Dec 2, 2026')
    const d = new Date(iso)
    const expectedTime = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
    expect(formatCardTimestamp(iso, 'time-date')).toBe(`2026.12.02 ${expectedTime}`)
    const lunar = formatCardTimestamp(iso, 'lunar')
    expect(lunar).toContain('年')
    expect(lunar).toContain('月')
    expect(formatCardTimestamp('2026-02-18T12:00:00Z', 'lunar')).toContain('正月')
    expect(formatCardTimestamp('2026-05-18T12:00:00Z', 'lunar')).toContain('四月')
    expect(formatCardTimestamp('2026-09-15T12:00:00Z', 'lunar')).toContain('八月')
    expect(formatCardTimestamp('2026-12-02T12:00:00Z', 'lunar')).toContain('十月')
    expect(formatCardTimestamp('2027-01-15T12:00:00Z', 'lunar', 'zh-CN')).toContain('腊月')
    expect(formatCardTimestamp('2027-01-15T12:00:00Z', 'lunar', 'zh-TW')).toContain('臘月')
    expect(formatCardTimestamp('2025-07-26T12:00:00Z', 'lunar', 'zh-CN')).toContain('闰六月')
    expect(formatCardTimestamp('2025-07-26T12:00:00+08:00', 'lunar', 'zh-TW')).toContain('閏六月')
  })

  it('supports h4-h6, single-Enter newlines, ***bold italic***, bounded _italic_, ==highlight==, Chinese lists, bullets, and preview stripping', () => {
    const md = [
      '#### 四级标题',
      '##### 五级标题',
      '###### 六级标题',
      '第一行正文',
      '第二行保留换行',
      '1、无空格中文列表',
      '• 圆点要点',
      '· 中点要点',
    ].join('\n')

    const blocks = parseMarkdownBlocks(md)
    const headings = blocks.filter((b) => b.type === 'heading')
    expect(headings.map((h) => h.level)).toEqual([4, 5, 6])

    const para = blocks.find((b) => b.type === 'paragraph')
    expect(para?.type).toBe('paragraph')
    if (para?.type === 'paragraph') {
      expect(para.text).toBe('第一行正文\n第二行保留换行')
      expect(para.inline[0]).toEqual({ type: 'text', value: '第一行正文\n第二行保留换行' })
    }

    const listItems = blocks.filter((b) => b.type === 'listItem')
    expect(listItems).toHaveLength(3)
    expect(listItems[0]).toMatchObject({ ordered: true, index: 1, text: '无空格中文列表' })
    expect(listItems[1]).toMatchObject({ ordered: false, text: '圆点要点' })
    expect(listItems[2]).toMatchObject({ ordered: false, text: '中点要点' })

    const inlineNodes = parseInline(
      '***粗斜体*** ==重点== _斜体_ foo_bar_baz ![插图说明](https://example.com/a.png) ![](https://example.com/b.png)',
    )
    expect(inlineNodes).toContainEqual({
      type: 'strong',
      children: [{ type: 'em', children: [{ type: 'text', value: '粗斜体' }] }],
    })
    expect(inlineNodes).toContainEqual({
      type: 'highlight',
      children: [{ type: 'text', value: '重点' }],
    })
    expect(inlineNodes).toContainEqual({
      type: 'em',
      children: [{ type: 'text', value: '斜体' }],
    })
    const combinedText = inlineNodes
      .filter((n): n is { readonly type: 'text'; readonly value: string } => n.type === 'text')
      .map((n) => n.value)
      .join('')
    expect(combinedText).toContain('foo_bar_baz')
    expect(combinedText).toContain('插图说明')
    expect(combinedText).not.toContain('https://example.com')

    const preview = stripMarkdownForPreview(
      '## **标题**\n> 引用 ==重点== 与 ~~旧字~~ 和 $100\n---page---\n查看 [文档](https://example.com)',
    )
    expect(preview).toBe('标题 引用 重点 与 旧字 和 $100 查看 文档')
  })

  it('truncates >213-byte UTF-8 QR payloads at character boundaries without U+FFFD', () => {
    const decodeQrPayloadBytes = (qr: ReturnType<typeof generateQrMatrix>): Uint8Array => {
      const s = qr.size
      const isFunc = new Uint8Array(s * s)
      const markRect = (x0: number, y0: number, x1: number, y1: number) => {
        for (let y = Math.max(0, y0); y <= Math.min(s - 1, y1); y += 1) {
          for (let x = Math.max(0, x0); x <= Math.min(s - 1, x1); x += 1) {
            isFunc[y * s + x] = 1
          }
        }
      }
      markRect(0, 0, 8, 8)
      markRect(s - 8, 0, s - 1, 8)
      markRect(0, s - 8, 8, s - 1)
      for (let i = 0; i < s; i += 1) {
        isFunc[6 * s + i] = 1
        isFunc[i * s + 6] = 1
      }
      const centers = [6, 28, 50]
      for (let i = 0; i < 3; i += 1) {
        for (let j = 0; j < 3; j += 1) {
          if ((i === 0 && j === 0) || (i === 0 && j === 2) || (i === 2 && j === 0)) continue
          markRect(centers[i]! - 2, centers[j]! - 2, centers[i]! + 2, centers[j]! + 2)
        }
      }
      if (qr.version >= 7) {
        markRect(s - 11, 0, s - 9, 5)
        markRect(0, s - 11, 5, s - 9)
      }
      let fmt = 0
      for (let i = 0; i <= 5; i += 1) fmt |= (qr.modules[i * s + 8]! & 1) << i
      fmt |= (qr.modules[7 * s + 8]! & 1) << 6
      fmt |= (qr.modules[8 * s + 8]! & 1) << 7
      fmt |= (qr.modules[8 * s + 7]! & 1) << 8
      for (let i = 9; i < 15; i += 1) fmt |= (qr.modules[8 * s + (14 - i)]! & 1) << i
      const mask = ((fmt ^ 0x5412) >>> 10) & 7
      const unmaskedBit = (x: number, y: number): number => {
        const cond =
          mask === 0
            ? (x + y) % 2 === 0
            : mask === 1
              ? y % 2 === 0
              : mask === 2
                ? x % 3 === 0
                : mask === 3
                  ? (x + y) % 3 === 0
                  : mask === 4
                    ? (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0
                    : mask === 5
                      ? ((x * y) % 2) + ((x * y) % 3) === 0
                      : mask === 6
                        ? (((x * y) % 2) + ((x * y) % 3)) % 2 === 0
                        : (((x + y) % 2) + ((x * y) % 3)) % 2 === 0
        return qr.modules[y * s + x]! ^ (cond ? 1 : 0)
      }
      const bits: number[] = []
      let upward = true
      for (let right = s - 1; right >= 1; right -= 2) {
        if (right === 6) right = 5
        for (let vert = 0; vert < s; vert += 1) {
          const y = upward ? s - 1 - vert : vert
          for (let j = 0; j < 2; j += 1) {
            const x = right - j
            if (!isFunc[y * s + x]) bits.push(unmaskedBit(x, y))
          }
        }
        upward = !upward
      }
      const readByte = (cwIdx: number): number => {
        let v = 0
        for (let k = 0; k < 8; k += 1) v = (v << 1) | bits[cwIdx * 8 + k]!
        return v
      }
      const blocks: number[][] = [[], [], [], [], []]
      let cursor = 0
      for (let round = 0; round < 43; round += 1) {
        for (let blk = 0; blk < 5; blk += 1) {
          blocks[blk]!.push(readByte(cursor))
          cursor += 1
        }
      }
      blocks[4]!.push(readByte(cursor))
      const flat = blocks.flat()
      const byteCount = ((flat[0]! & 0x0f) << 12) | (flat[1]! << 4) | ((flat[2]! >>> 4) & 0x0f)
      const out = new Uint8Array(byteCount)
      for (let idx = 0; idx < byteCount; idx += 1) {
        out[idx] = ((flat[2 + idx]! & 0x0f) << 4) | ((flat[3 + idx]! >>> 4) & 0x0f)
      }
      return out
    }

    const straddling = `${'a'.repeat(211)}中文测试超长二维码`
    const decoded = new TextDecoder('utf-8', { fatal: true }).decode(
      decodeQrPayloadBytes(generateQrMatrix(straddling)),
    )
    expect(decoded).toBe('a'.repeat(211))

    const allChinese = '中'.repeat(100)
    const decodedZh = new TextDecoder('utf-8', { fatal: true }).decode(
      decodeQrPayloadBytes(generateQrMatrix(allChinese)),
    )
    expect(decodedZh).toBe('中'.repeat(71))
  })

  it('parses pathological inline links, underscores, and unclosed HTML tags in linear time', () => {
    for (const input of [
      '[a]('.repeat(8000),
      '![a]('.repeat(8000),
      '__a '.repeat(8000),
      ' _a '.repeat(8000),
    ]) {
      const t0 = performance.now()
      const nodes = parseInline(input)
      expect(performance.now() - t0).toBeLessThan(250)
      expect(nodes.length).toBeGreaterThan(0)
    }

    const nested = parseInline('[a]([b](https://example.com)')
    expect(nested).toContainEqual({ type: 'link', label: 'b', href: 'https://example.com' })

    const tHtml = performance.now()
    const htmlBlocks = parseMarkdownBlocks(`# Safe\n\n${'<script>'.repeat(8000)}`)
    expect(performance.now() - tHtml).toBeLessThan(250)
    expect(htmlBlocks.some((b) => b.type === 'heading' && b.text === 'Safe')).toBe(true)
    const tUnclosed = performance.now()
    const unclosedHtmlBlocks = parseMarkdownBlocks(`${'<script>'.repeat(8000)}\n\n# Safe`)
    expect(performance.now() - tUnclosed).toBeLessThan(250)
    expect(unclosedHtmlBlocks).toEqual([])
    const benignHtmlBlocks = parseMarkdownBlocks(`${'<div>'.repeat(8000)}\n\n# Safe`)
    expect(benignHtmlBlocks.some((b) => b.type === 'heading' && b.text === 'Safe')).toBe(true)
  })

  it('W5: strips dangerous HTML tags cleanly even after UTF-16 expanding Turkish I-dot characters', () => {
    expect(stripDangerousHtml(`${'\u0130'.repeat(10)}<script>alert(1)</script>ok`)).toBe(
      `${'\u0130'.repeat(10)}ok`,
    )
    expect(stripDangerousHtml(`${'\u0130'.repeat(8)}<SCRIPT>x</sCrIpT>done`)).toBe(
      `${'\u0130'.repeat(8)}done`,
    )
    expect(
      stripDangerousHtml(`${'\u0130'.repeat(5)}<iframe src="https://evil.test"></iframe>safe`),
    ).toBe(`${'\u0130'.repeat(5)}safe`)
  })

  it('V3-M02: strips NUL-obfuscated, 6-deep nested, unclosed, and event-handler tags while preserving safe prose', () => {
    expect(stripDangerousHtml('<scr\0ipt>alert(1)</script>ok')).toBe('ok')
    const sixDeep = `${'<scr'.repeat(5)}<script>0</script>ipt>1</script>ipt>2</script>ipt>3</script>ipt>4</script>ipt>5</script>safe`
    expect(stripDangerousHtml(sixDeep)).toBe('safe')
    expect(stripDangerousHtml('<script>alert(1)')).toBe('')
    expect(stripDangerousHtml('keep <script>alert(1)')).toBe('keep ')
    expect(stripDangerousHtml('keep <iframe src="x">evil')).toBe('keep ')
    expect(stripDangerousHtml('keep <style>body{color:red}')).toBe('keep ')
    expect(stripDangerousHtml('<svg onload=alert(1)>')).toBe('')
    expect(stripDangerousHtml('<svg><script>alert(1)</script></svg>ok')).toBe('ok')
    expect(stripDangerousHtml('<object data="javascript:alert(1)">x</object>ok')).toBe('ok')
    expect(stripDangerousHtml('<embed src="https://evil.test">ok')).toBe('ok')
    expect(stripDangerousHtml('<img src=x onerror=alert(1)>ok')).toBe('ok')
    expect(stripDangerousHtml('<div title=">" onclick=alert(1)>ok')).toBe('ok')
    expect(stripDangerousHtml('a < b && c > d')).toBe('a < b && c > d')
    expect(stripDangerousHtml('Array<string> and Map<string, number>')).toBe(
      'Array<string> and Map<string, number>',
    )
    expect(stripDangerousHtml('<a href="https://example.com?onload=1">link</a>')).toBe(
      '<a href="https://example.com?onload=1">link</a>',
    )
    expect(stripDangerousHtml('Use <script>alert(1)</script> here.')).toBe('Use  here.')
    expect(stripDangerousHtml('x<a && once=1>0')).toBe('x<a && once=1>0')
    expect(stripDangerousHtml('if x<y and once=1>0 then')).toBe('if x<y and once=1>0 then')
    expect(stripDangerousHtml('<svg onload=alert(1)>safe')).toBe('safe')
    expect(stripDangerousHtml('<object data="x">safe')).toBe('safe')
    expect(stripDangerousHtml('<div x="1"onclick=alert(1)>ok')).toBe('ok')
  })

  it('Wave B: serves repeatable lunar and QR SVG cache outputs without locale or quiet-zone collisions', () => {
    const leapIso = '2025-07-26T12:00:00+08:00'
    const otherIso = '2027-01-15T12:00:00+08:00'
    const leapCn = formatCardTimestamp(leapIso, 'lunar', 'zh-CN')
    const leapTw = formatCardTimestamp(leapIso, 'lunar', 'zh-TW')
    const otherCn = formatCardTimestamp(otherIso, 'lunar', 'zh-CN')
    expect(leapCn).toContain('闰六月')
    expect(leapTw).toContain('閏六月')
    expect(leapTw).not.toBe(leapCn)
    expect(otherCn).not.toBe(leapCn)
    expect(formatCardTimestamp(leapIso, 'lunar', 'zh-CN')).toBe(leapCn)
    expect(formatCardTimestamp(leapIso, 'lunar', 'zh-TW')).toBe(leapTw)

    const qr = generateQrMatrix('https://example.com/cache-test')
    const svgQ0 = qrMatrixToSvgPath(qr, 0)
    const svgQ2 = qrMatrixToSvgPath(qr, 2)
    const svgQ4 = qrMatrixToSvgPath(qr, 4)
    expect(svgQ0.viewBox).toBe(`0 0 ${qr.size} ${qr.size}`)
    expect(svgQ2.viewBox).toBe(`0 0 ${qr.size + 4} ${qr.size + 4}`)
    expect(svgQ4.viewBox).toBe(`0 0 ${qr.size + 8} ${qr.size + 8}`)
    expect(svgQ2.path).not.toBe(svgQ0.path)
    expect(qrMatrixToSvgPath(qr, 2)).toEqual(svgQ2)
    expect(qrMatrixToSvgPath(qr, 4)).toEqual(svgQ4)
  })

  it('F-14: handles ___bold italic___ boundaries, literal dollar prose, and malformed HTML attr tokens', () => {
    expect(parseInline('___abc___')).toEqual([
      {
        type: 'strong',
        children: [{ type: 'em', children: [{ type: 'text', value: 'abc' }] }],
      },
    ])
    expect(parseInline('hello ___abc___ world')).toEqual([
      { type: 'text', value: 'hello ' },
      {
        type: 'strong',
        children: [{ type: 'em', children: [{ type: 'text', value: 'abc' }] }],
      },
      { type: 'text', value: ' world' },
    ])
    expect(parseInline('foo_bar_baz')).toEqual([{ type: 'text', value: 'foo_bar_baz' }])
    expect(parseInline('a__b__c')).toEqual([{ type: 'text', value: 'a__b__c' }])
    expect(parseInline('$100 and `plain`')).toEqual([{ type: 'text', value: '$100 and `plain`' }])

    expect(stripDangerousHtml('<img "" onerror=alert(1)>')).toBe('')
    expect(stripDangerousHtml('<img "" onerror=alert(1)>ok')).toBe('ok')
    expect(stripDangerousHtml('<img ""onerror=alert(1)>ok')).toBe('ok')
    expect(stripDangerousHtml('<img "foo" onclick=alert(1)>safe')).toBe('safe')
    expect(stripDangerousHtml('<a < b> and x < 3')).toBe('<a < b> and x < 3')
    expect(stripDangerousHtml('<a href="https://example.com/onload=1">link</a>')).toBe(
      '<a href="https://example.com/onload=1">link</a>',
    )
  })
})
