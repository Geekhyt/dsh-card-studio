import type { IncomingMessage, ServerResponse } from 'node:http'
import { API_ROUTES } from '../shared/constants.ts'
import { isRecord, migrateCardDocument } from '../shared/schema.ts'
import type { UiLocale } from '../shared/shell-meta.ts'
import type { BinaryReadResult, CardStore } from './store.ts'

export interface HostPeer {
  readonly principal?: { readonly kind?: string }
  readonly signal?: { readonly aborted?: boolean }
}

export type HostAuthRejection = 401 | 403 | 503

export type HostAuthChecker = (
  req: IncomingMessage,
  peer?: HostPeer,
) => HostAuthRejection | undefined

const TRUSTED_ELECTRON_PROTOCOLS = new Set(['dsh-app:', 'dsh:', 'app:'])
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1'])
const STRICT_LOOPBACK_HOST = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::(\d{1,5}))?$/i
const LOOPBACK_REMOTE_RE =
  /^(?:::ffff:)?127\.(?:25[0-5]|2[0-4]\d|1?\d?\d)\.(?:25[0-5]|2[0-4]\d|1?\d?\d)\.(?:25[0-5]|2[0-4]\d|1?\d?\d)$/
const MAX_JSON_BODY = 46 * 1024 * 1024

function headerStr(v: string | string[] | undefined): string {
  return Array.isArray(v) ? (v[0] ?? '') : (v ?? '')
}

function parseOptionalLocale(raw: unknown): UiLocale | undefined {
  return raw === 'zh-CN' || raw === 'zh-TW' || raw === 'en' ? raw : undefined
}

export function isLoopbackReq(req: IncomingMessage): boolean {
  const remote = req.socket?.remoteAddress ? String(req.socket.remoteAddress) : ''
  return remote === '::1' || LOOPBACK_REMOTE_RE.test(remote)
}

export function isAllowedOrigin(origin: string, host: string, site: string): boolean {
  const trimmedHost = host.trim()
  const hostMatch = trimmedHost ? STRICT_LOOPBACK_HOST.exec(trimmedHost) : null
  if (!hostMatch) return false
  const hostPort = hostMatch[1] ?? ''
  const normOrigin = origin.trim()
  const normSite = site.trim().toLowerCase()
  if (normSite === 'cross-site') return false
  if (!normOrigin) return normSite === '' || normSite === 'same-origin' || normSite === 'none'
  if (normOrigin === 'null') return normSite === 'same-origin' || normSite === 'none'
  let parsed: URL
  try {
    parsed = new URL(normOrigin)
  } catch {
    return false
  }
  if (TRUSTED_ELECTRON_PROTOCOLS.has(parsed.protocol)) {
    return Boolean(parsed.hostname) && !parsed.username && !parsed.password
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false
  if (!LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) return false
  const defaultPort = parsed.protocol === 'https:' ? '443' : '80'
  const effectiveOriginPort = parsed.port || defaultPort
  const effectiveHostPort = hostPort || defaultPort
  if (effectiveOriginPort !== effectiveHostPort) return false
  return true
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  if (res.headersSent || res.writableEnded) return
  const body = JSON.stringify(payload)
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.setHeader('x-content-type-options', 'nosniff')
  res.setHeader('content-length', Buffer.byteLength(body))
  res.end(body)
}

function sendBinary(res: ServerResponse, found: BinaryReadResult): void {
  if (res.headersSent || res.writableEnded) return
  res.setHeader('etag', found.etag)
  res.setHeader('cache-control', 'private, max-age=3600')
  res.setHeader('x-content-type-options', 'nosniff')
  res.setHeader('content-security-policy', "default-src 'none'; sandbox")
  if (found.notModified) {
    res.statusCode = 304
    res.end()
    return
  }
  res.statusCode = 200
  res.setHeader('content-type', found.mime)
  res.setHeader('content-length', found.data.byteLength)
  res.end(found.data)
}

const BODY_READ_TIMEOUT_MS = 15_000

async function readJsonBody(
  req: IncomingMessage,
  limit = MAX_JSON_BODY,
  timeoutMs = BODY_READ_TIMEOUT_MS,
): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  let total = 0
  const raw = await new Promise<string>((resolveBody, rejectBody) => {
    let settled = false
    const finish = (err: Error | null, text?: string) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      req.off('data', onData)
      req.off('end', onEnd)
      req.off('error', onError)
      req.off('aborted', onAborted)
      req.off('close', onClose)
      if (err) rejectBody(err)
      else resolveBody(text ?? '')
    }
    const timer = setTimeout(() => {
      finish(new Error('BODY_TIMEOUT'))
    }, timeoutMs)
    const onData = (chunk: Buffer | string) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))
      total += buf.length
      if (total > limit) {
        finish(new Error('BODY_TOO_LARGE'))
        return
      }
      chunks.push(buf)
    }
    const onEnd = () => finish(null, Buffer.concat(chunks).toString('utf8').trim())
    const onError = (err: Error) => finish(err)
    const onAborted = () => finish(new Error('BAD_JSON'))
    const onClose = () => {
      if (!req.complete) {
        finish(new Error('BAD_JSON'))
      }
    }
    req.on('data', onData)
    req.on('end', onEnd)
    req.on('error', onError)
    req.on('aborted', onAborted)
    req.on('close', onClose)
  })
  if (!raw) return {}
  const parsed: unknown = JSON.parse(raw)
  if (!isRecord(parsed)) {
    throw new Error('BAD_JSON')
  }
  return parsed
}

export function createCardHttpHandler(options: {
  readonly store: CardStore
  readonly checkAuth?: HostAuthChecker
}) {
  const { store, checkAuth } = options

  return async function handleCardRequest(
    req: IncomingMessage,
    res: ServerResponse,
    peer?: HostPeer,
  ): Promise<void> {
    if (!isLoopbackReq(req)) {
      sendJson(res, 403, { ok: false, error: 'Loopback access only' })
      return
    }
    const host = headerStr(req.headers.host)
    const origin = headerStr(req.headers.origin)
    const site = headerStr(req.headers['sec-fetch-site'])
    if (!isAllowedOrigin(origin, host, site)) {
      sendJson(res, 403, { ok: false, error: 'Origin not allowed' })
      return
    }
    const rejection = checkAuth?.(req, peer)
    if (rejection !== undefined) {
      sendJson(res, rejection, {
        ok: false,
        error:
          rejection === 401
            ? 'Unauthorized'
            : rejection === 403
              ? 'Forbidden'
              : 'Service Unavailable',
      })
      return
    }

    try {
      const parsedUrl = new URL(req.url ?? '/', 'http://127.0.0.1')
      const pathname = parsedUrl.pathname
      const method = (req.method ?? 'GET').toUpperCase()
      const workspaceDir = parsedUrl.searchParams.get('workspace') ?? undefined

      if (pathname === API_ROUTES.health && method === 'GET') {
        sendJson(res, 200, {
          ok: true,
          readOnly: store.isReadOnly(workspaceDir),
          workspace: workspaceDir ?? store.getDefaultWorkspace(),
        })
        return
      }

      if (pathname === API_ROUTES.cards) {
        if (method === 'GET') {
          const q = parsedUrl.searchParams.get('q') ?? undefined
          const kind = parsedUrl.searchParams.get('kind') ?? undefined
          const { cards, readOnly } = store.listCardsWithAccess({ workspaceDir, q, kind })
          sendJson(res, 200, { ok: true, cards, readOnly })
          return
        }
        if (method === 'POST') {
          const body = await readJsonBody(req)
          const ws = typeof body.workspaceDir === 'string' ? body.workspaceDir : workspaceDir
          const rawCard = Object.hasOwn(body, 'card')
            ? body.card
            : Object.hasOwn(body, 'workspaceDir')
              ? null
              : body
          if (!isRecord(rawCard)) {
            sendJson(res, 400, { ok: false, error: 'Invalid card document' })
            return
          }
          const card = migrateCardDocument(rawCard)
          if (!card) {
            sendJson(res, 400, { ok: false, error: 'Invalid card document' })
            return
          }
          const saved = store.saveCard(card, ws)
          if (!saved.persisted && !saved.readOnly) {
            sendJson(res, 500, { ok: false, error: 'SAVE_FAILED', readOnly: false })
            return
          }
          sendJson(res, 200, { ok: true, ...saved })
          return
        }
        if (method === 'DELETE') {
          const id = parsedUrl.searchParams.get('id') ?? ''
          if (!id) {
            sendJson(res, 400, { ok: false, error: 'Missing id' })
            return
          }
          const deleted = store.deleteCard(id, workspaceDir)
          sendJson(res, 200, { ok: true, deleted })
          return
        }
      }

      if (pathname === `${API_ROUTES.cards}/duplicate` && method === 'POST') {
        const body = await readJsonBody(req)
        const id = typeof body.id === 'string' ? body.id : ''
        const ws = typeof body.workspaceDir === 'string' ? body.workspaceDir : workspaceDir
        const dup = store.duplicateCard(id, ws, parseOptionalLocale(body.locale))
        if (!dup) {
          sendJson(res, 404, { ok: false, error: 'Card not found' })
          return
        }
        if (!dup.persisted && !dup.readOnly) {
          sendJson(res, 500, { ok: false, error: 'SAVE_FAILED', readOnly: false })
          return
        }
        sendJson(res, 200, { ok: true, ...dup })
        return
      }

      if (pathname === API_ROUTES.assets && method === 'POST') {
        const body = await readJsonBody(req)
        const dataUrl = typeof body.dataUrl === 'string' ? body.dataUrl : ''
        const ws = typeof body.workspaceDir === 'string' ? body.workspaceDir : workspaceDir
        const asset = store.saveAsset(dataUrl, ws)
        if (!asset) {
          sendJson(res, 400, { ok: false, error: 'Invalid image dataUrl' })
          return
        }
        sendJson(res, 200, { ok: true, ...asset })
        return
      }

      if (pathname.startsWith(`${API_ROUTES.assets}/`) && method === 'GET') {
        const fileName = pathname.slice(`${API_ROUTES.assets}/`.length)
        const found = store.readAssetResponse(
          fileName,
          workspaceDir,
          headerStr(req.headers['if-none-match']),
        )
        if (!found) {
          sendJson(res, 404, { ok: false, error: 'Asset not found' })
          return
        }
        sendBinary(res, found)
        return
      }

      if (pathname === API_ROUTES.exportSave && method === 'POST') {
        const body = await readJsonBody(req)
        const ext = body.ext
        if (ext !== 'png' && ext !== 'jpg' && ext !== 'webp' && ext !== 'zip') {
          sendJson(res, 400, { ok: false, error: 'Unsupported export format' })
          return
        }
        let pageIndex = 1
        if (body.pageIndex !== undefined) {
          if (
            typeof body.pageIndex !== 'number' ||
            !Number.isInteger(body.pageIndex) ||
            body.pageIndex < 0
          ) {
            sendJson(res, 400, { ok: false, error: 'INVALID_PAGE_INDEX' })
            return
          }
          pageIndex = body.pageIndex
        }
        const saved = store.saveExportFile({
          title: typeof body.title === 'string' ? body.title : '',
          pageIndex,
          ext,
          base64Data: typeof body.base64Data === 'string' ? body.base64Data : '',
          workspaceDir: typeof body.workspaceDir === 'string' ? body.workspaceDir : workspaceDir,
          locale: parseOptionalLocale(body.locale),
        })
        sendJson(res, 200, { ok: true, ...saved })
        return
      }

      if (pathname === API_ROUTES.settings) {
        if (method === 'GET') {
          sendJson(res, 200, {
            ok: true,
            settings: store.getSettings(),
            readOnly: store.isReadOnly(workspaceDir),
          })
          return
        }
        if (method === 'POST') {
          const body = await readJsonBody(req)
          const rawSettings = Object.hasOwn(body, 'settings') ? body.settings : body
          if (!isRecord(rawSettings)) {
            sendJson(res, 400, { ok: false, error: 'BAD_JSON' })
            return
          }
          const settings = store.updateSettings(rawSettings, {
            migrateCards: body.migrateCards === true,
            migrateFromWorkspace:
              typeof body.workspaceDir === 'string' ? body.workspaceDir : workspaceDir,
          })
          sendJson(res, 200, { ok: true, settings })
          return
        }
      }

      if (pathname === API_ROUTES.themes) {
        if (method === 'GET') {
          sendJson(res, 200, { ok: true, themes: store.getCustomThemes() })
          return
        }
        if (method === 'POST') {
          const body = await readJsonBody(req)
          const resImport = store.importCustomTheme(body.theme ?? body)
          if (!resImport.ok) {
            sendJson(res, 400, { ok: false, errors: resImport.errors })
            return
          }
          sendJson(res, 200, { ok: true, theme: resImport.theme, themes: store.getCustomThemes() })
          return
        }
        if (method === 'DELETE') {
          const id = parsedUrl.searchParams.get('id') ?? ''
          store.deleteCustomTheme(id)
          sendJson(res, 200, { ok: true, themes: store.getCustomThemes() })
          return
        }
      }

      if (pathname === API_ROUTES.fonts) {
        if (method === 'GET') {
          sendJson(res, 200, { ok: true, ...store.listFonts() })
          return
        }
        if (method === 'POST') {
          const body = await readJsonBody(req)
          const entry = store.importFont({
            family: typeof body.family === 'string' ? body.family : '',
            fileName: typeof body.fileName === 'string' ? body.fileName : '',
            base64Data: typeof body.base64Data === 'string' ? body.base64Data : '',
          })
          sendJson(res, 200, { ok: true, font: entry, ...store.listFonts() })
          return
        }
        if (method === 'DELETE') {
          const id = parsedUrl.searchParams.get('id')
          if (id === '__all__') {
            store.clearFonts()
          } else if (id) {
            store.deleteFont(id)
          }
          sendJson(res, 200, { ok: true, ...store.listFonts() })
          return
        }
      }

      if (pathname.startsWith(`${API_ROUTES.fonts}/`) && method === 'GET') {
        const fileName = pathname.slice(`${API_ROUTES.fonts}/`.length)
        const found = store.readFontFileResponse(fileName, headerStr(req.headers['if-none-match']))
        if (!found) {
          sendJson(res, 404, { ok: false, error: 'Font not found' })
          return
        }
        sendBinary(res, found)
        return
      }

      sendJson(res, 404, { ok: false, error: `Unknown route: ${pathname}` })
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      const status =
        msg === 'BODY_TIMEOUT'
          ? 408
          : msg === 'BODY_TOO_LARGE'
            ? 413
            : msg === 'INVALID_WORKSPACE' ||
                msg === 'READ_ONLY_WORKSPACE' ||
                msg === 'INVALID_PATH' ||
                msg === 'ACCESS_DENIED'
              ? 403
              : msg === 'MIGRATION_FAILED'
                ? 409
                : msg === 'BAD_JSON' ||
                    msg === 'INVALID_EXPORT_BUFFER' ||
                    msg === 'INVALID_PAGE_INDEX' ||
                    msg === 'UNSUPPORTED_FONT_FORMAT' ||
                    msg === 'INVALID_FONT_SIZE' ||
                    msg === 'INVALID_FONT_DATA' ||
                    err instanceof SyntaxError
                  ? 400
                  : 500
      sendJson(res, status, {
        ok: false,
        error: status === 500 ? 'Internal server error' : msg,
      })
    }
  }
}
