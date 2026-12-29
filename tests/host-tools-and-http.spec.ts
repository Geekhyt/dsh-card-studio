import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { PassThrough, Readable } from 'node:stream'
import { afterEach, describe, expect, it } from 'vitest'
import { isBlockedSystemPathForPlatform } from '../src/host/fs-security.ts'
import {
  createCardHttpHandler,
  type HostPeer,
  isAllowedOrigin,
  isLoopbackReq,
} from '../src/host/http-routes.ts'
import { CardStore, sanitizeFileName } from '../src/host/store.ts'
import { apply, type ConnectionService } from '../src/index.ts'
import { API_ROUTES } from '../src/shared/constants.ts'
import { createDefaultCard, DEFAULT_BRAND, migrateCardDocument } from '../src/shared/schema.ts'
import { TIANGUANG_THEMES } from '../src/shared/themes.ts'

const IS_POSIX =
  process.platform !== 'win32' && (typeof process.getuid !== 'function' || process.getuid() !== 0)
const SUPPORTS_POSIX_SYMLINKS = process.platform !== 'win32'
const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!
    rmSync(d, { recursive: true, force: true })
  }
})

async function invokeHandler(
  handler: (req: IncomingMessage, res: ServerResponse, peer?: HostPeer) => Promise<void>,
  options: {
    readonly method?: string
    readonly url: string
    readonly body?: unknown
    readonly rawBody?: string
    readonly headers?: Record<string, string>
    readonly peer?: HostPeer
  },
): Promise<{ readonly status: number; readonly json: Record<string, unknown> }> {
  const payload =
    options.rawBody !== undefined
      ? options.rawBody
      : options.body !== undefined
        ? JSON.stringify(options.body)
        : ''
  const req = Readable.from(
    payload ? [Buffer.from(payload, 'utf8')] : [],
  ) as unknown as IncomingMessage
  req.method = options.method ?? 'GET'
  req.url = options.url
  req.headers = {
    host: '127.0.0.1:18992',
    ...(options.headers ?? {}),
  }
  Object.defineProperty(req, 'socket', { value: { remoteAddress: '127.0.0.1' } })

  let status = 200
  let out = ''
  const resObj = {
    headersSent: false,
    writableEnded: false,
    set statusCode(v: number) {
      status = v
    },
    get statusCode() {
      return status
    },
    setHeader() {},
    end(chunk?: string | Buffer) {
      if (chunk) out += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : chunk
      resObj.writableEnded = true
    },
  }
  const res = resObj as unknown as ServerResponse

  await handler(req, res, options.peer)
  return { status, json: out ? (JSON.parse(out) as Record<string, unknown>) : {} }
}

async function invokeRawHandler(
  handler: (req: IncomingMessage, res: ServerResponse) => Promise<void>,
  options: {
    readonly method?: string
    readonly url: string
    readonly headers?: Record<string, string>
  },
): Promise<{
  readonly status: number
  readonly headers: Record<string, string>
  readonly body: Buffer
}> {
  const req = Readable.from([]) as unknown as IncomingMessage
  req.method = options.method ?? 'GET'
  req.url = options.url
  req.headers = { host: '127.0.0.1:18992', ...(options.headers ?? {}) }
  Object.defineProperty(req, 'socket', { value: { remoteAddress: '127.0.0.1' } })
  let status = 200
  const headers: Record<string, string> = {}
  const chunks: Buffer[] = []
  const resObj = {
    headersSent: false,
    writableEnded: false,
    set statusCode(v: number) {
      status = v
    },
    get statusCode() {
      return status
    },
    setHeader(name: string, val: string | number | readonly string[]) {
      headers[name.toLowerCase()] = Array.isArray(val) ? val.join(', ') : String(val)
    },
    end(chunk?: string | Buffer) {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8'))
      resObj.writableEnded = true
    },
  }
  const res = resObj as unknown as ServerResponse
  await handler(req, res)
  return { status, headers, body: Buffer.concat(chunks) }
}

describe('host store and authenticated HTTP routes', () => {
  it('persists cards, recovers corrupted JSON from .bak, and respects readOnly mode', () => {
    const home = makeTempDir('fc-home-')
    const ws = makeTempDir('fc-ws-')
    const store = new CardStore({ dshHome: home, defaultWorkspaceDir: ws })

    const card = createDefaultCard({ title: '测试卡片', markdown: '内容一' })
    const saved1 = store.saveCard(card)
    expect(saved1.persisted).toBe(true)
    expect(existsSync(saved1.path)).toBe(true)

    const saved2 = store.saveCard({ ...saved1.card, title: '测试卡片 V2' })
    expect(existsSync(`${saved2.path}.bak`)).toBe(true)

    writeFileSync(saved2.path, '{corrupt json', 'utf8')
    const freshStore = new CardStore({ dshHome: home, defaultWorkspaceDir: ws })
    const recovered = freshStore.getCard(card.id)
    expect(recovered).not.toBeNull()
    expect(recovered!.title).toBe('测试卡片')

    const roStore = new CardStore({ dshHome: home, defaultWorkspaceDir: ws, readOnly: true })
    const roSaved = roStore.saveCard(createDefaultCard({ title: '只读卡', markdown: '内存' }))
    expect(roSaved.persisted).toBe(false)
    expect(roSaved.readOnly).toBe(true)
  })

  it('enforces auth/origin and serves card CRUD, duplicate, delete, export save, and 404 on unknown routes', async () => {
    expect(isAllowedOrigin('http://127.0.0.1:18992', '127.0.0.1:18992', 'same-origin')).toBe(true)
    expect(isAllowedOrigin('dsh-app://desktop', '127.0.0.1:18992', '')).toBe(true)
    expect(isAllowedOrigin('https://evil.example.com', '127.0.0.1:18992', 'cross-site')).toBe(false)

    const home = makeTempDir('fc-home-')
    const ws = makeTempDir('fc-ws-')
    const store = new CardStore({ dshHome: home, defaultWorkspaceDir: ws })
    const handler = createCardHttpHandler({
      store,
      checkAuth: (req) => (req.headers['x-reject'] ? 401 : undefined),
    })

    const unauth = await invokeHandler(handler, {
      url: API_ROUTES.health,
      headers: { 'x-reject': '1' },
    })
    expect(unauth.status).toBe(401)

    const card = createDefaultCard({ title: 'HTTP Card', markdown: 'Body text' })
    const saveRes = await invokeHandler(handler, {
      method: 'POST',
      url: API_ROUTES.cards,
      body: { card },
    })
    expect(saveRes.status).toBe(200)
    expect(saveRes.json.ok).toBe(true)

    const dupRes = await invokeHandler(handler, {
      method: 'POST',
      url: `${API_ROUTES.cards}/duplicate`,
      body: { id: card.id },
    })
    expect(dupRes.status).toBe(200)
    expect(dupRes.json.ok).toBe(true)

    const listRes = await invokeHandler(handler, {
      method: 'GET',
      url: API_ROUTES.cards,
    })
    expect(listRes.status).toBe(200)
    expect(Array.isArray(listRes.json.cards) && listRes.json.cards.length).toBe(2)

    const delRes = await invokeHandler(handler, {
      method: 'DELETE',
      url: `${API_ROUTES.cards}?id=${encodeURIComponent(card.id)}`,
    })
    expect(delRes.status).toBe(200)
    expect(delRes.json.deleted).toBe(true)

    const exportRes = await invokeHandler(handler, {
      method: 'POST',
      url: API_ROUTES.exportSave,
      body: {
        title: 'HTTP Card',
        pageIndex: 1,
        ext: 'png',
        base64Data: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString(
          'base64',
        ),
      },
    })
    expect(exportRes.status).toBe(200)
    expect(String(exportRes.json.relativePath)).toContain('cards/exports/')

    const removedLinkRes = await invokeHandler(handler, {
      method: 'POST',
      url: '/api/card-studio/link/parse',
      body: { url: 'https://example.com' },
    })
    expect(removedLinkRes.status).toBe(404)
  })

  it('sanitizes, caps, and persists savedCustomSizes and validates defaultSize in CardStore', () => {
    const home = makeTempDir('fc-home-')
    const ws = makeTempDir('fc-ws-')
    const store = new CardStore({ dshHome: home, defaultWorkspaceDir: ws })

    const updated = store.updateSettings({
      defaultSize: '5:4',
      savedCustomSizes: [
        { id: 'a', label: 'A', width: 100, height: 9000 },
        { id: 'b', label: 'B', width: 1240, height: 1754 },
        { id: 'dup', label: 'Dup', width: 1240, height: 1754 },
        { id: 'c', label: 'C', width: 1440, height: 1080 },
        { id: 'd', label: 'D', width: 1800, height: 1000 },
        { id: 'e', label: 'E', width: 1242, height: 2690 },
        { id: 'f', label: 'F', width: 800, height: 600 },
        { id: 'g', label: 'Overflow', width: 900, height: 700 },
      ],
    })
    expect(updated.defaultSize).toBe('5:4')
    expect(updated.savedCustomSizes).toHaveLength(6)
    expect(updated.savedCustomSizes![0]).toEqual({ id: 'a', label: 'A', width: 240, height: 4096 })
    expect(updated.savedCustomSizes!.some((s) => s.id === 'dup')).toBe(false)
    expect(updated.savedCustomSizes!.some((s) => s.id === 'g')).toBe(false)
    expect(JSON.parse(JSON.stringify(updated))).toStrictEqual(updated)

    const reloaded = new CardStore({ dshHome: home, defaultWorkspaceDir: ws }).getSettings()
    expect(reloaded.defaultSize).toBe('5:4')
    expect(reloaded.savedCustomSizes).toEqual(updated.savedCustomSizes)
  })

  it('blocks SVG uploads, validates raster magic bytes, confines workspaceDir, and enforces fail-closed auth', async () => {
    const home = makeTempDir('fc-sec-home-')
    const wsA = makeTempDir('fc-sec-wsA-')
    const wsB = makeTempDir('fc-sec-wsB-')
    const store = new CardStore({ dshHome: home, defaultWorkspaceDir: wsA })
    const handler = createCardHttpHandler({ store })

    expect(isAllowedOrigin('http://127.0.0.1:9999', '127.0.0.1:18992', 'same-origin')).toBe(false)
    expect(isAllowedOrigin('dsh-app://desktop', '127.0.0.1:18992', 'cross-site')).toBe(false)
    expect(isLoopbackReq({ socket: { remoteAddress: '' } } as unknown as IncomingMessage)).toBe(
      false,
    )

    const healthRes = await invokeHandler(handler, { url: API_ROUTES.health })
    expect(healthRes.status).toBe(200)
    expect(existsSync(join(wsA, 'cards'))).toBe(false)

    const svgDataUrl = `data:image/svg+xml;base64,${Buffer.from('<svg onload="alert(1)"/>').toString('base64')}`
    const svgRes = await invokeHandler(handler, {
      method: 'POST',
      url: API_ROUTES.assets,
      body: { dataUrl: svgDataUrl },
    })
    expect(svgRes.status).toBe(400)

    const fakePngDataUrl = `data:image/png;base64,${Buffer.from('<svg/>').toString('base64')}`
    const fakePngRes = await invokeHandler(handler, {
      method: 'POST',
      url: API_ROUTES.assets,
      body: { dataUrl: fakePngDataUrl },
    })
    expect(fakePngRes.status).toBe(400)

    const realPngBuf = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00])
    const realPngRes = await invokeHandler(handler, {
      method: 'POST',
      url: API_ROUTES.assets,
      body: {
        dataUrl: `data:image/png;base64,${realPngBuf.toString('base64')}`,
        workspaceDir: wsB,
      },
    })
    expect(realPngRes.status).toBe(200)
    expect(String(realPngRes.json.urlPath)).toMatch(/^\/api\/card-studio\/assets\/[0-9a-f]+\.png$/)

    const headersOut: Record<string, string> = {}
    const getAssetReq = Readable.from([]) as unknown as IncomingMessage
    getAssetReq.method = 'GET'
    getAssetReq.url = String(realPngRes.json.urlPath)
    getAssetReq.headers = { host: '127.0.0.1:18992' }
    Object.defineProperty(getAssetReq, 'socket', { value: { remoteAddress: '127.0.0.1' } })
    let binStatus = 0
    const getAssetResObj = {
      headersSent: false,
      writableEnded: false,
      set statusCode(v: number) {
        binStatus = v
      },
      get statusCode() {
        return binStatus
      },
      setHeader(k: string, v: string | number) {
        headersOut[k.toLowerCase()] = String(v)
      },
      end() {
        getAssetResObj.writableEnded = true
      },
    }
    await handler(getAssetReq, getAssetResObj as unknown as ServerResponse)
    expect(binStatus).toBe(200)
    expect(headersOut['content-security-policy']).toBe("default-src 'none'; sandbox")

    const etcRes = await invokeHandler(handler, {
      url: `${API_ROUTES.health}?workspace=${encodeURIComponent('/etc')}`,
    })
    expect(etcRes.status).toBe(403)

    const missingWsRes = await invokeHandler(handler, {
      url: `${API_ROUTES.health}?workspace=${encodeURIComponent(join(wsA, 'does-not-exist-xyz'))}`,
    })
    expect(missingWsRes.status).toBe(403)

    const badJsonReq = Readable.from([Buffer.from('{not valid json')]) as unknown as IncomingMessage
    badJsonReq.method = 'POST'
    badJsonReq.url = API_ROUTES.cards
    badJsonReq.headers = { host: '127.0.0.1:18992' }
    Object.defineProperty(badJsonReq, 'socket', { value: { remoteAddress: '127.0.0.1' } })
    let badJsonStatus = 0
    const badJsonResObj = {
      headersSent: false,
      writableEnded: false,
      set statusCode(v: number) {
        badJsonStatus = v
      },
      get statusCode() {
        return badJsonStatus
      },
      setHeader() {},
      end() {
        badJsonResObj.writableEnded = true
      },
    }
    await handler(badJsonReq, badJsonResObj as unknown as ServerResponse)
    expect(badJsonStatus).toBe(400)

    const roStore = new CardStore({ dshHome: home, defaultWorkspaceDir: wsA, readOnly: true })
    roStore.saveCard(createDefaultCard({ id: 'card_ws_a', title: 'Only A' }), wsA)
    expect(roStore.listCards({ workspaceDir: wsA }).map((c) => c.id)).toContain('card_ws_a')
    expect(roStore.listCards({ workspaceDir: wsB }).map((c) => c.id)).not.toContain('card_ws_a')

    const migrated = migrateCardDocument({
      id: 'sec_card',
      content: {
        markdown: 'ok',
        images: [
          { id: 'bad', src: svgDataUrl },
          { id: 'bad2', src: 'https://evil.example/a.png' },
          { id: 'good', src: String(realPngRes.json.urlPath) },
        ],
      },
      overrides: {
        padding: 'compact',
        background: { type: 'image', dataUrl: svgDataUrl, blur: 0, dim: 0 },
      },
    })
    expect(migrated).not.toBeNull()
    expect(migrated!.content.images.map((i) => i.id)).toEqual(['good'])
    expect(migrated!.overrides?.background).toBeUndefined()
    expect(JSON.parse(JSON.stringify(migrated))).toStrictEqual(migrated)

    let registeredHandler: ((req: IncomingMessage, res: ServerResponse) => Promise<void>) | null =
      null
    let requestedDeps: string[] = []
    const fakeCtx = {
      inject(deps: string[], fn: (c: unknown) => void) {
        requestedDeps = deps
        fn({
          webServer: {
            register(route: {
              handler: (req: IncomingMessage, res: ServerResponse) => Promise<void>
            }) {
              registeredHandler = route.handler
              return () => {}
            },
          },
          connection: {},
          effect(cb: () => () => void) {
            cb()
          },
        })
      },
    }
    apply(fakeCtx as unknown as Parameters<typeof apply>[0], { dshHome: home })
    expect(requestedDeps).toEqual(['webServer', 'connection'])
    expect(registeredHandler).not.toBeNull()
    const failClosedRes = await invokeHandler(registeredHandler!, { url: API_ROUTES.health })
    expect(failClosedRes.status).toBe(401)
  })

  it('duplicateCard appends localized Copy or 副本 suffix to title and pages[0].title', () => {
    const home = makeTempDir('fc-dup-home-')
    const ws = makeTempDir('fc-dup-ws-')
    const store = new CardStore({ dshHome: home, defaultWorkspaceDir: ws })
    const saved = store.saveCard(createDefaultCard({ title: 'Weekly Note', markdown: 'Body' }))

    const zhDup = store.duplicateCard(saved.card.id)
    expect(zhDup).not.toBeNull()
    expect(zhDup!.card.title).toBe('Weekly Note (副本)')
    expect(zhDup!.card.content.pages[0]?.title).toBe('Weekly Note (副本)')

    store.updateSettings({ language: 'en' })
    const enDup = store.duplicateCard(saved.card.id)
    expect(enDup).not.toBeNull()
    expect(enDup!.card.title).toBe('Weekly Note (Copy)')
    expect(enDup!.card.content.pages[0]?.title).toBe('Weekly Note (Copy)')
  })

  it('sanitizes brands and all UserSettings fields on read and write (F-02)', async () => {
    const home = makeTempDir('fc-f02-home-')
    const ws = makeTempDir('fc-f02-ws-')
    mkdirSync(join(home, 'card-studio'), { recursive: true })
    writeFileSync(
      join(home, 'card-studio', 'settings.json'),
      JSON.stringify({
        schema: 99,
        language: 'fr',
        storageMode: 'cloud',
        defaultTemplate: 'evil_tpl',
        defaultTheme: '',
        defaultExportFormat: 'bmp',
        defaultExportScale: 9,
        pasteHintSeen: 'yes',
        activeBrandId: 'missing',
        brands: [
          'not-an-object',
          {
            id: 'b1',
            avatarImage: 'data:image/svg+xml;base64,PHN2Zy8+',
            avatarMode: 'script',
            avatarShape: 'star',
            accentColor: 'javascript:alert(1)',
          },
          {
            id: 'b1',
            author: 123,
            avatarImage: 'https://evil.example/avatar.png',
          },
        ],
      }),
      'utf8',
    )

    const store = new CardStore({ dshHome: home, defaultWorkspaceDir: ws })
    const loaded = store.getSettings()
    expect(loaded.language).toBe('auto')
    expect(loaded.storageMode).toBe('workspace')
    expect(loaded.defaultTemplate).toBe('article')
    expect(loaded.defaultTheme).toBe('tianguang/chenwu')
    expect(loaded.defaultExportFormat).toBe('png')
    expect(loaded.defaultExportScale).toBe(3)
    expect(loaded.pasteHintSeen).toBe(false)
    expect(loaded.brands).toHaveLength(2)
    expect(loaded.brands[0]?.id).toBe('b1')
    expect(loaded.brands[0]?.author).toBe(DEFAULT_BRAND.author)
    expect(loaded.brands[0]?.avatarImage).toBeNull()
    expect(loaded.brands[0]?.avatarMode).toBe('text')
    expect(loaded.brands[0]?.avatarShape).toBe('circle')
    expect(loaded.brands[0]?.accentColor).toBe(DEFAULT_BRAND.accentColor)
    expect(loaded.brands[1]?.id).not.toBe('b1')
    expect(loaded.brands[1]?.author).toBe(DEFAULT_BRAND.author)
    expect(loaded.brands[1]?.avatarImage).toBeNull()
    expect(loaded.activeBrandId).toBe('b1')
    expect(JSON.parse(JSON.stringify(loaded))).toStrictEqual(loaded)

    const updated = store.updateSettings({
      language: 'bad' as unknown as 'auto',
      defaultTemplate: 'bad' as unknown as 'article',
      defaultExportFormat: 'gif' as unknown as 'png',
      defaultExportScale: 4 as unknown as 3,
      storageMode: 's3' as unknown as 'workspace',
      pasteHintSeen: 'nope' as unknown as boolean,
      brands: [
        {
          id: 'b_valid',
          name: 'Valid',
          author: undefined as unknown as string,
          handle: '@ok',
          avatarText: 'V',
          avatarImage: 'javascript:alert(1)',
          accentColor: '#abc',
          defaultTheme: '',
          defaultFontPair: '',
        },
      ],
    })
    expect(updated.language).toBe('auto')
    expect(updated.defaultTemplate).toBe('article')
    expect(updated.defaultExportFormat).toBe('png')
    expect(updated.defaultExportScale).toBe(3)
    expect(updated.storageMode).toBe('workspace')
    expect(updated.pasteHintSeen).toBe(false)
    expect(updated.brands[0]?.author).toBe(DEFAULT_BRAND.author)
    expect(updated.brands[0]?.avatarImage).toBeNull()
    expect(updated.brands[0]?.accentColor).toBe('#AABBCC')

    const v2Home = makeTempDir('fc-v2-home-')
    mkdirSync(join(v2Home, 'card-studio'), { recursive: true })
    writeFileSync(
      join(v2Home, 'card-studio', 'settings.json'),
      JSON.stringify({
        defaultTimestamp: 'iso',
        defaultTemplate: 'post',
        brands: [{ id: 'sq', name: 'Sq', avatarShape: 'square' }],
      }),
      'utf8',
    )
    const v2Store = new CardStore({ dshHome: v2Home, defaultWorkspaceDir: ws })
    const v2Loaded = v2Store.getSettings()
    expect(v2Loaded.defaultTimestamp).toBe('date')
    expect(v2Loaded.defaultTemplate).toBe('post')
    expect(v2Loaded.brands[0]?.avatarShape).toBe('square')
    expect(JSON.parse(JSON.stringify(v2Loaded))).toStrictEqual(v2Loaded)

    const v2Updated = v2Store.updateSettings({ defaultTimestamp: 'lunar' })
    expect(v2Updated.defaultTimestamp).toBe('lunar')
    expect(JSON.parse(JSON.stringify(v2Updated))).toStrictEqual(v2Updated)

    const v2Invalid = v2Store.updateSettings({
      defaultTimestamp: 'bogus' as unknown as 'date',
    })
    expect(v2Invalid.defaultTimestamp).toBe('lunar')
    expect(JSON.parse(JSON.stringify(v2Invalid))).toStrictEqual(v2Invalid)

    const legacyCodeHome = makeTempDir('fc-legacy-code-home-')
    mkdirSync(join(legacyCodeHome, 'card-studio'), { recursive: true })
    writeFileSync(
      join(legacyCodeHome, 'card-studio', 'settings.json'),
      JSON.stringify({ defaultTemplate: 'code' }),
      'utf8',
    )
    const legacyCodeStore = new CardStore({ dshHome: legacyCodeHome, defaultWorkspaceDir: ws })
    expect(legacyCodeStore.getSettings().defaultTemplate).toBe('article')
  })

  it('blocks case-insensitive macOS system paths and falls back blocked defaultWorkspace (F-03)', async () => {
    const home = makeTempDir('fc-f03-home-')
    const rootFallbackStore = new CardStore({ dshHome: home, defaultWorkspaceDir: '/' })
    expect(rootFallbackStore.getDefaultWorkspace()).toBe(resolve(join(home, 'card-studio')))

    const handler = createCardHttpHandler({ store: rootFallbackStore })
    const slashRes = await invokeHandler(handler, {
      url: `${API_ROUTES.health}?workspace=${encodeURIComponent('/')}`,
    })
    expect(slashRes.status).toBe(403)

    if (process.platform === 'darwin') {
      const lowerSys = await invokeHandler(handler, {
        url: `${API_ROUTES.health}?workspace=${encodeURIComponent('/system')}`,
      })
      expect(lowerSys.status).toBe(403)

      const lowerLib = await invokeHandler(handler, {
        url: `${API_ROUTES.health}?workspace=${encodeURIComponent('/library')}`,
      })
      expect(lowerLib.status).toBe(403)
    }
  })

  it('migrates storageMode safely by updatedAt, backs up overwritten cards, and copies missing assets (F-11)', () => {
    const home = makeTempDir('fc-f11-home-')
    const ws = makeTempDir('fc-f11-ws-')
    const store = new CardStore({ dshHome: home, defaultWorkspaceDir: ws })

    const wsCards = join(ws, 'cards')
    const globalCards = join(home, 'card-studio', 'cards')
    mkdirSync(join(wsCards, 'assets'), { recursive: true })
    mkdirSync(join(globalCards, 'assets'), { recursive: true })

    writeFileSync(
      join(wsCards, 'c_keep.card.json'),
      JSON.stringify(
        createDefaultCard({
          id: 'c_keep',
          title: 'Older Src',
          updatedAt: '2026-01-01T00:00:00.000Z',
        }),
      ),
    )
    writeFileSync(
      join(globalCards, 'c_keep.card.json'),
      JSON.stringify(
        createDefaultCard({
          id: 'c_keep',
          title: 'Newer Dest',
          updatedAt: '2026-02-01T00:00:00.000Z',
        }),
      ),
    )

    writeFileSync(
      join(wsCards, 'c_overwrite.card.json'),
      JSON.stringify(
        createDefaultCard({
          id: 'c_overwrite',
          title: 'Newer Src',
          updatedAt: '2026-03-01T00:00:00.000Z',
        }),
      ),
    )
    writeFileSync(
      join(globalCards, 'c_overwrite.card.json'),
      JSON.stringify(
        createDefaultCard({
          id: 'c_overwrite',
          title: 'Older Dest',
          updatedAt: '2026-01-01T00:00:00.000Z',
        }),
      ),
    )

    writeFileSync(join(wsCards, 'assets', 'new_asset.png'), 'NEW_PNG')
    writeFileSync(join(wsCards, 'assets', '.DS_Store'), 'JUNK')
    mkdirSync(join(wsCards, 'assets', 'nested'), { recursive: true })
    writeFileSync(join(wsCards, 'assets', 'existing.png'), 'SRC_SHOULD_NOT_OVERWRITE')
    writeFileSync(join(globalCards, 'assets', 'existing.png'), 'DEST_EXISTING')

    store.updateSettings({ storageMode: 'global' }, { migrateCards: true })

    const keepDest = JSON.parse(readFileSync(join(globalCards, 'c_keep.card.json'), 'utf8')) as {
      title: string
    }
    expect(keepDest.title).toBe('Newer Dest')

    const overwriteDest = JSON.parse(
      readFileSync(join(globalCards, 'c_overwrite.card.json'), 'utf8'),
    ) as { title: string }
    const overwriteBak = JSON.parse(
      readFileSync(join(globalCards, 'c_overwrite.card.json.bak'), 'utf8'),
    ) as { title: string }
    expect(overwriteDest.title).toBe('Newer Src')
    expect(overwriteBak.title).toBe('Older Dest')

    expect(readFileSync(join(globalCards, 'assets', 'new_asset.png'), 'utf8')).toBe('NEW_PNG')
    expect(readFileSync(join(globalCards, 'assets', 'existing.png'), 'utf8')).toBe('DEST_EXISTING')
    expect(existsSync(join(globalCards, 'assets', '.DS_Store'))).toBe(false)
    expect(existsSync(join(globalCards, 'assets', 'nested'))).toBe(false)
  })

  it('enforces READ_ONLY_WORKSPACE (403) on saveAsset, deleteFont, and clearFonts in forcedReadOnly mode (F-12)', async () => {
    const home = makeTempDir('fc-f12-home-')
    const ws = makeTempDir('fc-f12-ws-')
    const roStore = new CardStore({ dshHome: home, defaultWorkspaceDir: ws, readOnly: true })
    const handler = createCardHttpHandler({ store: roStore })
    const pngB64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]).toString(
      'base64',
    )

    expect(() => roStore.saveAsset(`data:image/png;base64,${pngB64}`)).toThrow(
      'READ_ONLY_WORKSPACE',
    )
    expect(() => roStore.deleteFont('font_1')).toThrow('READ_ONLY_WORKSPACE')
    expect(() => roStore.clearFonts()).toThrow('READ_ONLY_WORKSPACE')

    const assetRes = await invokeHandler(handler, {
      method: 'POST',
      url: API_ROUTES.assets,
      body: { dataUrl: `data:image/png;base64,${pngB64}` },
    })
    expect(assetRes.status).toBe(403)
    expect(assetRes.json.error).toBe('READ_ONLY_WORKSPACE')

    const delFontRes = await invokeHandler(handler, {
      method: 'DELETE',
      url: `${API_ROUTES.fonts}?id=font_1`,
    })
    expect(delFontRes.status).toBe(403)

    const clearFontsRes = await invokeHandler(handler, {
      method: 'DELETE',
      url: `${API_ROUTES.fonts}?id=__all__`,
    })
    expect(clearFontsRes.status).toBe(403)
  })

  it('skips corrupt font entries, preserves .bak on recovery, and checks atomicWriteText return (F-14, F-24a, F-26b)', async () => {
    const home = makeTempDir('fc-f14-home-')
    const ws = makeTempDir('fc-f14-ws-')
    const fontsDir = join(home, 'card-studio', 'fonts')
    mkdirSync(fontsDir, { recursive: true })
    writeFileSync(join(fontsDir, 'font_good.woff2'), Buffer.from('wOF2test'))
    writeFileSync(
      join(fontsDir, 'index.json'),
      JSON.stringify([
        { id: 'broken_no_file' },
        { id: 123, family: 'BadId', fileName: 'font_good.woff2' },
        {
          id: 'font_good',
          family: 'GoodFont',
          fileName: 'font_good.woff2',
          format: 'woff2',
          sizeBytes: 8,
          addedAt: '2026-01-01T00:00:00.000Z',
        },
      ]),
    )

    const store = new CardStore({ dshHome: home, defaultWorkspaceDir: ws })
    const fontList = store.listFonts()
    expect(fontList.fonts).toHaveLength(1)
    expect(fontList.fonts[0]?.id).toBe('font_good')

    const card = createDefaultCard({ id: 'c_bak_preserve', title: 'V1', markdown: 'Body' })
    const s1 = store.saveCard(card)
    const s2 = store.saveCard({ ...s1.card, title: 'V2' })
    writeFileSync(s2.path, '{corrupt json', 'utf8')
    const recovered = new CardStore({ dshHome: home, defaultWorkspaceDir: ws }).getCard(card.id)
    expect(recovered?.title).toBe('V1')
    const bakAfter = JSON.parse(readFileSync(`${s2.path}.bak`, 'utf8')) as { title: string }
    expect(bakAfter.title).toBe('V1')

    expect(store.getCard('///')).toBeNull()
    expect(store.duplicateCard('///')).toBeNull()
    expect(store.deleteCard('///')).toBe(false)

    const handler = createCardHttpHandler({ store })
    const dupBadId = await invokeHandler(handler, {
      method: 'POST',
      url: `${API_ROUTES.cards}/duplicate`,
      body: { id: '///' },
    })
    expect(dupBadId.status).toBe(404)

    expect(isAllowedOrigin('http://127.0.0.1', '127.0.0.1:18992', 'same-origin')).toBe(false)
    expect(isAllowedOrigin('https://127.0.0.1', '127.0.0.1:18992', 'same-origin')).toBe(false)
    expect(isAllowedOrigin('http://127.0.0.1:18992', '', 'same-origin')).toBe(false)
    expect(isAllowedOrigin('http://127.0.0.1', '127.0.0.1', 'same-origin')).toBe(true)

    const bigZipHeader = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0]).toString('base64')
    const bigBody = JSON.stringify({
      title: 'big',
      pageIndex: 1,
      ext: 'zip',
      base64Data: `${bigZipHeader}${'A'.repeat(37 * 1024 * 1024 - bigZipHeader.length)}`,
    })
    const bigReq = Readable.from([Buffer.from(bigBody, 'utf8')]) as unknown as IncomingMessage
    bigReq.method = 'POST'
    bigReq.url = API_ROUTES.exportSave
    bigReq.headers = { host: '127.0.0.1:18992' }
    Object.defineProperty(bigReq, 'socket', { value: { remoteAddress: '127.0.0.1' } })
    let bigStatus = 0
    const bigResObj = {
      headersSent: false,
      writableEnded: false,
      set statusCode(v: number) {
        bigStatus = v
      },
      get statusCode() {
        return bigStatus
      },
      setHeader() {},
      end() {
        bigResObj.writableEnded = true
      },
    }
    await handler(bigReq, bigResObj as unknown as ServerResponse)
    expect(bigStatus).toBe(200)

    if (IS_POSIX) {
      const exportsDir = join(ws, 'cards', 'exports')
      mkdirSync(exportsDir, { recursive: true })
      chmodSync(exportsDir, 0o555)
      try {
        const roExportRes = await invokeHandler(handler, {
          method: 'POST',
          url: API_ROUTES.exportSave,
          body: {
            title: 'blocked-export',
            pageIndex: 1,
            ext: 'png',
            base64Data: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString(
              'base64',
            ),
          },
        })
        expect(roExportRes.status).toBe(403)
        expect(roExportRes.json.error).toBe('READ_ONLY_WORKSPACE')
      } finally {
        chmodSync(exportsDir, 0o755)
      }
    }

    const writeFailHome = makeTempDir('fc-wf-home-')
    const writeFailStore = new CardStore({ dshHome: writeFailHome, defaultWorkspaceDir: ws })
    mkdirSync(join(writeFailHome, 'card-studio', 'settings.json'), { recursive: true })
    expect(() => writeFailStore.updateSettings({ language: 'en' })).toThrow('WRITE_FAILED')
    expect(writeFailStore.getSettings().language).toBe('auto')

    const validTheme = {
      schema: 1,
      id: 'custom/test_wf',
      name: { 'zh-CN': '测试', en: 'Test' },
      series: 'custom',
      tone: 'light',
      ink: '#111111',
      inkMuted: '#666666',
      accent: '#C8452D',
      surface: { fill: '#FFFFFF', opacity: 0.9 },
      background: { type: 'solid', color: '#F5F5F5' },
    }
    const wfRoot = join(writeFailHome, 'card-studio')
    const okTheme = writeFailStore.importCustomTheme(validTheme)
    expect(okTheme.ok).toBe(true)
    const realFontB64 = Buffer.from('wOF2fontdata').toString('base64')
    const importedFont = writeFailStore.importFont({
      family: 'FailTest',
      fileName: 'failtest.woff2',
      base64Data: realFontB64,
    })

    if (IS_POSIX) {
      chmodSync(wfRoot, 0o555)
      chmodSync(join(wfRoot, 'fonts'), 0o555)
      try {
        expect(() =>
          writeFailStore.importCustomTheme({ ...validTheme, id: 'custom/test_wf2' }),
        ).toThrow('READ_ONLY_WORKSPACE')
        expect(writeFailStore.getCustomThemes().map((t) => t.id)).toEqual(['custom/test_wf'])

        expect(() => writeFailStore.deleteCustomTheme('custom/test_wf')).toThrow(
          'READ_ONLY_WORKSPACE',
        )
        expect(writeFailStore.getCustomThemes().map((t) => t.id)).toEqual(['custom/test_wf'])

        expect(() => writeFailStore.deleteFont(importedFont.id)).toThrow('READ_ONLY_WORKSPACE')
        expect(writeFailStore.listFonts().fonts.map((f) => f.id)).toEqual([importedFont.id])
      } finally {
        chmodSync(join(wfRoot, 'fonts'), 0o755)
        chmodSync(wfRoot, 0o755)
      }
    }

    const wfFontsHome = makeTempDir('fc-wffont-home-')
    const wfFontsStore = new CardStore({ dshHome: wfFontsHome, defaultWorkspaceDir: ws })
    mkdirSync(join(wfFontsHome, 'card-studio', 'fonts', 'index.json'), { recursive: true })
    expect(() =>
      wfFontsStore.importFont({
        family: 'OrphanFont',
        fileName: 'orphan.woff2',
        base64Data: realFontB64,
      }),
    ).toThrow('WRITE_FAILED')
    expect(
      existsSync(join(wfFontsHome, 'card-studio', 'fonts')) &&
        wfFontsStore.listFonts().fonts.length === 0,
    ).toBe(true)
  })

  it('blocks workspace subdirectory symlink escapes, maps read-only font/settings errors to 403 without path leaks, aborts failed migrations, and hardens API inputs and filenames', async () => {
    const home = makeTempDir('fc-w2-home-')
    const ws = makeTempDir('fc-w2-ws-')
    const outside = makeTempDir('fc-w2-out-')
    const pngDataUrl = `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString('base64')}`
    if (SUPPORTS_POSIX_SYMLINKS) {
      const seedCard = createDefaultCard({ id: 'c_escape', title: 'Escape', markdown: 'Secret' })
      writeFileSync(join(outside, 'c_escape.card.json'), JSON.stringify(seedCard))
      writeFileSync(
        join(outside, 'leak.png'),
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      )
      symlinkSync(outside, join(ws, 'cards'))

      const store = new CardStore({ dshHome: home, defaultWorkspaceDir: ws })
      const handler = createCardHttpHandler({ store })

      expect(() => store.listCards({ workspaceDir: ws })).toThrow()
      expect(() => store.getCard('c_escape', ws)).toThrow()
      expect(() => store.saveCard(seedCard, ws)).toThrow()
      expect(() => store.duplicateCard('c_escape', ws)).toThrow()
      expect(() => store.deleteCard('c_escape', ws)).toThrow()
      expect(() =>
        store.saveExportFile({
          title: 'x',
          pageIndex: 1,
          ext: 'png',
          base64Data: 'QQ==',
          workspaceDir: ws,
        }),
      ).toThrow()

      const listEscapeRes = await invokeHandler(handler, {
        url: `${API_ROUTES.cards}?workspace=${encodeURIComponent(ws)}`,
      })
      expect(listEscapeRes.status).toBe(403)

      const wsSub = makeTempDir('fc-w2-sub-')
      mkdirSync(join(wsSub, 'cards'), { recursive: true })
      symlinkSync(outside, join(wsSub, 'cards', 'assets'))
      expect(() => store.saveAsset(pngDataUrl, wsSub)).toThrow()
      expect(() => store.readAsset('leak.png', wsSub)).toThrow()

      const wsLinkBlocked = join(outside, 'link-to-etc')
      symlinkSync('/etc', wsLinkBlocked)
      const blockedWsStore = new CardStore({ dshHome: home, defaultWorkspaceDir: wsLinkBlocked })
      expect(blockedWsStore.getDefaultWorkspace()).toBe(blockedWsStore.globalRoot)
      const blockedWsRes = await invokeHandler(handler, {
        url: `${API_ROUTES.health}?workspace=${encodeURIComponent(wsLinkBlocked)}`,
      })
      expect(blockedWsRes.status).toBe(403)

      const realGlobStore = new CardStore({ dshHome: home, defaultWorkspaceDir: wsLinkBlocked })
      expect(realGlobStore.getDefaultWorkspace()).toBe(realpathSync(join(home, 'card-studio')))
    }

    const cleanWs = makeTempDir('fc-w2-clean-')
    const assetStore = new CardStore({ dshHome: home, defaultWorkspaceDir: cleanWs })
    const savedAsset = assetStore.saveAsset(pngDataUrl)!
    expect(assetStore.readAsset(`../${savedAsset.fileName}`)).toBeNull()
    expect(assetStore.readAsset(`sub/${savedAsset.fileName}`)).toBeNull()
    expect(assetStore.readAsset(`sub\\${savedAsset.fileName}`)).toBeNull()

    const woffB64 = Buffer.from('wOF2testfont').toString('base64')
    const addedFont = assetStore.importFont({
      family: 'SecFont',
      fileName: 'sec.woff2',
      base64Data: woffB64,
    })
    expect(assetStore.readFontFile(`../${addedFont.fileName}`)).toBeNull()
    expect(assetStore.readFontFile(`sub/${addedFont.fileName}`)).toBeNull()
    expect(assetStore.readFontFile(`sub\\${addedFont.fileName}`)).toBeNull()

    const assetHandler = createCardHttpHandler({ store: assetStore })

    const assetSubGet = await invokeHandler(assetHandler, {
      url: `${API_ROUTES.assets}/sub/${savedAsset.fileName}`,
    })
    expect(assetSubGet.status).toBe(404)

    const fontSubGet = await invokeHandler(assetHandler, {
      url: `${API_ROUTES.fonts}/sub/${addedFont.fileName}`,
    })
    expect(fontSubGet.status).toBe(404)

    const nullCardRes = await invokeHandler(assetHandler, {
      method: 'POST',
      url: API_ROUTES.cards,
      body: { card: null },
    })
    expect(nullCardRes.status).toBe(400)

    const wsOnlyRes = await invokeHandler(assetHandler, {
      method: 'POST',
      url: API_ROUTES.cards,
      body: { workspaceDir: cleanWs },
    })
    expect(wsOnlyRes.status).toBe(400)
    expect(assetStore.listCards({ workspaceDir: cleanWs })).toHaveLength(0)

    for (const badIdx of [-1, 1.5, 'bad', null]) {
      const badExp = await invokeHandler(assetHandler, {
        method: 'POST',
        url: API_ROUTES.exportSave,
        body: { title: 'ok', pageIndex: badIdx, ext: 'png', base64Data: 'QQ==' },
      })
      expect(badExp.status).toBe(400)
    }

    const validZipB64 = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0]).toString('base64')
    for (const badTitle of ['..', '.', '   ']) {
      const exp = assetStore.saveExportFile({
        title: badTitle,
        pageIndex: 1,
        ext: 'zip',
        base64Data: validZipB64,
      })
      expect(exp.relativePath).toMatch(/^cards\/exports\/方寸卡片-\d{4}-\d{2}-\d{2}\.zip$/)
    }

    if (IS_POSIX) {
      const roHome = makeTempDir('fc-w2-rofont-')
      const roFontStore = new CardStore({ dshHome: roHome, defaultWorkspaceDir: cleanWs })
      const roFont = roFontStore.importFont({
        family: 'RoFont',
        fileName: 'ro.woff2',
        base64Data: woffB64,
      })
      const roHandler = createCardHttpHandler({ store: roFontStore })
      const roGlob = realpathSync(join(roHome, 'card-studio'))
      chmodSync(join(roGlob, 'fonts'), 0o555)
      chmodSync(roGlob, 0o555)
      try {
        const postFontRo = await invokeHandler(roHandler, {
          method: 'POST',
          url: API_ROUTES.fonts,
          body: {
            family: 'NewRo',
            fileName: 'newro.woff2',
            base64Data: Buffer.from('wOF2other').toString('base64'),
          },
        })
        expect(postFontRo.status).toBe(403)
        expect(postFontRo.json.error).toBe('READ_ONLY_WORKSPACE')

        const delFontRo = await invokeHandler(roHandler, {
          method: 'DELETE',
          url: `${API_ROUTES.fonts}?id=${encodeURIComponent(roFont.id)}`,
        })
        expect(delFontRo.status).toBe(403)
        expect(delFontRo.json.error).toBe('READ_ONLY_WORKSPACE')

        const clearFontsRo = await invokeHandler(roHandler, {
          method: 'DELETE',
          url: `${API_ROUTES.fonts}?id=__all__`,
        })
        expect(clearFontsRo.status).toBe(403)
        expect(clearFontsRo.json.error).toBe('READ_ONLY_WORKSPACE')
      } finally {
        chmodSync(roGlob, 0o755)
        chmodSync(join(roGlob, 'fonts'), 0o755)
      }
    }

    const leakHome = makeTempDir('fc-w2-leak-')
    const leakStore = new CardStore({ dshHome: leakHome, defaultWorkspaceDir: cleanWs })
    mkdirSync(join(leakHome, 'card-studio', 'settings.json'), { recursive: true })
    const leakHandler = createCardHttpHandler({ store: leakStore })
    const err500Res = await invokeHandler(leakHandler, {
      method: 'POST',
      url: API_ROUTES.settings,
      body: { settings: { language: 'en' } },
    })
    expect(err500Res.status).toBe(500)
    expect(err500Res.json.error).toBe('Internal server error')
    expect(String(err500Res.json.error)).not.toContain(leakHome)

    const migHome = makeTempDir('fc-w2-mig-')
    const migWs = makeTempDir('fc-w2-migws-')
    const migStore = new CardStore({ dshHome: migHome, defaultWorkspaceDir: migWs })
    migStore.saveCard(createDefaultCard({ id: 'c_mig_1', title: 'Stay' }))
    mkdirSync(join(migHome, 'card-studio'), { recursive: true })
    writeFileSync(join(migHome, 'card-studio', 'cards'), 'blocking-file', 'utf8')
    expect(() =>
      migStore.updateSettings({ storageMode: 'global' }, { migrateCards: true }),
    ).toThrow()
    expect(migStore.getSettings().storageMode).toBe('workspace')

    const blankBrandSettings = migStore.updateSettings({
      brands: [{ ...DEFAULT_BRAND, id: 'b_blank', name: '   ', author: '作者' }],
      activeBrandId: 'b_blank',
    })
    expect(blankBrandSettings.brands[0]?.name).toBe(DEFAULT_BRAND.name)
  })

  it('W5: rejects dangling symlinks, guards .bak symlinks, keeps readOnly=false on non-readonly save errors, rejects symlinked fonts/settings/themes, and maps non-readonly export dir errors to WRITE_FAILED', async () => {
    const outside = makeTempDir('fc-w5-out-')
    const outsideSecret = join(outside, 'secret.txt')
    writeFileSync(outsideSecret, 'KEEP_SECRET', 'utf8')

    const cleanHome = makeTempDir('fc-w5-cleanhome-')
    const ws = makeTempDir('fc-w5-ws-')
    const store = new CardStore({ dshHome: cleanHome, defaultWorkspaceDir: ws })
    const handler = createCardHttpHandler({ store })

    if (SUPPORTS_POSIX_SYMLINKS) {
      const dHome = makeTempDir('fc-w5-dhome-')
      symlinkSync(join(outside, 'missing-global'), join(dHome, 'card-studio'))
      const danglingGlobalStore = new CardStore({ dshHome: dHome, defaultWorkspaceDir: ws })
      expect(() => danglingGlobalStore.getSettings()).toThrow('INVALID_PATH')
      expect(() => danglingGlobalStore.listCards()).toThrow('INVALID_PATH')

      const danglingWs = join(outside, 'dangling-ws')
      symlinkSync(join(outside, 'missing-ws'), danglingWs)
      const danglingWsStore = new CardStore({
        dshHome: cleanHome,
        defaultWorkspaceDir: danglingWs,
      })
      expect(() => danglingWsStore.listCards()).toThrow('INVALID_PATH')

      const cBak = createDefaultCard({ id: 'c_w5_bak', title: 'V1', markdown: 'Body' })
      const s1 = store.saveCard(cBak)
      symlinkSync(outsideSecret, `${s1.path}.bak`)
      expect(() => store.saveCard({ ...s1.card, title: 'V2' })).toThrow('INVALID_PATH')
      expect(readFileSync(outsideSecret, 'utf8')).toBe('KEEP_SECRET')

      store.updateSettings({ language: 'zh-CN' })
      const globDir = realpathSync(join(cleanHome, 'card-studio'))
      symlinkSync(outsideSecret, join(globDir, 'settings.json.bak'))
      expect(() => store.updateSettings({ language: 'en' })).toThrow('INVALID_PATH')
      expect(readFileSync(outsideSecret, 'utf8')).toBe('KEEP_SECRET')
    }

    const dirFailCardPath = join(ws, 'cards', 'c_w5_dir_fail.card.json')
    mkdirSync(join(dirFailCardPath, 'nested'), { recursive: true })
    const failCard = createDefaultCard({ id: 'c_w5_dir_fail', title: 'DirFail' })
    const saveFailRes = store.saveCard(failCard)
    expect(saveFailRes.persisted).toBe(false)
    expect(saveFailRes.readOnly).toBe(false)

    const httpFailRes = await invokeHandler(handler, {
      method: 'POST',
      url: API_ROUTES.cards,
      body: { card: failCard },
    })
    expect(httpFailRes.status).toBe(500)
    expect(httpFailRes.json.readOnly).toBe(false)

    if (SUPPORTS_POSIX_SYMLINKS) {
      const fontHome = makeTempDir('fc-w5-fonthome-')
      const fontDir = join(fontHome, 'card-studio', 'fonts')
      mkdirSync(fontDir, { recursive: true })
      const outsideFont = join(outside, 'leak.woff2')
      writeFileSync(outsideFont, 'wOF2leak')
      symlinkSync(outsideFont, join(fontDir, 'font_leak.woff2'))
      writeFileSync(
        join(fontDir, 'index.json'),
        JSON.stringify([
          {
            id: 'font_leak',
            family: 'LeakFont',
            fileName: 'font_leak.woff2',
            format: 'woff2',
            sizeBytes: 8,
            addedAt: '2026-01-01T00:00:00.000Z',
          },
        ]),
      )
      const fontStore = new CardStore({ dshHome: fontHome, defaultWorkspaceDir: ws })
      expect(() => fontStore.listFonts()).toThrow('INVALID_PATH')

      const linkHome = makeTempDir('fc-w5-linkhome-')
      mkdirSync(join(linkHome, 'card-studio'), { recursive: true })
      const outsideJson = join(outside, 'leak.json')
      writeFileSync(outsideJson, JSON.stringify({ language: 'en' }))
      symlinkSync(outsideJson, join(linkHome, 'card-studio', 'settings.json'))
      symlinkSync(outsideJson, join(linkHome, 'card-studio', 'themes.json'))
      const linkStore = new CardStore({ dshHome: linkHome, defaultWorkspaceDir: ws })
      expect(() => linkStore.getSettings()).toThrow('INVALID_PATH')
      expect(() => linkStore.getCustomThemes()).toThrow('INVALID_PATH')
    }

    const expFileWs = makeTempDir('fc-w5-expfile-')
    mkdirSync(join(expFileWs, 'cards'), { recursive: true })
    writeFileSync(join(expFileWs, 'cards', 'exports'), 'file-blocker', 'utf8')
    const expStore = new CardStore({ dshHome: cleanHome, defaultWorkspaceDir: expFileWs })
    const validPngB64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString(
      'base64',
    )
    expect(() =>
      expStore.saveExportFile({
        title: 'x',
        pageIndex: 1,
        ext: 'png',
        base64Data: validPngB64,
      }),
    ).toThrow('WRITE_FAILED')
  })

  it('V3-M07: rolls back newly migrated cards and assets on mid-migration or settings.json write failure', () => {
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    const pngDataUrl = `data:image/png;base64,${pngBytes.toString('base64')}`

    const midHome = makeTempDir('fc-m07-midhome-')
    const midWs = makeTempDir('fc-m07-midws-')
    const midStore = new CardStore({ dshHome: midHome, defaultWorkspaceDir: midWs })
    midStore.saveCard(createDefaultCard({ id: 'c_m07_a', title: 'Alpha' }))
    midStore.saveCard(createDefaultCard({ id: 'c_m07_b', title: 'Beta' }))
    midStore.saveAsset(pngDataUrl)
    const preExistingDest = join(midHome, 'card-studio', 'cards', 'c_keep.card.json')
    mkdirSync(join(midHome, 'card-studio', 'cards'), { recursive: true })
    writeFileSync(
      preExistingDest,
      JSON.stringify(createDefaultCard({ id: 'c_keep', title: 'Keep' })),
    )
    writeFileSync(join(midHome, 'card-studio', 'cards', 'assets'), 'blocking-file', 'utf8')

    expect(() =>
      midStore.updateSettings({ storageMode: 'global' }, { migrateCards: true }),
    ).toThrow('MIGRATION_FAILED')
    expect(existsSync(join(midHome, 'card-studio', 'cards', 'c_m07_a.card.json'))).toBe(false)
    expect(existsSync(join(midHome, 'card-studio', 'cards', 'c_m07_b.card.json'))).toBe(false)
    expect(existsSync(preExistingDest)).toBe(true)

    const settingsFailHome = makeTempDir('fc-m07-sfailhome-')
    const settingsFailWs = makeTempDir('fc-m07-sfailws-')
    const settingsFailStore = new CardStore({
      dshHome: settingsFailHome,
      defaultWorkspaceDir: settingsFailWs,
    })
    settingsFailStore.saveCard(createDefaultCard({ id: 'c_m07_c', title: 'Gamma' }))
    const assetC = settingsFailStore.saveAsset(pngDataUrl)!
    mkdirSync(join(settingsFailHome, 'card-studio', 'settings.json'), { recursive: true })

    expect(() =>
      settingsFailStore.updateSettings({ storageMode: 'global' }, { migrateCards: true }),
    ).toThrow('WRITE_FAILED')
    expect(existsSync(join(settingsFailHome, 'card-studio', 'cards', 'c_m07_c.card.json'))).toBe(
      false,
    )
    expect(
      existsSync(join(settingsFailHome, 'card-studio', 'cards', 'assets', assetC.fileName)),
    ).toBe(false)
    expect(settingsFailStore.getSettings().storageMode).toBe('workspace')
  })

  it('V3-L01, V3-L02, V3-L03, V3-L04: masks TypeError as 500, handles orphaned .bak and read-only deleteCard, blocks built-in theme shadowing, and prefixes Windows reserved export stems', async () => {
    const home = makeTempDir('fc-l-home-')
    const ws = makeTempDir('fc-l-ws-')
    const store = new CardStore({ dshHome: home, defaultWorkspaceDir: ws })

    const throwingStore = Object.assign(
      Object.create(Object.getPrototypeOf(store)) as CardStore,
      store,
      {
        listCards() {
          throw new TypeError("Cannot read properties of undefined (reading 'secretInternal')")
        },
      },
    )
    const throwingHandler = createCardHttpHandler({ store: throwingStore })
    const typeErrRes = await invokeHandler(throwingHandler, {
      method: 'GET',
      url: API_ROUTES.cards,
    })
    expect(typeErrRes.status).toBe(500)
    expect(typeErrRes.json.error).toBe('Internal server error')
    expect(String(typeErrRes.json.error)).not.toContain('secretInternal')

    const badJsonRes = await invokeHandler(throwingHandler, {
      method: 'POST',
      url: API_ROUTES.cards,
      headers: { 'content-type': 'application/json' },
      rawBody: '{bad-json',
    })
    expect(badJsonRes.status).toBe(400)

    const bakCard = createDefaultCard({ id: 'c_orphan_bak', title: 'Orphan' })
    const savedBakCard = store.saveCard(bakCard)
    store.saveCard({ ...savedBakCard.card, title: 'Orphan2' })
    rmSync(savedBakCard.path)
    expect(existsSync(`${savedBakCard.path}.bak`)).toBe(true)
    expect(store.deleteCard('c_orphan_bak')).toBe(true)
    expect(existsSync(`${savedBakCard.path}.bak`)).toBe(false)

    const roCard = store.saveCard(createDefaultCard({ id: 'c_ro_del', title: 'Locked' }))
    const forcedRoStore = new CardStore({ dshHome: home, defaultWorkspaceDir: ws, readOnly: true })
    expect(() => forcedRoStore.deleteCard(roCard.card.id)).toThrow('READ_ONLY_WORKSPACE')
    const cardsDir = join(ws, 'cards')
    const handler = createCardHttpHandler({ store })
    if (IS_POSIX) {
      chmodSync(cardsDir, 0o555)
      try {
        expect(() => store.deleteCard(roCard.card.id)).toThrow('READ_ONLY_WORKSPACE')
        const roDelRes = await invokeHandler(handler, {
          method: 'DELETE',
          url: `${API_ROUTES.cards}?id=${encodeURIComponent(roCard.card.id)}`,
        })
        expect(roDelRes.status).toBe(403)
        expect(roDelRes.json.error).toBe('READ_ONLY_WORKSPACE')
      } finally {
        chmodSync(cardsDir, 0o755)
      }
    }

    const builtinShadow = {
      ...TIANGUANG_THEMES[0]!,
      name: { 'zh-CN': 'Shadow', en: 'Shadow' },
    }
    const shadowImport = store.importCustomTheme(builtinShadow)
    expect(shadowImport.ok).toBe(false)
    const shadowHttpRes = await invokeHandler(handler, {
      method: 'POST',
      url: API_ROUTES.themes,
      body: { theme: builtinShadow },
    })
    expect(shadowHttpRes.status).toBe(400)

    expect(sanitizeFileName('CON', 'card')).toBe('_CON')
    expect(sanitizeFileName('nul.zip', 'card')).toBe('_nul.zip')
    expect(sanitizeFileName('CONSOLE', 'card')).toBe('CONSOLE')

    const zipMagicB64 = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0]).toString('base64')
    const pngMagicB64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString(
      'base64',
    )

    const conZip = store.saveExportFile({
      title: 'CON',
      pageIndex: 1,
      ext: 'zip',
      base64Data: zipMagicB64,
    })
    expect(conZip.relativePath).toBe('cards/exports/_CON.zip')

    const nulZip = store.saveExportFile({
      title: 'nul.zip',
      pageIndex: 1,
      ext: 'zip',
      base64Data: zipMagicB64,
    })
    expect(nulZip.relativePath).toBe('cards/exports/_nul.zip.zip')

    const comPng = store.saveExportFile({
      title: 'COM1',
      pageIndex: 1,
      ext: 'png',
      base64Data: pngMagicB64,
    })
    expect(comPng.relativePath).toBe('cards/exports/_COM1-01.png')

    const comPg9 = store.saveExportFile({
      title: 'COM1',
      pageIndex: 9,
      ext: 'png',
      base64Data: pngMagicB64,
    })
    expect(comPg9.relativePath).toBe('cards/exports/_COM1-09.png')

    const comPg10 = store.saveExportFile({
      title: 'COM1',
      pageIndex: 10,
      ext: 'png',
      base64Data: pngMagicB64,
    })
    expect(comPg10.relativePath).toBe('cards/exports/_COM1-10.png')

    const fallbackPng = store.saveExportFile({
      title: '   ',
      pageIndex: 1,
      ext: 'png',
      base64Data: pngMagicB64,
    })
    expect(fallbackPng.relativePath).toMatch(/^cards\/exports\/方寸卡片-\d{4}-\d{2}-\d{2}-01\.png$/)

    const blankFontEntry = store.importFont({
      family: '   ',
      fileName: 'fallback.ttf',
      base64Data: Buffer.from([0x00, 0x01, 0x00, 0x00, 0, 0, 0, 0]).toString('base64'),
    })
    expect(blankFontEntry.family).toMatch(/^CustomFont_[0-9a-f]{6}$/)

    const punctFontEntry = store.importFont({
      family: '"\';{}<>()',
      fileName: 'punct.ttf',
      base64Data: Buffer.from([0x00, 0x01, 0x00, 0x00, 1, 0, 0, 0]).toString('base64'),
    })
    expect(punctFontEntry.family).toMatch(/^CustomFont_[0-9a-f]{6}$/)
  })

  it('Wave B: invalidates listCards cache on same-size external overwrite, deletion, and symlink replacement, and serves 304 Not Modified on matching ETag', async () => {
    const home = makeTempDir('fc-wb-home-')
    const ws = makeTempDir('fc-wb-ws-')
    const outside = makeTempDir('fc-wb-out-')
    const store = new CardStore({ dshHome: home, defaultWorkspaceDir: ws })

    const saved = store.saveCard(
      createDefaultCard({ id: 'c_wb_cache', title: 'AlphaTitle', markdown: 'BodyLine' }),
    )
    expect(store.listCards().map((c) => c.title)).toEqual(['AlphaTitle'])

    const rawBefore = readFileSync(saved.path, 'utf8')
    const sizeBefore = statSync(saved.path).size
    const parsedBefore = JSON.parse(rawBefore) as {
      content: { pages: Array<Record<string, unknown>> }
    }
    const mutatedJson = JSON.stringify({
      ...parsedBefore,
      title: 'BetaTitleX',
      updatedAt: '2099-01-01T00:00:00.000Z',
      content: {
        ...parsedBefore.content,
        pages: parsedBefore.content.pages.map((pg, idx) =>
          idx === 0 ? { ...pg, title: 'BetaTitleX' } : pg,
        ),
      },
    })
    expect(Buffer.byteLength(mutatedJson, 'utf8')).toBe(sizeBefore)
    writeFileSync(saved.path, mutatedJson, 'utf8')
    const bumpedTime = new Date(statSync(saved.path).mtimeMs + 2000)
    utimesSync(saved.path, bumpedTime, bumpedTime)
    expect(statSync(saved.path).size).toBe(sizeBefore)

    expect(store.listCards().map((c) => c.title)).toEqual(['BetaTitleX'])

    rmSync(saved.path)
    expect(store.listCards()).toHaveLength(0)

    if (SUPPORTS_POSIX_SYMLINKS) {
      const outsideSecret = join(outside, 'secret.card.json')
      writeFileSync(outsideSecret, mutatedJson, 'utf8')
      symlinkSync(outsideSecret, saved.path)
      expect(() => store.listCards()).toThrow('INVALID_PATH')
      rmSync(saved.path)
    }

    const pngB64 = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4,
    ]).toString('base64')
    const asset = store.saveAsset(`data:image/png;base64,${pngB64}`)!
    const font = store.importFont({
      family: 'WaveBFont',
      fileName: 'waveb.woff2',
      base64Data: Buffer.from('wOF2waveb').toString('base64'),
    })
    const handler = createCardHttpHandler({ store })

    const assetRes = await invokeRawHandler(handler, {
      url: `${API_ROUTES.assets}/${asset.fileName}`,
    })
    expect(assetRes.status).toBe(200)
    expect(assetRes.headers.etag).toMatch(/^W\/"\d+-\d+"$/)
    expect(assetRes.headers['cache-control']).toContain('max-age=3600')
    expect(assetRes.headers['x-content-type-options']).toBe('nosniff')
    expect(assetRes.headers['content-security-policy']).toContain('sandbox')
    expect(assetRes.body.length).toBeGreaterThan(0)

    const asset304 = await invokeRawHandler(handler, {
      url: `${API_ROUTES.assets}/${asset.fileName}`,
      headers: { 'if-none-match': assetRes.headers.etag! },
    })
    expect(asset304.status).toBe(304)
    expect(asset304.headers.etag).toBe(assetRes.headers.etag)
    expect(asset304.body.length).toBe(0)

    const fontRes = await invokeRawHandler(handler, {
      url: `${API_ROUTES.fonts}/${font.fileName}`,
    })
    expect(fontRes.status).toBe(200)
    expect(fontRes.headers.etag).toMatch(/^W\/"\d+-\d+"$/)

    const font304 = await invokeRawHandler(handler, {
      url: `${API_ROUTES.fonts}/${font.fileName}`,
      headers: { 'if-none-match': fontRes.headers.etag! },
    })
    expect(font304.status).toBe(304)
    expect(font304.body.length).toBe(0)
  })

  it('Wave C-1: evicts deleted cached cards despite uncached corrupt, dir, or forcedReadOnly .bak-only files', () => {
    const home1 = makeTempDir('fc-wc-f1-home-')
    const ws1 = makeTempDir('fc-wc-f1-ws-')
    const store1 = new CardStore({ dshHome: home1, defaultWorkspaceDir: ws1 })
    const savedA = store1.saveCard(createDefaultCard({ id: 'c_wc_a', title: 'CardA' }))
    expect(store1.listCards().map((c) => c.id)).toEqual(['c_wc_a'])
    rmSync(savedA.path)
    writeFileSync(join(ws1, 'cards', 'bad.card.json'), '{broken', 'utf8')
    expect(store1.listCards()).toEqual([])

    const savedB = store1.saveCard(createDefaultCard({ id: 'c_wc_b', title: 'CardB' }))
    expect(store1.listCards().map((c) => c.id)).toEqual(['c_wc_b'])
    rmSync(savedB.path)
    rmSync(join(ws1, 'cards', 'bad.card.json'))
    mkdirSync(join(ws1, 'cards', 'dir.card.json'), { recursive: true })
    expect(store1.listCards()).toEqual([])

    rmSync(join(ws1, 'cards', 'dir.card.json'), { recursive: true, force: true })
    const savedC1 = store1.saveCard(createDefaultCard({ id: 'c_wc_c', title: 'CardCBak' }))
    store1.saveCard({ ...savedC1.card, title: 'CardCPrimary' })
    writeFileSync(savedC1.path, '{corrupt', 'utf8')
    const savedD = store1.saveCard(createDefaultCard({ id: 'c_wc_d', title: 'CardD' }))
    const roStore = new CardStore({ dshHome: home1, defaultWorkspaceDir: ws1, readOnly: true })
    expect(
      roStore
        .listCards()
        .map((c) => c.id)
        .sort(),
    ).toEqual(['c_wc_c', 'c_wc_d'])
    rmSync(savedD.path)
    expect(roStore.listCards().map((c) => c.id)).toEqual(['c_wc_c'])
  })

  it('Wave C-3: invalidates listFonts cache when previously missing entry is created or symlinked', () => {
    const fontHome = makeTempDir('fc-wc-f3-home-')
    const fontWs = makeTempDir('fc-wc-f3-ws-')
    const fontsDir = join(fontHome, 'card-studio', 'fonts')
    mkdirSync(fontsDir, { recursive: true })
    const f1Bytes = Buffer.from([0x00, 0x01, 0x00, 0x00, 1, 2, 3, 4])
    const f2Bytes = Buffer.from([0x00, 0x01, 0x00, 0x00, 5, 6, 7, 8, 9])
    writeFileSync(join(fontsDir, 'f1.ttf'), f1Bytes)
    writeFileSync(
      join(fontsDir, 'index.json'),
      JSON.stringify([
        {
          id: 'f1',
          family: 'FontOne',
          fileName: 'f1.ttf',
          format: 'truetype',
          sizeBytes: f1Bytes.length,
          addedAt: '2026-01-01T00:00:00.000Z',
        },
        {
          id: 'f2',
          family: 'FontTwo',
          fileName: 'f2.ttf',
          format: 'truetype',
          sizeBytes: f2Bytes.length,
          addedAt: '2026-01-01T00:00:00.000Z',
        },
      ]),
    )
    const fontStore = new CardStore({ dshHome: fontHome, defaultWorkspaceDir: fontWs })
    expect(fontStore.listFonts().fonts.map((f) => f.id)).toEqual(['f1'])
    expect(fontStore.listFonts().totalBytes).toBe(f1Bytes.length)

    writeFileSync(join(fontsDir, 'f2.ttf'), f2Bytes)
    const afterCreate = fontStore.listFonts()
    expect(afterCreate.fonts.map((f) => f.id)).toEqual(['f1', 'f2'])
    expect(afterCreate.totalBytes).toBe(f1Bytes.length + f2Bytes.length)

    if (SUPPORTS_POSIX_SYMLINKS) {
      rmSync(join(fontsDir, 'f2.ttf'))
      symlinkSync('/etc/passwd', join(fontsDir, 'f2.ttf'))
      expect(() => fontStore.listFonts()).toThrow('INVALID_PATH')
      rmSync(join(fontsDir, 'f2.ttf'))
    }
  })

  it('Wave C-4: avoids caching .bak under primary statSig when directory is OS-read-only', () => {
    const roBakHome = makeTempDir('fc-wc-f4-home-')
    const roBakWs = makeTempDir('fc-wc-f4-ws-')
    const roBakStore = new CardStore({ dshHome: roBakHome, defaultWorkspaceDir: roBakWs })
    const s1 = roBakStore.saveCard(createDefaultCard({ id: 'c_wc_bak', title: 'BakV1' }))
    const s2 = roBakStore.saveCard({ ...s1.card, title: 'BakV2' })
    writeFileSync(s2.path, '{corrupt', 'utf8')
    const bakPath = `${s2.path}.bak`
    const roCardsDir = join(roBakWs, 'cards')
    if (!IS_POSIX) {
      const forcedRoBakStore = new CardStore({
        dshHome: roBakHome,
        defaultWorkspaceDir: roBakWs,
        readOnly: true,
      })
      expect(forcedRoBakStore.listCards().map((c) => c.title)).toEqual(['BakV1'])
      const bakV3 = createDefaultCard({ id: 'c_wc_bak', title: 'BakV3' })
      writeFileSync(bakPath, JSON.stringify(bakV3), 'utf8')
      expect(forcedRoBakStore.listCards().map((c) => c.title)).toEqual(['BakV3'])
      rmSync(bakPath)
      expect(forcedRoBakStore.listCards()).toEqual([])
      return
    }
    chmodSync(roCardsDir, 0o555)
    try {
      expect(roBakStore.listCards().map((c) => c.title)).toEqual(['BakV1'])
      chmodSync(roCardsDir, 0o755)
      const bakV3 = createDefaultCard({ id: 'c_wc_bak', title: 'BakV3' })
      writeFileSync(bakPath, JSON.stringify(bakV3), 'utf8')
      chmodSync(roCardsDir, 0o555)
      expect(roBakStore.listCards().map((c) => c.title)).toEqual(['BakV3'])

      chmodSync(roCardsDir, 0o755)
      rmSync(bakPath)
      chmodSync(roCardsDir, 0o555)
      expect(roBakStore.listCards()).toEqual([])
    } finally {
      chmodSync(roCardsDir, 0o755)
    }
  })

  it('OSS hardening: allows Linux XDG .config/.local paths, still blocks .ssh/.aws/.git/.env, and enforces export magic bytes', async () => {
    const root = makeTempDir('fc-oss-xdg-')
    const xdgHome = join(root, '.local', 'share', 'dsh')
    const xdgWs = join(root, '.config', 'workspace')
    mkdirSync(xdgHome, { recursive: true })
    mkdirSync(xdgWs, { recursive: true })

    const store = new CardStore({ dshHome: xdgHome, defaultWorkspaceDir: xdgWs })
    const saved = store.saveCard(createDefaultCard({ id: 'c_xdg_1', title: 'XDG Safe' }))
    expect(saved.card.title).toBe('XDG Safe')
    expect(store.listCards()).toHaveLength(1)

    const handler = createCardHttpHandler({ store })
    for (const seg of ['.ssh', '.aws', '.git', '.env']) {
      const badDir = join(root, seg, 'sub')
      mkdirSync(badDir, { recursive: true })
      const res = await invokeHandler(handler, {
        url: `${API_ROUTES.cards}?workspace=${encodeURIComponent(badDir)}`,
      })
      expect(res.status, `${seg} must stay blocked`).toBe(403)
    }

    const fakePayload = Buffer.from('not-an-image-or-zip').toString('base64')
    for (const ext of ['png', 'jpg', 'webp', 'zip'] as const) {
      const res = await invokeHandler(handler, {
        method: 'POST',
        url: API_ROUTES.exportSave,
        body: { title: 'forged', pageIndex: 1, ext, base64Data: fakePayload },
      })
      expect(res.status, `forged ${ext} must be rejected`).toBe(400)
    }

    const jpgMagic = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]).toString('base64')
    const webpMagic = Buffer.from('RIFF\x12\x00\x00\x00WEBPVP8 ', 'latin1').toString('base64')
    const pngMagic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString(
      'base64',
    )
    const zipMagic = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0]).toString('base64')

    for (const [ext, data] of [
      ['png', pngMagic],
      ['jpg', jpgMagic],
      ['webp', webpMagic],
      ['zip', zipMagic],
    ] as const) {
      const okRes = await invokeHandler(handler, {
        method: 'POST',
        url: API_ROUTES.exportSave,
        body: { title: 'valid', pageIndex: 1, ext, base64Data: data },
      })
      expect(okRes.status, `valid ${ext} must succeed`).toBe(200)
    }

    const mismatchRes = await invokeHandler(handler, {
      method: 'POST',
      url: API_ROUTES.exportSave,
      body: { title: 'mismatch', pageIndex: 1, ext: 'png', base64Data: zipMagic },
    })
    expect(mismatchRes.status).toBe(400)
  })

  it('Unit 2: serves cross-host workspace assets via ?workspace=, truncates by code points, caps brands, rejects invalid font formats, rolls back overwritten migration files, and handles premature request close', async () => {
    const ws1 = makeTempDir('fc-u2-ws1-')
    const ws2 = makeTempDir('fc-u2-ws2-')
    const home1 = makeTempDir('fc-u2-h1-')
    const home2 = makeTempDir('fc-u2-h2-')
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])
    const store1 = new CardStore({ dshHome: home1, defaultWorkspaceDir: ws1 })
    const savedAsset = store1.saveAsset(`data:image/png;base64,${pngBytes.toString('base64')}`)!
    expect(savedAsset.urlPath).toBe(`/api/card-studio/assets/${savedAsset.fileName}`)

    const store2 = new CardStore({ dshHome: home2, defaultWorkspaceDir: ws2 })
    const handler2 = createCardHttpHandler({ store: store2 })

    const noWsRes = await invokeRawHandler(handler2, {
      url: `${API_ROUTES.assets}/${savedAsset.fileName}`,
    })
    expect(noWsRes.status).toBe(404)

    const withWsRes = await invokeRawHandler(handler2, {
      url: `${API_ROUTES.assets}/${savedAsset.fileName}?workspace=${encodeURIComponent(ws1)}`,
    })
    expect(withWsRes.status).toBe(200)
    expect(withWsRes.body.equals(pngBytes)).toBe(true)

    const emojiAuthor = `${'A'.repeat(79)}🎉`
    const emojiFamily = `${'B'.repeat(63)}🎉`
    const brandEmojiSettings = store2.updateSettings({
      brands: [{ ...DEFAULT_BRAND, id: 'b_emoji', author: emojiAuthor }],
    })
    expect(brandEmojiSettings.brands[0]?.author).toBe(emojiAuthor)
    expect(() => encodeURIComponent(brandEmojiSettings.brands[0]?.author ?? '')).not.toThrow()

    const importedFont = store2.importFont({
      family: emojiFamily,
      fileName: 'emoji-test.woff2',
      base64Data: Buffer.from('wOF2emoji').toString('base64'),
    })
    expect(importedFont.family).toBe(emojiFamily)
    expect(() => encodeURIComponent(importedFont.family)).not.toThrow()

    const manyBrands = Array.from({ length: 30 }, (_, i) => ({
      ...DEFAULT_BRAND,
      id: `brand_${i + 1}`,
      name: `Brand ${i + 1}`,
    }))
    const cappedSettings = store2.updateSettings({ brands: manyBrands })
    expect(cappedSettings.brands).toHaveLength(24)

    const invalidSettingsRes = await invokeHandler(handler2, {
      method: 'POST',
      url: API_ROUTES.settings,
      body: { settings: 'not-an-object' },
    })
    expect(invalidSettingsRes.status).toBe(400)

    const arraySettingsRes = await invokeHandler(handler2, {
      method: 'POST',
      url: API_ROUTES.settings,
      body: { settings: [1, 2, 3] },
    })
    expect(arraySettingsRes.status).toBe(400)

    const fontsHome = makeTempDir('fc-u2-fonts-h-')
    const fontsWs = makeTempDir('fc-u2-fonts-ws-')
    const fontsDir = join(fontsHome, 'card-studio', 'fonts')
    mkdirSync(fontsDir, { recursive: true })
    writeFileSync(join(fontsDir, 'valid.woff2'), Buffer.from('wOF2good'))
    writeFileSync(join(fontsDir, 'badfmt.ttf'), Buffer.from([0, 1, 0, 0, 1, 2]))
    writeFileSync(
      join(fontsDir, 'index.json'),
      JSON.stringify([
        {
          id: 'font_bad_fmt',
          family: 'BadFormat',
          fileName: 'badfmt.ttf',
          format: 'exe',
          sizeBytes: 6,
          addedAt: '2026-01-01T00:00:00.000Z',
        },
        {
          id: 'font_no_added',
          family: 'FallbackAddedAt',
          fileName: 'valid.woff2',
          format: 'woff2',
          sizeBytes: 8,
        },
      ]),
    )
    const fontStore = new CardStore({ dshHome: fontsHome, defaultWorkspaceDir: fontsWs })
    const listedFonts = fontStore.listFonts()
    expect(listedFonts.fonts.map((f) => f.id)).toEqual(['font_no_added'])
    expect(typeof listedFonts.fonts[0]?.addedAt).toBe('string')
    expect(Number.isNaN(Date.parse(listedFonts.fonts[0]!.addedAt))).toBe(false)

    const migHome = makeTempDir('fc-u2-mig-h-')
    const migWs = makeTempDir('fc-u2-mig-ws-')
    const migStore = new CardStore({ dshHome: migHome, defaultWorkspaceDir: migWs })
    const globCardsDir = join(migHome, 'card-studio', 'cards')
    const wsCardsDir = join(migWs, 'cards')
    mkdirSync(globCardsDir, { recursive: true })
    mkdirSync(join(wsCardsDir, 'assets'), { recursive: true })

    const oldDestCard = createDefaultCard({
      id: 'c_ow_rollback',
      title: 'OldDestTitle',
      updatedAt: '2026-01-01T00:00:00.000Z',
    })
    const newSrcCard = createDefaultCard({
      id: 'c_ow_rollback',
      title: 'NewSrcTitle',
      updatedAt: '2026-02-01T00:00:00.000Z',
    })
    const destCardPath = join(globCardsDir, 'c_ow_rollback.card.json')
    writeFileSync(destCardPath, JSON.stringify(oldDestCard), 'utf8')
    writeFileSync(join(wsCardsDir, 'c_ow_rollback.card.json'), JSON.stringify(newSrcCard), 'utf8')
    writeFileSync(join(wsCardsDir, 'assets', 'sample.png'), pngBytes)
    writeFileSync(join(globCardsDir, 'assets'), 'block-dir-creation', 'utf8')

    expect(() =>
      migStore.updateSettings({ storageMode: 'global' }, { migrateCards: true }),
    ).toThrow('MIGRATION_FAILED')
    const restored = JSON.parse(readFileSync(destCardPath, 'utf8')) as { readonly title: string }
    expect(restored.title).toBe('OldDestTitle')
    expect(existsSync(`${destCardPath}.bak`)).toBe(false)

    const reqStream = new PassThrough() as unknown as PassThrough & IncomingMessage
    reqStream.method = 'POST'
    reqStream.url = API_ROUTES.cards
    reqStream.headers = { host: '127.0.0.1:18992' }
    Object.defineProperty(reqStream, 'complete', { value: false, configurable: true })
    Object.defineProperty(reqStream, 'socket', { value: { remoteAddress: '127.0.0.1' } })

    let closeStatus = 0
    let closeBody = ''
    const closeResObj = {
      headersSent: false,
      writableEnded: false,
      set statusCode(v: number) {
        closeStatus = v
      },
      get statusCode() {
        return closeStatus
      },
      setHeader() {},
      end(chunk?: string | Buffer) {
        if (chunk) closeBody += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : chunk
        closeResObj.writableEnded = true
      },
    }
    const closeRes = closeResObj as unknown as ServerResponse

    const closePending = handler2(reqStream, closeRes)
    reqStream.write('{"card":')
    reqStream.emit('close')
    await closePending
    expect(closeStatus).toBe(400)
    expect(JSON.parse(closeBody).error).toBe('BAD_JSON')
  })

  it('R2-P1-03: honors request locale on duplicate and export endpoints when settings.language is auto', async () => {
    const home = makeTempDir('fc-r2-p1-03-home-')
    const ws = makeTempDir('fc-r2-p1-03-ws-')
    const store = new CardStore({ dshHome: home, defaultWorkspaceDir: ws })
    expect(store.getSettings().language).toBe('auto')
    const saved = store.saveCard(
      createDefaultCard({ id: 'c_r2_dup', title: 'Weekly Note', markdown: 'Body' }),
    )
    const handler = createCardHttpHandler({ store })

    const dupEnRes = await invokeHandler(handler, {
      method: 'POST',
      url: `${API_ROUTES.cards}/duplicate`,
      body: { id: saved.card.id, locale: 'en' },
    })
    expect(dupEnRes.status).toBe(200)
    const dupEnCard = dupEnRes.json.card as {
      readonly title: string
      readonly content: { readonly pages: ReadonlyArray<{ readonly title: string }> }
    }
    expect(dupEnCard.title).toBe('Weekly Note (Copy)')
    expect(dupEnCard.content.pages[0]?.title).toBe('Weekly Note (Copy)')

    for (const body of [
      { id: saved.card.id, locale: 'zh-CN' },
      { id: saved.card.id, locale: 'zh-TW' },
      { id: saved.card.id },
      { id: saved.card.id, locale: 'fr' },
    ]) {
      const dupZhRes = await invokeHandler(handler, {
        method: 'POST',
        url: `${API_ROUTES.cards}/duplicate`,
        body,
      })
      expect(dupZhRes.status).toBe(200)
      const dupZhCard = dupZhRes.json.card as {
        readonly title: string
        readonly content: { readonly pages: ReadonlyArray<{ readonly title: string }> }
      }
      expect(dupZhCard.title).toBe('Weekly Note (副本)')
      expect(dupZhCard.content.pages[0]?.title).toBe('Weekly Note (副本)')
    }

    const pngMagicB64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString(
      'base64',
    )
    const expEnRes = await invokeHandler(handler, {
      method: 'POST',
      url: API_ROUTES.exportSave,
      body: { title: '', pageIndex: 1, ext: 'png', base64Data: pngMagicB64, locale: 'en' },
    })
    expect(expEnRes.status).toBe(200)
    expect(String(expEnRes.json.relativePath)).toMatch(
      /^cards\/exports\/card-studio-\d{4}-\d{2}-\d{2}-01\.png$/,
    )

    for (const locale of ['zh-CN', 'zh-TW', 'fr', undefined]) {
      const expZhRes = await invokeHandler(handler, {
        method: 'POST',
        url: API_ROUTES.exportSave,
        body: {
          title: '',
          pageIndex: 1,
          ext: 'png',
          base64Data: pngMagicB64,
          ...(locale ? { locale } : {}),
        },
      })
      expect(expZhRes.status).toBe(200)
      expect(String(expZhRes.json.relativePath)).toMatch(
        /^cards\/exports\/方寸卡片-\d{4}-\d{2}-\d{2}-01\.png$/,
      )
    }
  })

  it('R4-P1-02: blocks system paths using platform-specific win32 and posix rules without false positives', () => {
    for (const allowedWin of [
      'C:\\dev\\notes',
      'C:/dev/notes',
      'C:\\bin\\tools',
      'C:\\Library\\docs',
      'C:\\var\\app',
      'C:\\Users\\alice\\cards',
      '\\\\server\\share\\cards',
      '\\\\?\\C:\\dev\\notes',
    ]) {
      expect(isBlockedSystemPathForPlatform(allowedWin, 'win32'), allowedWin).toBe(false)
    }

    for (const blockedWin of [
      'C:\\',
      'C:',
      '/',
      '\\',
      '\\\\server',
      '\\\\server\\share',
      'C:\\Windows',
      'C:\\Windows\\System32',
      'c:/windows/system32',
      'C:\\Program Files\\App',
      'C:\\Program Files (x86)\\App',
      'C:\\ProgramData\\x',
      'C:\\System Volume Information',
      'C:\\$Recycle.Bin',
      '\\\\?\\C:\\Windows',
      '\\\\.\\PhysicalDrive0',
      'C:\\Users\\alice\\.ssh',
    ]) {
      expect(isBlockedSystemPathForPlatform(blockedWin, 'win32'), blockedWin).toBe(true)
    }

    for (const blockedPosix of [
      '/',
      '/dev/null',
      '/etc',
      '/etc/passwd',
      '/var/log',
      '/private/var/db',
      '/System/Library',
      '/Library/Preferences',
      '/usr/local',
      '/bin',
      '/root',
      '/Users/a/.ssh',
    ]) {
      expect(
        isBlockedSystemPathForPlatform(blockedPosix, 'darwin', '/var/folders/x'),
        blockedPosix,
      ).toBe(true)
      expect(isBlockedSystemPathForPlatform(blockedPosix, 'linux', '/tmp'), blockedPosix).toBe(true)
    }

    expect(isBlockedSystemPathForPlatform('/tmp/dsh-test', 'linux', '/tmp')).toBe(false)
    expect(
      isBlockedSystemPathForPlatform('/var/folders/x/dsh-ws', 'darwin', '/var/folders/x'),
    ).toBe(false)
    expect(isBlockedSystemPathForPlatform('/Users/alice/cards', 'darwin', '/var/folders/x')).toBe(
      false,
    )
  })

  it('R4-P2-03 & R4-P2-04: allows HTTPS default port origins, full 127.0.0.0/8 loopback sockets, and nested missing writable workspaces', () => {
    expect(isAllowedOrigin('https://localhost', 'localhost', 'same-origin')).toBe(true)
    expect(isAllowedOrigin('https://localhost:443', 'localhost', 'same-origin')).toBe(true)
    expect(isAllowedOrigin('https://localhost:8443', 'localhost', 'same-origin')).toBe(false)
    expect(isAllowedOrigin('http://localhost:443', 'localhost', 'same-origin')).toBe(false)
    expect(isAllowedOrigin('https://127.0.0.1', '127.0.0.1:18992', 'same-origin')).toBe(false)

    expect(
      isLoopbackReq({ socket: { remoteAddress: '127.0.0.2' } } as unknown as IncomingMessage),
    ).toBe(true)
    expect(
      isLoopbackReq({
        socket: { remoteAddress: '::ffff:127.0.0.2' },
      } as unknown as IncomingMessage),
    ).toBe(true)
    expect(isLoopbackReq({ socket: { remoteAddress: '::1' } } as unknown as IncomingMessage)).toBe(
      true,
    )
    expect(
      isLoopbackReq({ socket: { remoteAddress: '127.256.0.1' } } as unknown as IncomingMessage),
    ).toBe(false)
    expect(
      isLoopbackReq({ socket: { remoteAddress: '10.0.0.1' } } as unknown as IncomingMessage),
    ).toBe(false)

    const baseTmp = makeTempDir('fc-nested-ro-')
    const nestedHome = join(baseTmp, 'lvl1-home', 'lvl2-home')
    const nestedWs = join(baseTmp, 'lvl1-ws', 'lvl2-ws')
    const nestedStore = new CardStore({ dshHome: nestedHome, defaultWorkspaceDir: nestedWs })
    expect(nestedStore.isReadOnly()).toBe(false)

    if (IS_POSIX) {
      chmodSync(baseTmp, 0o555)
      try {
        expect(nestedStore.isReadOnly()).toBe(true)
      } finally {
        chmodSync(baseTmp, 0o755)
      }
    }
  })

  it('supports DSH 0.4+ peer/admit auth, legacy requestRejection auth, and registers auth: required', async () => {
    const home = makeTempDir('fc-auth-home-')
    const mountApply = (connection: ConnectionService) => {
      let registeredRoute: {
        readonly kind: string
        readonly path: string
        readonly auth?: string
        readonly handler: (
          req: IncomingMessage,
          res: ServerResponse,
          peer?: HostPeer,
        ) => Promise<void>
      } | null = null
      let requestedDeps: string[] = []
      const fakeCtx = {
        inject(deps: string[], fn: (c: unknown) => void) {
          requestedDeps = deps
          fn({
            webServer: {
              register(route: NonNullable<typeof registeredRoute>) {
                registeredRoute = route
                return () => {}
              },
            },
            connection,
            effect(cb: () => () => void) {
              cb()
            },
          })
        },
      }
      apply(fakeCtx as unknown as Parameters<typeof apply>[0], { dshHome: home })
      return { route: registeredRoute!, requestedDeps }
    }

    const peerMounted = mountApply({})
    expect(peerMounted.requestedDeps).toEqual(['webServer', 'connection'])
    expect(peerMounted.route.auth).toBe('required')
    expect(
      (await invokeHandler(peerMounted.route.handler, { url: API_ROUTES.health })).status,
    ).toBe(401)
    expect(
      (
        await invokeHandler(peerMounted.route.handler, {
          url: API_ROUTES.health,
          peer: { principal: { kind: 'owner' } },
        })
      ).status,
    ).toBe(200)
    const nonOwnerPeer = await invokeHandler(peerMounted.route.handler, {
      url: API_ROUTES.health,
      peer: { principal: { kind: 'guest' } },
    })
    expect(nonOwnerPeer.status).toBe(403)
    expect(nonOwnerPeer.json.error).toBe('Forbidden')
    const abortedOwner = await invokeHandler(peerMounted.route.handler, {
      url: API_ROUTES.health,
      peer: { principal: { kind: 'owner' }, signal: { aborted: true } },
    })
    expect(abortedOwner.status).toBe(401)
    expect(abortedOwner.json.error).toBe('Unauthorized')

    const seenAdmitReqs: Array<{
      readonly headers: IncomingMessage['headers']
      readonly method?: string
      readonly url: string
      readonly socket: IncomingMessage['socket']
    }> = []
    let nextAdmitResult: ReturnType<NonNullable<ConnectionService['admit']>> = {
      peer: { principal: { kind: 'owner' } },
    }
    const admitMounted = mountApply({
      admit(req) {
        seenAdmitReqs.push(req)
        return nextAdmitResult
      },
    })
    expect(admitMounted.route.auth).toBe('required')
    expect(
      (await invokeHandler(admitMounted.route.handler, { url: API_ROUTES.health })).status,
    ).toBe(200)
    expect(seenAdmitReqs).toHaveLength(1)
    expect(seenAdmitReqs[0]?.method).toBe('GET')
    expect(seenAdmitReqs[0]?.url).toBe(API_ROUTES.health)
    expect(seenAdmitReqs[0]?.headers.host).toBe('127.0.0.1:18992')
    expect(seenAdmitReqs[0]?.socket?.remoteAddress).toBe('127.0.0.1')

    nextAdmitResult = { peer: { principal: { kind: 'guest' } } }
    expect(
      (await invokeHandler(admitMounted.route.handler, { url: API_ROUTES.health })).status,
    ).toBe(403)

    nextAdmitResult = { rejection: 401 }
    expect(
      (await invokeHandler(admitMounted.route.handler, { url: API_ROUTES.health })).status,
    ).toBe(401)

    nextAdmitResult = { rejection: 403 }
    expect(
      (await invokeHandler(admitMounted.route.handler, { url: API_ROUTES.health })).status,
    ).toBe(403)

    nextAdmitResult = { rejection: 503 }
    const unavailable = await invokeHandler(admitMounted.route.handler, { url: API_ROUTES.health })
    expect(unavailable.status).toBe(503)
    expect(unavailable.json.error).toBe('Service Unavailable')

    nextAdmitResult = {
      rejection: 500 as unknown as 503,
      peer: { principal: { kind: 'owner' } },
    }
    expect(
      (await invokeHandler(admitMounted.route.handler, { url: API_ROUTES.health })).status,
    ).toBe(503)

    nextAdmitResult = undefined
    expect(
      (await invokeHandler(admitMounted.route.handler, { url: API_ROUTES.health })).status,
    ).toBe(401)

    nextAdmitResult = {}
    expect(
      (await invokeHandler(admitMounted.route.handler, { url: API_ROUTES.health })).status,
    ).toBe(401)

    const throwingAdmitMounted = mountApply({
      admit() {
        throw new Error('auth backend boom')
      },
    })
    expect(
      (await invokeHandler(throwingAdmitMounted.route.handler, { url: API_ROUTES.health })).status,
    ).toBe(503)

    let legacyRejection: 401 | 403 | 503 | undefined
    const legacyMounted = mountApply({
      requestRejection: () => legacyRejection,
    })
    expect(legacyMounted.route.auth).toBe('required')
    expect(
      (await invokeHandler(legacyMounted.route.handler, { url: API_ROUTES.health })).status,
    ).toBe(200)
    legacyRejection = 401
    expect(
      (await invokeHandler(legacyMounted.route.handler, { url: API_ROUTES.health })).status,
    ).toBe(401)
    legacyRejection = 403
    expect(
      (await invokeHandler(legacyMounted.route.handler, { url: API_ROUTES.health })).status,
    ).toBe(403)
  })
})
