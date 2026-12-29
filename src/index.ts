import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import {
  createCardHttpHandler,
  type HostAuthChecker,
  type HostAuthRejection,
  type HostPeer,
} from './host/http-routes.ts'
import { CardStore } from './host/store.ts'
import { API_PREFIX, PLUGIN_ID } from './shared/constants.ts'

export const name = PLUGIN_ID
export const inject: string[] = []

export interface Config {
  readonly readOnly?: boolean
  readonly dshHome?: string
}

interface WebServerService {
  register(route: {
    readonly kind: 'exact' | 'prefix'
    readonly path: string
    readonly auth?: 'required' | 'anonymous' | 'deny'
    readonly handler: (
      req: IncomingMessage,
      res: ServerResponse,
      peer?: HostPeer,
    ) => void | Promise<void>
  }): () => void
}

export interface ConnectionService {
  admit?(request: {
    readonly headers: IncomingMessage['headers']
    readonly method?: string
    readonly url: string
    readonly socket: IncomingMessage['socket']
  }):
    | {
        readonly rejection?: HostAuthRejection
        readonly peer?: HostPeer
      }
    | undefined
  requestRejection?(req: IncomingMessage): HostAuthRejection | undefined
}

function rejectFromPeer(peer: HostPeer | undefined): HostAuthRejection | undefined {
  if (!peer) return 401
  if (peer.signal?.aborted) return 401
  if (peer.principal?.kind !== 'owner') return 403
  return undefined
}

function normalizeAuthRejection(code: unknown): HostAuthRejection {
  return code === 401 || code === 403 || code === 503 ? code : 503
}

export function resolveHostAuthRejection(
  req: IncomingMessage,
  peer: HostPeer | undefined,
  connSvc: ConnectionService | undefined,
): HostAuthRejection | undefined {
  if (peer !== undefined) return rejectFromPeer(peer)
  if (typeof connSvc?.admit === 'function') {
    let admitted: ReturnType<NonNullable<ConnectionService['admit']>>
    try {
      admitted = connSvc.admit({
        headers: req.headers,
        method: req.method,
        url: req.url ?? '/',
        socket: req.socket,
      })
    } catch {
      return 503
    }
    if (admitted && typeof admitted === 'object') {
      if ('rejection' in admitted && admitted.rejection !== undefined) {
        return normalizeAuthRejection(admitted.rejection)
      }
      return rejectFromPeer(admitted.peer)
    }
    return 401
  }
  if (typeof connSvc?.requestRejection === 'function') {
    try {
      const legacy = connSvc.requestRejection(req)
      return legacy === undefined ? undefined : normalizeAuthRejection(legacy)
    } catch {
      return 503
    }
  }
  return 401
}

export function apply(ctx: Context, config: Config = {}): void {
  const store = new CardStore({
    dshHome: config.dshHome,
    readOnly: config.readOnly,
  })

  ctx.inject(['webServer', 'connection'], (depsCtx) => {
    const svc = (depsCtx as unknown as { webServer?: WebServerService }).webServer
    const connSvc = (depsCtx as unknown as { connection?: ConnectionService }).connection
    if (!svc || typeof svc.register !== 'function') return
    const checkAuth: HostAuthChecker = (req, peer) => resolveHostAuthRejection(req, peer, connSvc)
    const handler = createCardHttpHandler({ store, checkAuth })
    depsCtx.effect(
      () =>
        svc.register({
          kind: 'prefix',
          path: API_PREFIX,
          auth: 'required',
          handler,
        }),
      `${PLUGIN_ID}: HTTP routes`,
    )
  })
}
