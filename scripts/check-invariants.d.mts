export type InvariantRule =
  | 'no-use-effect-outside-dom-hooks'
  | 'no-use-mount-task'
  | 'studio-ui-kit-select'
  | 'studio-ui-kit-topbar'
  | 'no-react-aria'
  | 'light-dom-only'
  | 'pure-shared-boundary'
  | 'shell-studio-boundary'
  | 'shell-api-client-boundary'
  | 'shell-zod-boundary'
  | 'css-no-media-width-queries'
  | 'css-no-container-self-query'
  | 'css-no-shadowed-container-query'
  | 'css-light-dark-requires-color-scheme'
  | 'css-module-key-exists'
  | 'locale-key-parity'
  | 'locale-detail-exists'

export interface InvariantViolation {
  readonly rule: InvariantRule
  readonly file: string
  readonly line: number
  readonly message: string
}

export interface InvariantReport {
  readonly ok: boolean
  readonly filesScanned: number
  readonly violations: readonly InvariantViolation[]
}

export function readExpandedCss(filePath: string, seen?: Set<string>): string

export function checkSourceInvariants(source: string, relPath: string): InvariantViolation[]

export function checkCssInvariants(source: string, relPath: string): InvariantViolation[]

export function checkCssModuleKeys(
  tsxSource: string,
  cssSource: string,
  relPath: string,
  targetSpecifier?: string,
): InvariantViolation[]

export function checkLocaleParity(rootDir: string): InvariantViolation[]

export function checkWorkspaceInvariants(rootDir: string): InvariantReport
