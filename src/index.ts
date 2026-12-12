import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import { createCardHttpHandler, type HostAuthChecker } from './host/http-routes.ts'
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
    readonly handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>
  }): () => void
}

interface ConnectionService {
  requestRejection?(req: IncomingMessage): 401 | 403 | undefined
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
    const checkAuth: HostAuthChecker = (req) =>
      typeof connSvc?.requestRejection === 'function' ? connSvc.requestRejection(req) : 401
    const handler = createCardHttpHandler({ store, checkAuth })
    depsCtx.effect(
      () =>
        svc.register({
          kind: 'prefix',
          path: API_PREFIX,
          handler,
        }),
      `${PLUGIN_ID}: HTTP routes`,
    )
  })
}
