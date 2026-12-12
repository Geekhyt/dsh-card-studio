import { randomBytes } from 'node:crypto'
import {
  type BigIntStats,
  type Dirent,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import {
  basename,
  dirname,
  extname,
  isAbsolute,
  join,
  posix as posixPath,
  relative,
  resolve,
  sep,
  win32 as win32Path,
} from 'node:path'
import { sliceCodePoints } from '../shared/constants.ts'
import { type CustomFontEntry, isRecord, pickLiteral } from '../shared/schema.ts'

export type BinaryReadResult =
  | {
      readonly notModified: true
      readonly mime: string
      readonly etag: string
    }
  | {
      readonly notModified: false
      readonly data: Buffer
      readonly mime: string
      readonly etag: string
    }

export const IMAGE_EXT_BY_MIME: Readonly<Record<string, '.png' | '.jpg' | '.webp' | '.gif'>> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
}

const MIME_BY_EXT: Readonly<Record<string, string>> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.woff2': 'font/woff2',
}

const BLOCKED_WORKSPACE_PREFIXES = [
  '/etc',
  '/private/etc',
  '/System',
  '/usr',
  '/bin',
  '/sbin',
  '/Library',
  '/proc',
  '/sys',
  '/dev',
  '/root',
]

const SENSITIVE_SEGMENT_RE = /^\.(?:ssh|gnupg|aws|kube|docker|npm|netrc|git|zshrc|bashrc|env)$/i
const WIN_DRIVE_ROOT_RE = /^[a-z]:\\?$/
const WIN_UNC_HOST_RE = /^\\\\[^\\]+\\?$/
const WIN_UNC_SHARE_ROOT_RE = /^\\\\[^\\]+\\[^\\]+\\?$/
const WIN_DEVICE_NS_RE = /^\\\\\.(?:\\|$)/
const WIN_SYSTEM_ROOT_RE =
  /^[a-z]:\\(?:windows|program files|program files \(x86\)|programdata|system volume information|\$recycle\.bin)(?:\\|$)/

export function hasValidExportMagic(buf: Buffer, ext: 'png' | 'jpg' | 'webp' | 'zip'): boolean {
  if (ext === 'zip') {
    return (
      buf.length >= 4 &&
      buf[0] === 0x50 &&
      buf[1] === 0x4b &&
      (buf[2] === 0x03 || buf[2] === 0x05 || buf[2] === 0x07) &&
      (buf[3] === 0x04 || buf[3] === 0x06 || buf[3] === 0x08)
    )
  }
  return detectRasterImageExt(buf) === `.${ext}`
}

export function detectRasterImageExt(buf: Buffer): '.png' | '.jpg' | '.webp' | '.gif' | null {
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return '.png'
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return '.jpg'
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return '.webp'
  }
  if (buf.length >= 6) {
    const hdr = buf.subarray(0, 6).toString('ascii')
    if (hdr === 'GIF87a' || hdr === 'GIF89a') return '.gif'
  }
  return null
}

export function isValidFontMagic(buf: Buffer, format: 'woff2' | 'opentype' | 'truetype'): boolean {
  if (buf.length < 4) return false
  const tag = buf.subarray(0, 4).toString('ascii')
  if (format === 'woff2') return tag === 'wOF2'
  const isSfnt = buf[0] === 0x00 && buf[1] === 0x01 && buf[2] === 0x00 && buf[3] === 0x00
  if (format === 'truetype') return isSfnt || tag === 'true'
  return tag === 'OTTO' || isSfnt
}

const FOLD_FS_CASE = process.platform === 'darwin' || process.platform === 'win32'

function normCasePath(target: string): string {
  const abs = resolve(target)
  return FOLD_FS_CASE ? abs.toLowerCase() : abs
}

function normalizePosixForPlatform(target: string, foldCase: boolean): string {
  const abs = posixPath.resolve(target)
  return foldCase ? abs.toLowerCase() : abs
}

function buildPosixBlockedPrefixes(foldCase: boolean): ReadonlyArray<readonly [string, string]> {
  return BLOCKED_WORKSPACE_PREFIXES.map((p) => {
    const n = normalizePosixForPlatform(p, foldCase)
    const prefix = n.endsWith('/') ? n : `${n}/`
    return [n, prefix] as const
  })
}

const POSIX_BLOCKED_EXACT = buildPosixBlockedPrefixes(false)
const POSIX_BLOCKED_FOLDED = buildPosixBlockedPrefixes(true)
const POSIX_VAR = '/var'
const POSIX_VAR_PREFIX = '/var/'
const POSIX_PRIVATE_VAR = '/private/var'
const POSIX_PRIVATE_VAR_PREFIX = '/private/var/'

function isSubPathNorm(
  normTarget: string,
  normRoot: string,
  normRootPrefix?: string,
  pathSep = sep,
): boolean {
  if (normTarget === normRoot) return true
  const prefix = normRootPrefix ?? (normRoot.endsWith(pathSep) ? normRoot : `${normRoot}${pathSep}`)
  return normTarget.startsWith(prefix)
}

function isSubPath(target: string, root: string): boolean {
  return isSubPathNorm(normCasePath(target), normCasePath(root))
}

function hasSensitiveSegment(pathValue: string): boolean {
  const segments = pathValue.split(/[\\/]+/)
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i]
    if (seg && SENSITIVE_SEGMENT_RE.test(seg)) return true
  }
  return false
}

function stripWinExtendedPrefix(normLow: string): string {
  if (normLow.startsWith('\\\\?\\unc\\')) {
    return `\\\\${normLow.slice(8)}`
  }
  if (normLow.startsWith('\\\\?\\')) {
    return normLow.slice(4)
  }
  return normLow
}

const TMP_REAL_CACHE = new Map<string, readonly [string, string]>()

export function isBlockedSystemPathForPlatform(
  candidate: string,
  platform: NodeJS.Platform,
  tmpDir?: string,
): boolean {
  if (platform === 'win32') {
    const trimmedLow = candidate.trim().toLowerCase()
    const norm = win32Path.resolve(candidate)
    const rawLow = norm.toLowerCase()
    if (WIN_DEVICE_NS_RE.test(rawLow) || WIN_DEVICE_NS_RE.test(trimmedLow)) return true
    const normLow = stripWinExtendedPrefix(rawLow)
    const checkTrimmed = stripWinExtendedPrefix(trimmedLow)
    if (
      normLow === '' ||
      normLow === '/' ||
      normLow === '\\' ||
      WIN_DRIVE_ROOT_RE.test(normLow) ||
      WIN_DRIVE_ROOT_RE.test(checkTrimmed) ||
      WIN_UNC_HOST_RE.test(normLow) ||
      WIN_UNC_HOST_RE.test(checkTrimmed) ||
      WIN_UNC_SHARE_ROOT_RE.test(normLow) ||
      WIN_SYSTEM_ROOT_RE.test(normLow)
    ) {
      return true
    }
    return hasSensitiveSegment(norm)
  }

  const foldCase = platform === 'darwin'
  const norm = posixPath.resolve(candidate)
  if (norm === '/' || norm === posixPath.sep) return true
  const normLow = foldCase ? norm.toLowerCase() : norm
  const tmpRaw = posixPath.resolve(tmpDir ?? tmpdir())
  let tmpNormA = foldCase ? tmpRaw.toLowerCase() : tmpRaw
  let tmpNormB = tmpNormA
  if (platform === process.platform) {
    let cachedTmp = TMP_REAL_CACHE.get(tmpRaw)
    if (cachedTmp === undefined) {
      let tmpReal = tmpRaw
      try {
        tmpReal = realpathSync(tmpRaw)
      } catch {}
      cachedTmp = [
        normalizePosixForPlatform(tmpRaw, foldCase),
        normalizePosixForPlatform(tmpReal, foldCase),
      ]
      TMP_REAL_CACHE.set(tmpRaw, cachedTmp)
    }
    tmpNormA = cachedTmp[0]
    tmpNormB = cachedTmp[1]
  }
  const insideTmp =
    isSubPathNorm(normLow, tmpNormA, undefined, '/') ||
    isSubPathNorm(normLow, tmpNormB, undefined, '/')
  if (!insideTmp) {
    if (
      isSubPathNorm(normLow, POSIX_VAR, POSIX_VAR_PREFIX, '/') ||
      isSubPathNorm(normLow, POSIX_PRIVATE_VAR, POSIX_PRIVATE_VAR_PREFIX, '/')
    ) {
      return true
    }
  }
  const blockedPrefixes = foldCase ? POSIX_BLOCKED_FOLDED : POSIX_BLOCKED_EXACT
  for (const [n, prefix] of blockedPrefixes) {
    if (isSubPathNorm(normLow, n, prefix, '/')) return true
  }
  return hasSensitiveSegment(norm)
}

export function isBlockedSystemPath(candidate: string): boolean {
  return isBlockedSystemPathForPlatform(candidate, process.platform, tmpdir())
}

export function isFsReadOnlyError(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | null)?.code
  return code === 'EACCES' || code === 'EROFS' || code === 'EPERM'
}

export function resolveRealPathBestEffort(targetPath: string): string {
  const abs = resolve(targetPath)
  if (existsSync(abs)) {
    return realpathSync(abs)
  }
  const suffix: string[] = []
  let cur = abs
  while (!existsSync(cur)) {
    const parent = dirname(cur)
    if (parent === cur) return abs
    suffix.unshift(basename(cur))
    cur = parent
  }
  return join(realpathSync(cur), ...suffix)
}

export function assertWithinRoot(targetPath: string, realRoot: string): string {
  const root = resolveRealPathBestEffort(realRoot)
  const abs = resolve(targetPath)
  if (!isSubPath(abs, root)) {
    throw new Error('INVALID_PATH')
  }
  const rel = relative(root, abs)
  if (rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error('INVALID_PATH')
  }
  if (existsSync(root)) {
    const realOfRoot = realpathSync(root)
    if (!isSubPath(realOfRoot, root) || isBlockedSystemPath(realOfRoot)) {
      throw new Error('INVALID_PATH')
    }
  }
  const segments = rel ? rel.split(sep).filter(Boolean) : []
  let cur = root
  for (const seg of segments) {
    cur = join(cur, seg)
    let st: ReturnType<typeof lstatSync>
    try {
      st = lstatSync(cur)
    } catch (err) {
      const code = (err as NodeJS.ErrnoException | null)?.code
      if (code === 'ENOENT') break
      if (isFsReadOnlyError(err)) throw new Error('READ_ONLY_WORKSPACE')
      throw new Error('INVALID_PATH')
    }
    if (st.isSymbolicLink()) {
      throw new Error('INVALID_PATH')
    }
    const realCur = realpathSync(cur)
    if (!isSubPath(realCur, root)) {
      throw new Error('INVALID_PATH')
    }
  }
  let walk = abs
  while (walk !== root) {
    if (existsSync(walk)) {
      const realAncestor = realpathSync(walk)
      if (!isSubPath(realAncestor, root)) {
        throw new Error('INVALID_PATH')
      }
      break
    }
    const parent = dirname(walk)
    if (parent === walk) break
    walk = parent
  }
  return abs
}

export function assertSafeChildDir(parentReal: string, childName: string): string {
  const childPath = join(parentReal, childName)
  try {
    const st = lstatSync(childPath)
    if (st.isSymbolicLink()) throw new Error('INVALID_PATH')
    const realChild = realpathSync(childPath)
    if (!isSubPath(realChild, parentReal)) throw new Error('INVALID_PATH')
    return realChild
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | null)?.code
    if (code === 'ENOENT') return childPath
    if (err instanceof Error && err.message === 'INVALID_PATH') throw err
    if (isFsReadOnlyError(err)) throw new Error('READ_ONLY_WORKSPACE')
    throw new Error('INVALID_PATH')
  }
}

export function rejectSymlink(targetPath: string): boolean {
  try {
    const st = lstatSync(targetPath)
    if (st.isSymbolicLink()) {
      throw new Error('INVALID_PATH')
    }
    return true
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | null)?.code
    if (code === 'ENOENT') return false
    if (err instanceof Error && err.message === 'INVALID_PATH') throw err
    if (isFsReadOnlyError(err)) throw new Error('READ_ONLY_WORKSPACE')
    throw new Error('INVALID_PATH')
  }
}

function makeTempPath(targetPath: string): string {
  return `${targetPath}.${process.pid}.${Date.now()}.${randomBytes(6).toString('hex')}.tmp`
}

export function ensureDirOrThrow(dir: string, fallbackCode = 'MIGRATION_FAILED'): void {
  try {
    mkdirSync(dir, { recursive: true })
  } catch (err) {
    throw new Error(isFsReadOnlyError(err) ? 'READ_ONLY_WORKSPACE' : fallbackCode)
  }
}

function isExistingDirectory(targetPath: string): boolean {
  try {
    return lstatSync(targetPath).isDirectory()
  } catch {
    return false
  }
}

export function atomicWriteTextResult(
  targetPath: string,
  content: string,
  options: { readonly skipBackup?: boolean } = {},
): { readonly ok: boolean; readonly readOnly: boolean } {
  const tmp = makeTempPath(targetPath)
  try {
    rejectSymlink(targetPath)
    if (isExistingDirectory(targetPath)) {
      return { ok: false, readOnly: false }
    }
    mkdirSync(resolve(targetPath, '..'), { recursive: true })
    if (!options.skipBackup && existsSync(targetPath)) {
      const bakPath = `${targetPath}.bak`
      rejectSymlink(bakPath)
      if (!isExistingDirectory(bakPath)) {
        const bakTmp = makeTempPath(bakPath)
        try {
          writeFileSync(bakTmp, readFileSync(targetPath))
          renameSync(bakTmp, bakPath)
        } catch (err) {
          try {
            if (existsSync(bakTmp)) unlinkSync(bakTmp)
          } catch {}
          if (err instanceof Error && err.message === 'INVALID_PATH') throw err
          if (isFsReadOnlyError(err)) {
            return { ok: false, readOnly: true }
          }
        }
      }
    }
    writeFileSync(tmp, content, 'utf8')
    renameSync(tmp, targetPath)
    return { ok: true, readOnly: false }
  } catch (err) {
    try {
      if (existsSync(tmp)) unlinkSync(tmp)
    } catch {}
    if (err instanceof Error && err.message === 'INVALID_PATH') throw err
    return { ok: false, readOnly: isFsReadOnlyError(err) }
  }
}

export function atomicWriteJsonOrThrow(targetPath: string, value: unknown): void {
  const writeRes = atomicWriteTextResult(targetPath, JSON.stringify(value, null, 2))
  if (!writeRes.ok) {
    throw new Error(writeRes.readOnly ? 'READ_ONLY_WORKSPACE' : 'WRITE_FAILED')
  }
}

export function atomicWriteBinaryOrThrow(targetPath: string, data: Buffer): void {
  const tmp = makeTempPath(targetPath)
  try {
    rejectSymlink(targetPath)
    if (isExistingDirectory(targetPath)) {
      throw new Error('WRITE_FAILED')
    }
    mkdirSync(resolve(targetPath, '..'), { recursive: true })
    writeFileSync(tmp, data)
    renameSync(tmp, targetPath)
  } catch (err) {
    try {
      if (existsSync(tmp)) unlinkSync(tmp)
    } catch {}
    if (
      err instanceof Error &&
      (err.message === 'INVALID_PATH' || err.message === 'WRITE_FAILED')
    ) {
      throw err
    }
    throw new Error(isFsReadOnlyError(err) ? 'READ_ONLY_WORKSPACE' : 'WRITE_FAILED')
  }
}

function readCardUpdatedAtMs(filePath: string): number | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(filePath, 'utf8'))
    if (!isRecord(parsed)) return null
    const rawTs = parsed.updatedAt
    if (typeof rawTs !== 'string') return null
    const ms = Date.parse(rawTs)
    return Number.isFinite(ms) ? ms : null
  } catch {
    return null
  }
}

interface OverwrittenMigrationFile {
  readonly path: string
  readonly data: Buffer
  readonly bakPath: string
  readonly bakData: Buffer | null
}

export interface MigrationUndoRecord {
  readonly created: readonly string[]
  readonly overwritten: readonly OverwrittenMigrationFile[]
}

function restoreBinaryBestEffort(targetPath: string, data: Buffer): void {
  const tmp = makeTempPath(targetPath)
  try {
    rejectSymlink(targetPath)
    writeFileSync(tmp, data)
    renameSync(tmp, targetPath)
  } catch {
    try {
      if (existsSync(tmp)) unlinkSync(tmp)
    } catch {}
  }
}

export function rollbackMigration(undo: MigrationUndoRecord): void {
  for (const target of undo.created) {
    try {
      if (existsSync(target)) unlinkSync(target)
    } catch {}
  }
  for (const item of undo.overwritten) {
    restoreBinaryBestEffort(item.path, item.data)
    if (item.bakData === null) {
      try {
        if (!rejectSymlink(item.bakPath)) continue
        unlinkSync(item.bakPath)
      } catch {}
    } else {
      restoreBinaryBestEffort(item.bakPath, item.bakData)
    }
  }
}

export function migrateCardDirectory(
  fromDir: string,
  toDir: string,
  fromRoot: string,
  toRoot: string,
): MigrationUndoRecord {
  if (fromDir === toDir || !existsSync(fromDir)) return { created: [], overwritten: [] }
  assertWithinRoot(fromDir, fromRoot)
  const safeToDir = assertWithinRoot(toDir, toRoot)
  ensureDirOrThrow(safeToDir)
  let entries: string[]
  try {
    entries = readdirSync(fromDir)
  } catch (err) {
    throw new Error(isFsReadOnlyError(err) ? 'READ_ONLY_WORKSPACE' : 'MIGRATION_FAILED')
  }
  const createdTargets: string[] = []
  const overwrittenTargets: OverwrittenMigrationFile[] = []
  try {
    for (const name of entries) {
      if (!name.endsWith('.card.json')) continue
      const src = assertWithinRoot(join(fromDir, name), fromRoot)
      const dest = assertWithinRoot(join(safeToDir, name), toRoot)
      const bakPath = assertWithinRoot(`${dest}.bak`, toRoot)
      const destExisted = existsSync(dest)
      if (destExisted) {
        const destMs = readCardUpdatedAtMs(dest)
        const srcMs = readCardUpdatedAtMs(src)
        if (destMs !== null && (srcMs === null || destMs >= srcMs)) continue
      }
      let content: string
      let priorData: Buffer | null = null
      let priorBakData: Buffer | null = null
      try {
        content = readFileSync(src, 'utf8')
        if (destExisted) {
          rejectSymlink(dest)
          priorData = readFileSync(dest)
          priorBakData = rejectSymlink(bakPath) ? readFileSync(bakPath) : null
        }
      } catch (err) {
        if (err instanceof Error && err.message === 'INVALID_PATH') throw err
        throw new Error(isFsReadOnlyError(err) ? 'READ_ONLY_WORKSPACE' : 'MIGRATION_FAILED')
      }
      if (priorData !== null) {
        overwrittenTargets.push({ path: dest, data: priorData, bakPath, bakData: priorBakData })
      }
      const writeRes = atomicWriteTextResult(dest, content)
      if (!writeRes.ok) {
        throw new Error(writeRes.readOnly ? 'READ_ONLY_WORKSPACE' : 'MIGRATION_FAILED')
      }
      if (!destExisted) {
        createdTargets.push(dest)
      }
    }
    const fromAssets = join(fromDir, 'assets')
    const toAssets = join(safeToDir, 'assets')
    if (existsSync(fromAssets)) {
      assertWithinRoot(fromAssets, fromRoot)
      const safeToAssets = assertWithinRoot(toAssets, toRoot)
      ensureDirOrThrow(safeToAssets)
      let assetEntries: Dirent[]
      try {
        assetEntries = readdirSync(fromAssets, { withFileTypes: true })
      } catch (err) {
        throw new Error(isFsReadOnlyError(err) ? 'READ_ONLY_WORKSPACE' : 'MIGRATION_FAILED')
      }
      for (const entry of assetEntries) {
        if (!entry.isFile() || entry.name.startsWith('.')) continue
        const srcAsset = assertWithinRoot(join(fromAssets, entry.name), fromRoot)
        const destAsset = assertWithinRoot(join(safeToAssets, entry.name), toRoot)
        if (existsSync(destAsset)) continue
        try {
          atomicWriteBinaryOrThrow(destAsset, readFileSync(srcAsset))
          createdTargets.push(destAsset)
        } catch (err) {
          if (
            err instanceof Error &&
            (err.message === 'READ_ONLY_WORKSPACE' || err.message === 'INVALID_PATH')
          ) {
            throw err
          }
          throw new Error(isFsReadOnlyError(err) ? 'READ_ONLY_WORKSPACE' : 'MIGRATION_FAILED')
        }
      }
    }
    return { created: createdTargets, overwritten: overwrittenTargets }
  } catch (err) {
    rollbackMigration({ created: createdTargets, overwritten: overwrittenTargets })
    throw err
  }
}

export function isSimpleSafeFileName(fileName: string, extPattern: RegExp): boolean {
  if (
    !fileName ||
    fileName.includes('/') ||
    fileName.includes('\\') ||
    fileName.includes('..') ||
    fileName.includes('\0')
  ) {
    return false
  }
  return extPattern.test(fileName)
}

export function lstatSafeFile(filePath: string): BigIntStats | null {
  let st: BigIntStats
  try {
    st = lstatSync(filePath, { bigint: true })
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | null)?.code
    if (code === 'ENOENT' || code === 'ENOTDIR') return null
    if (isFsReadOnlyError(err)) throw new Error('READ_ONLY_WORKSPACE')
    throw new Error('INVALID_PATH')
  }
  if (st.isSymbolicLink()) {
    throw new Error('INVALID_PATH')
  }
  return st
}

export function statSig(st: BigIntStats): string {
  return `${st.ino}:${st.size}:${st.mtimeNs}:${st.ctimeNs}`
}

function matchesIfNoneMatch(headerVal: string | undefined, etag: string): boolean {
  if (!headerVal) return false
  const trimmed = headerVal.trim()
  if (!trimmed) return false
  if (trimmed === etag || trimmed === '*') return true
  return trimmed.split(',').some((part) => part.trim() === etag)
}

export function readBinaryWithEtag(
  candidates: readonly string[],
  fileName: string,
  ifNoneMatch?: string,
): BinaryReadResult | null {
  for (const full of candidates) {
    let st: BigIntStats
    try {
      st = lstatSync(full, { bigint: true })
    } catch (err) {
      const code = (err as NodeJS.ErrnoException | null)?.code
      if (code === 'ENOENT') continue
      if (isFsReadOnlyError(err)) throw new Error('READ_ONLY_WORKSPACE')
      throw new Error('INVALID_PATH')
    }
    if (st.isSymbolicLink()) throw new Error('INVALID_PATH')
    if (!st.isFile()) continue
    const etag = `W/"${st.size}-${st.mtimeNs}"`
    const mime = MIME_BY_EXT[extname(fileName).toLowerCase()] ?? 'application/octet-stream'
    if (matchesIfNoneMatch(ifNoneMatch, etag)) {
      return { notModified: true, mime, etag }
    }
    try {
      return { notModified: false, data: readFileSync(full), mime, etag }
    } catch {
      return null
    }
  }
  return null
}

const FONT_FORMATS = [
  'truetype',
  'opentype',
  'woff2',
] as const satisfies readonly CustomFontEntry['format'][]

export function parseFontIndexEntry(item: unknown): CustomFontEntry | null {
  if (!isRecord(item)) return null
  const rawId = typeof item.id === 'string' ? item.id.trim() : ''
  const rawFamily = typeof item.family === 'string' ? item.family.trim() : ''
  const rawFileName = typeof item.fileName === 'string' ? item.fileName.trim() : ''
  if (!rawId || !rawFamily || !rawFileName) return null
  const format = pickLiteral(item.format, FONT_FORMATS)
  if (!format) return null
  const safeName = basename(rawFileName)
  if (
    !safeName ||
    safeName !== rawFileName ||
    safeName === '.' ||
    safeName === '..' ||
    safeName.includes('\0')
  ) {
    return null
  }
  const addedAt =
    typeof item.addedAt === 'string' && item.addedAt.trim()
      ? item.addedAt.trim()
      : new Date(0).toISOString()
  const sizeBytes =
    typeof item.sizeBytes === 'number' && Number.isFinite(item.sizeBytes) && item.sizeBytes >= 0
      ? item.sizeBytes
      : 0
  return {
    id: rawId,
    family: sliceCodePoints(rawFamily, 64),
    fileName: safeName,
    format,
    sizeBytes,
    addedAt,
  }
}

export function readFontsIndex(metaFile: string): readonly CustomFontEntry[] | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(metaFile, 'utf8'))
  } catch {
    return null
  }
  if (!Array.isArray(parsed)) return null
  const entries: CustomFontEntry[] = []
  for (const item of parsed) {
    const entry = parseFontIndexEntry(item)
    if (entry) entries.push(entry)
  }
  return entries
}
