export interface HostApiReport {
  readonly ok: boolean
  readonly errors: readonly string[]
  readonly version: string
  readonly isAsar: boolean
  readonly platformModules: number
  readonly injectModules: number
  readonly slots: number
  readonly primitives: number
  readonly tokens: number
}

export interface HostApiOptions {
  readonly projectRoot?: string
}

export function checkHostApiArchive(asarPath: string, options?: HostApiOptions): HostApiReport
