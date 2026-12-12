import { API_ROUTES } from '../shared/constants.ts'
import type {
  CardDocument,
  CustomFontEntry,
  ThemeDefinition,
  UserSettings,
} from '../shared/schema.ts'
import type { UiLocale } from '../shared/shell-meta.ts'
import { resolveActiveLocale } from './locale.ts'

type ApiResponseBody<T> = T & {
  readonly ok?: boolean
  readonly error?: string
  readonly errors?: readonly string[]
}

async function parseJsonBody<T>(res: Response): Promise<ApiResponseBody<T> | null> {
  try {
    if (typeof res.text === 'function') {
      const raw = await res.text()
      return raw ? (JSON.parse(raw) as ApiResponseBody<T>) : null
    }
    return (await res.json()) as ApiResponseBody<T>
  } catch {
    return null
  }
}

async function jsonRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const headers =
    init?.body !== undefined
      ? { 'content-type': 'application/json', ...(init.headers ?? {}) }
      : init?.headers
  const res = await fetch(url, {
    credentials: 'same-origin',
    ...init,
    ...(headers ? { headers } : {}),
  })
  const data = await parseJsonBody<T>(res)
  if (!res.ok || !data || data.ok === false) {
    const errMsg =
      data?.error ??
      (Array.isArray(data?.errors) && data.errors.length > 0
        ? data.errors.join('; ')
        : `HTTP ${res.status}`)
    throw new Error(errMsg)
  }
  return data
}

function withWorkspace(
  base: string,
  workspaceDir?: string,
  extra?: Record<string, string | undefined>,
): string {
  const params = new URLSearchParams()
  if (workspaceDir) params.set('workspace', workspaceDir)
  if (extra) {
    for (const [k, v] of Object.entries(extra)) {
      if (v !== undefined && v !== '') params.set(k, v)
    }
  }
  const qs = params.toString()
  return qs ? `${base}?${qs}` : base
}

const getJson = <T>(url: string, signal?: AbortSignal) =>
  jsonRequest<T>(url, signal ? { method: 'GET', signal } : { method: 'GET' })
const deleteJson = <T>(url: string) => jsonRequest<T>(url, { method: 'DELETE' })
const postJson = <T>(url: string, body: unknown, signal?: AbortSignal) =>
  jsonRequest<T>(url, {
    method: 'POST',
    body: JSON.stringify(body),
    ...(signal ? { signal } : {}),
  })

export const cardApi = {
  health(workspaceDir?: string) {
    return getJson<{
      readonly ok: true
      readonly readOnly: boolean
      readonly workspace: string
    }>(withWorkspace(API_ROUTES.health, workspaceDir))
  },

  listCards(options: { readonly workspaceDir?: string; readonly signal?: AbortSignal } = {}) {
    return getJson<{
      readonly ok: true
      readonly cards: readonly CardDocument[]
      readonly readOnly: boolean
    }>(withWorkspace(API_ROUTES.cards, options.workspaceDir), options.signal)
  },

  saveCard(card: CardDocument, workspaceDir?: string) {
    return postJson<{
      readonly ok: true
      readonly card: CardDocument
      readonly path: string
      readonly relativePath: string
      readonly persisted: boolean
      readonly readOnly: boolean
    }>(API_ROUTES.cards, { card, workspaceDir })
  },

  duplicateCard(id: string, workspaceDir?: string, locale: UiLocale = resolveActiveLocale()) {
    return postJson<{ readonly ok: true; readonly card: CardDocument }>(
      `${API_ROUTES.cards}/duplicate`,
      { id, workspaceDir, locale },
    )
  },

  deleteCard(id: string, workspaceDir?: string) {
    return deleteJson<{ readonly ok: true; readonly deleted: boolean }>(
      withWorkspace(API_ROUTES.cards, workspaceDir, { id }),
    )
  },

  uploadAsset(dataUrl: string, workspaceDir?: string) {
    return postJson<{
      readonly ok: true
      readonly hash: string
      readonly fileName: string
      readonly urlPath: string
    }>(API_ROUTES.assets, { dataUrl, workspaceDir })
  },

  saveExport(
    payload: {
      readonly title: string
      readonly pageIndex: number
      readonly ext: 'png' | 'jpg' | 'webp' | 'zip'
      readonly base64Data: string
      readonly workspaceDir?: string
      readonly locale?: UiLocale
    },
    signal?: AbortSignal,
  ) {
    return postJson<{
      readonly ok: true
      readonly path: string
      readonly relativePath: string
      readonly bytes: number
    }>(
      API_ROUTES.exportSave,
      { ...payload, locale: payload.locale ?? resolveActiveLocale() },
      signal,
    )
  },

  getSettings(workspaceDir?: string, signal?: AbortSignal) {
    return getJson<{
      readonly ok: true
      readonly settings: UserSettings
      readonly readOnly: boolean
    }>(withWorkspace(API_ROUTES.settings, workspaceDir), signal)
  },

  updateSettings(
    settings: Partial<UserSettings>,
    options: { readonly migrateCards?: boolean; readonly workspaceDir?: string } = {},
  ) {
    return postJson<{ readonly ok: true; readonly settings: UserSettings }>(API_ROUTES.settings, {
      settings,
      ...options,
    })
  },

  listCustomThemes(signal?: AbortSignal) {
    return getJson<{ readonly ok: true; readonly themes: readonly ThemeDefinition[] }>(
      API_ROUTES.themes,
      signal,
    )
  },

  saveCustomTheme(theme: ThemeDefinition) {
    return postJson<{
      readonly ok: true
      readonly theme: ThemeDefinition
      readonly themes: readonly ThemeDefinition[]
    }>(API_ROUTES.themes, { theme })
  },

  deleteCustomTheme(id: string) {
    return deleteJson<{ readonly ok: true; readonly themes: readonly ThemeDefinition[] }>(
      withWorkspace(API_ROUTES.themes, undefined, { id }),
    )
  },

  listFonts(signal?: AbortSignal) {
    return getJson<{
      readonly ok: true
      readonly fonts: readonly CustomFontEntry[]
      readonly totalBytes: number
    }>(API_ROUTES.fonts, signal)
  },

  importFont(payload: {
    readonly family: string
    readonly fileName: string
    readonly base64Data: string
  }) {
    return postJson<{
      readonly ok: true
      readonly font: CustomFontEntry
      readonly fonts: readonly CustomFontEntry[]
      readonly totalBytes: number
    }>(API_ROUTES.fonts, payload)
  },

  deleteFont(id: string) {
    return deleteJson<{
      readonly ok: true
      readonly fonts: readonly CustomFontEntry[]
      readonly totalBytes: number
    }>(withWorkspace(API_ROUTES.fonts, undefined, { id }))
  },
}
