export const DEFAULT_SCAN_ROOTS: readonly string[]

export interface ScannedComment {
  readonly file: string
  readonly kind: 'line' | 'block'
  readonly start: number
  readonly end: number
  readonly startLine: number
  readonly endLine: number
  readonly startCol: number
  readonly raw: string
}

export type CommentSummary = Pick<ScannedComment, 'file' | 'startLine' | 'raw'>

export interface WorkspaceCommentScan {
  readonly files: readonly string[]
  readonly byFile: ReadonlyMap<string, readonly ScannedComment[]>
  readonly total: number
}

export interface RatchetScanInput {
  readonly files: readonly string[]
  readonly byFile: ReadonlyMap<string, readonly CommentSummary[]>
  readonly total: number
}

export interface RatchetConfig {
  readonly version: number
  readonly allowDirectives: readonly string[]
  readonly totalLimit: number
  readonly files: Readonly<Record<string, number>>
}

export interface RatchetViolation {
  readonly file: string
  readonly actual: number
  readonly limit: number
  readonly comments: readonly CommentSummary[]
}

export interface RatchetLoosening {
  readonly file: string
  readonly actual: number
  readonly limit: number
}

export interface RatchetEvaluation {
  readonly ok: boolean
  readonly violations: readonly RatchetViolation[]
  readonly loosenings: readonly RatchetLoosening[]
  readonly totalActual: number
  readonly totalLimit: number
  readonly totalExceeded: boolean
  readonly totalCanTighten: boolean
}

export function isAllowedDirective(raw: string): boolean

export function scanSourceComments(source: string, filePath: string): ScannedComment[]

export function scanCssComments(source: string, filePath: string): ScannedComment[]

export function scanFileComments(source: string, filePath: string): ScannedComment[]

export function collectTargetFiles(rootDir: string, roots?: readonly string[]): string[]

export function scanWorkspaceComments(
  rootDir: string,
  roots?: readonly string[],
): WorkspaceCommentScan

export function loadRatchet(ratchetPath: string): RatchetConfig

export function evaluateRatchet(
  scanResult: RatchetScanInput,
  ratchet: RatchetConfig,
): RatchetEvaluation

export function formatRatchet(scanResult: RatchetScanInput): RatchetConfig
