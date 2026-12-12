import { createHash } from 'node:crypto'
import {
  accessSync,
  type BigIntStats,
  existsSync,
  constants as fsConstants,
  lstatSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  unlinkSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path'
import { pad2, sanitizeFileNameBase, sliceCodePoints } from '../shared/constants.ts'
import {
  type CardDocument,
  type CustomFontEntry,
  createDefaultCard,
  DEFAULT_SETTINGS,
  generateCardId,
  getCardSearchableText,
  isRecord,
  migrateCardDocument,
  normalizeCardId,
  sanitizeSettings,
  type ThemeDefinition,
  type UserSettings,
  validateThemeJson,
} from '../shared/schema.ts'
import type { UiLocale } from '../shared/shell-meta.ts'
import { BUILTIN_THEME_MAP } from '../shared/themes.ts'
import {
  assertSafeChildDir,
  assertWithinRoot,
  atomicWriteBinaryOrThrow,
  atomicWriteJsonOrThrow,
  atomicWriteTextResult,
  type BinaryReadResult,
  detectRasterImageExt,
  ensureDirOrThrow,
  hasValidExportMagic,
  IMAGE_EXT_BY_MIME,
  isBlockedSystemPath,
  isFsReadOnlyError,
  isSimpleSafeFileName,
  isValidFontMagic,
  lstatSafeFile,
  type MigrationUndoRecord,
  migrateCardDirectory,
  readBinaryWithEtag,
  readFontsIndex,
  rejectSymlink,
  resolveRealPathBestEffort,
  rollbackMigration,
  statSig,
} from './fs-security.ts'

export type { BinaryReadResult } from './fs-security.ts'

export interface CardStoreOptions {
  readonly dshHome?: string
  readonly defaultWorkspaceDir?: string
  readonly readOnly?: boolean
}

export interface SaveCardResult {
  readonly card: CardDocument
  readonly path: string
  readonly relativePath: string
  readonly persisted: boolean
  readonly readOnly: boolean
}

export interface ExportSaveResult {
  readonly path: string
  readonly relativePath: string
  readonly bytes: number
}

export function sanitizeFileName(raw: string, fallback: string): string {
  return sanitizeFileNameBase(raw, fallback, 80)
}

interface WorkspaceCardCache {
  readonly files: Map<string, { readonly sig: string; readonly card: CardDocument }>
  sorted: readonly CardDocument[] | null
}

interface FontsListCache {
  readonly metaSig: string
  readonly fileSigs: ReadonlyMap<string, string>
  readonly result: { readonly fonts: readonly CustomFontEntry[]; readonly totalBytes: number }
}

export class CardStore {
  readonly globalRoot: string
  private readonly canonicalGlobalRoot: string
  private defaultWorkspace: string
  private readonly forcedReadOnly: boolean
  private readonly memoryCards = new Map<string, CardDocument>()
  private readonly cardFileCache = new Map<string, WorkspaceCardCache>()
  private settingsCache: UserSettings | null = null
  private customThemesCache: ThemeDefinition[] | null = null
  private fontsCache: FontsListCache | null = null

  constructor(options: CardStoreOptions = {}) {
    const home = options.dshHome ?? process.env.DSH_HOME ?? join(homedir(), '.dsh')
    const rawGlobal = resolve(join(home, 'card-studio'))
    if (existsSync(rawGlobal)) {
      const realGlobal = realpathSync(rawGlobal)
      if (isBlockedSystemPath(realGlobal)) {
        throw new Error('INVALID_WORKSPACE')
      }
      this.globalRoot = realGlobal
      this.canonicalGlobalRoot = realGlobal
    } else {
      const resolvedGlobal = resolveRealPathBestEffort(rawGlobal)
      if (isBlockedSystemPath(resolvedGlobal)) {
        throw new Error('INVALID_WORKSPACE')
      }
      this.globalRoot = rawGlobal
      this.canonicalGlobalRoot = resolvedGlobal
    }
    const rawWs = options.defaultWorkspaceDir?.trim() || process.cwd()
    this.defaultWorkspace = this.sanitizeDefaultWorkspace(rawWs)
    this.forcedReadOnly = options.readOnly === true
  }

  private sanitizeDefaultWorkspace(dir: string): string {
    const resolved = resolve(dir)
    if (isBlockedSystemPath(resolved)) return this.globalRoot
    if (existsSync(resolved)) {
      try {
        if (!statSync(resolved).isDirectory()) return this.globalRoot
        const real = realpathSync(resolved)
        return isBlockedSystemPath(real) ? this.globalRoot : real
      } catch {
        return this.globalRoot
      }
    }
    const ancestorReal = resolveRealPathBestEffort(resolved)
    return isBlockedSystemPath(ancestorReal) ? this.globalRoot : resolved
  }

  setDefaultWorkspace(dir: string): void {
    if (dir?.trim()) {
      this.defaultWorkspace = this.sanitizeDefaultWorkspace(dir)
    }
  }

  getDefaultWorkspace(): string {
    return this.defaultWorkspace
  }

  private resolveGlobalRootReal(): string {
    const raw = resolve(this.globalRoot)
    if (rejectSymlink(raw)) {
      const real = realpathSync(raw)
      if (isBlockedSystemPath(real)) {
        throw new Error('INVALID_WORKSPACE')
      }
      return real
    }
    const best = resolveRealPathBestEffort(raw)
    if (isBlockedSystemPath(best)) {
      throw new Error('INVALID_WORKSPACE')
    }
    return best
  }

  private resolveDefaultWorkspace(): string {
    if (rejectSymlink(this.defaultWorkspace)) {
      return this.validateWorkspaceDir(this.defaultWorkspace)
    }
    const resolved = resolveRealPathBestEffort(this.defaultWorkspace)
    if (isBlockedSystemPath(resolved)) {
      throw new Error('INVALID_WORKSPACE')
    }
    return resolved
  }

  private validateWorkspaceDir(rawWorkspace: string): string {
    const trimmed = rawWorkspace.trim()
    if (!trimmed || trimmed.includes('\0') || /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(trimmed)) {
      throw new Error('INVALID_WORKSPACE')
    }
    if (!isAbsolute(trimmed)) {
      throw new Error('INVALID_WORKSPACE')
    }
    const resolved = resolve(trimmed)
    const globRoot = resolve(this.globalRoot)
    if (resolved === globRoot) {
      return this.resolveGlobalRootReal()
    }
    if (isBlockedSystemPath(resolved)) {
      throw new Error('INVALID_WORKSPACE')
    }
    let realPath: string
    try {
      if (!statSync(resolved).isDirectory()) {
        throw new Error('INVALID_WORKSPACE')
      }
      realPath = realpathSync(resolved)
    } catch {
      throw new Error('INVALID_WORKSPACE')
    }
    if (realPath !== resolved && isBlockedSystemPath(realPath)) {
      throw new Error('INVALID_WORKSPACE')
    }
    if (realPath === this.canonicalGlobalRoot || realPath === globRoot) {
      return this.resolveGlobalRootReal()
    }
    return realPath
  }

  private resolveCardsBase(workspaceDir?: string): {
    readonly root: string
    readonly baseDir: string
  } {
    const validatedWs = workspaceDir?.trim()
      ? this.validateWorkspaceDir(workspaceDir)
      : this.resolveDefaultWorkspace()
    const settings = this.getSettings()
    if (settings.storageMode === 'global') {
      const realGlob = this.resolveGlobalRootReal()
      return { root: realGlob, baseDir: assertSafeChildDir(realGlob, 'cards') }
    }
    return { root: validatedWs, baseDir: assertSafeChildDir(validatedWs, 'cards') }
  }

  private memoryKey(baseDir: string, cleanId: string): string {
    return `${baseDir}::${cleanId}`
  }

  private checkReadOnlyFromBase(root: string, baseDir: string): boolean {
    if (this.forcedReadOnly) return true
    let checkDir = existsSync(baseDir) ? baseDir : root
    while (!existsSync(checkDir)) {
      const parent = dirname(checkDir)
      if (parent === checkDir) return true
      checkDir = parent
    }
    try {
      if (!statSync(checkDir).isDirectory()) return true
      accessSync(checkDir, fsConstants.W_OK)
      return false
    } catch {
      return true
    }
  }

  isReadOnly(workspaceDir?: string): boolean {
    if (this.forcedReadOnly) return true
    const { root, baseDir } = this.resolveCardsBase(workspaceDir)
    return this.checkReadOnlyFromBase(root, baseDir)
  }

  getSettings(): UserSettings {
    if (this.settingsCache) return this.settingsCache
    const realGlob = this.resolveGlobalRootReal()
    const file = assertSafeChildDir(realGlob, 'settings.json')
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8')) as unknown
      this.settingsCache = sanitizeSettings(parsed, DEFAULT_SETTINGS)
      return this.settingsCache
    } catch {}
    this.settingsCache = { ...DEFAULT_SETTINGS }
    return this.settingsCache
  }

  updateSettings(
    patch: Partial<UserSettings> | Record<string, unknown>,
    options: { readonly migrateFromWorkspace?: string; readonly migrateCards?: boolean } = {},
  ): UserSettings {
    const prev = this.getSettings()
    const cleanPatch = isRecord(patch) ? patch : {}
    const next = sanitizeSettings({ ...prev, ...cleanPatch }, prev)

    let migrationUndo: MigrationUndoRecord = { created: [], overwritten: [] }
    if (options.migrateCards && next.storageMode !== prev.storageMode && !this.forcedReadOnly) {
      const ws = options.migrateFromWorkspace
        ? this.validateWorkspaceDir(options.migrateFromWorkspace)
        : this.resolveDefaultWorkspace()
      const realGlob = this.resolveGlobalRootReal()
      const fromRoot = prev.storageMode === 'global' ? realGlob : ws
      const toRoot = next.storageMode === 'global' ? realGlob : ws
      const fromDir = join(fromRoot, 'cards')
      const toDir = join(toRoot, 'cards')
      migrationUndo = migrateCardDirectory(fromDir, toDir, fromRoot, toRoot)
    }

    if (!this.forcedReadOnly) {
      try {
        const realGlob = this.resolveGlobalRootReal()
        const settingsPath = assertWithinRoot(join(realGlob, 'settings.json'), realGlob)
        atomicWriteJsonOrThrow(settingsPath, next)
      } catch (err) {
        rollbackMigration(migrationUndo)
        throw err
      }
    }
    if (migrationUndo.created.length > 0 || migrationUndo.overwritten.length > 0) {
      this.cardFileCache.clear()
    }
    this.settingsCache = next
    return next
  }

  getCustomThemes(): readonly ThemeDefinition[] {
    if (this.customThemesCache) return this.customThemesCache
    const realGlob = this.resolveGlobalRootReal()
    const file = assertWithinRoot(join(realGlob, 'themes.json'), realGlob)
    if (existsSync(file)) {
      try {
        const parsed = JSON.parse(readFileSync(file, 'utf8'))
        if (Array.isArray(parsed)) {
          const valid: ThemeDefinition[] = []
          for (const item of parsed) {
            const res = validateThemeJson(item)
            if (res.ok && res.value && !BUILTIN_THEME_MAP.has(res.value.id)) {
              valid.push(res.value)
            }
          }
          this.customThemesCache = valid
          return valid
        }
      } catch {}
    }
    this.customThemesCache = []
    return []
  }

  importCustomTheme(raw: unknown): {
    readonly ok: boolean
    readonly theme?: ThemeDefinition
    readonly errors: readonly string[]
  } {
    const validated = validateThemeJson(raw)
    if (!validated.ok || !validated.value) {
      return { ok: false, errors: validated.errors }
    }
    if (BUILTIN_THEME_MAP.has(validated.value.id)) {
      return { ok: false, errors: ['id: cannot shadow a built-in theme'] }
    }
    const existing = [...this.getCustomThemes()].filter((t) => t.id !== validated.value!.id)
    existing.unshift(validated.value)
    if (!this.forcedReadOnly) {
      const realGlob = this.resolveGlobalRootReal()
      const themesPath = assertWithinRoot(join(realGlob, 'themes.json'), realGlob)
      atomicWriteJsonOrThrow(themesPath, existing)
    }
    this.customThemesCache = existing
    return { ok: true, theme: validated.value, errors: [] }
  }

  deleteCustomTheme(id: string): boolean {
    const existing = this.getCustomThemes()
    const next = existing.filter((t) => t.id !== id)
    if (next.length === existing.length) return false
    if (!this.forcedReadOnly) {
      const realGlob = this.resolveGlobalRootReal()
      const themesPath = assertWithinRoot(join(realGlob, 'themes.json'), realGlob)
      atomicWriteJsonOrThrow(themesPath, next)
    }
    this.customThemesCache = next
    return true
  }

  private readCardBackup(filePath: string, root: string): CardDocument | null {
    const safeBackup = assertWithinRoot(`${filePath}.bak`, root)
    if (!existsSync(safeBackup)) return null
    try {
      const parsed = JSON.parse(readFileSync(safeBackup, 'utf8'))
      const backup = migrateCardDocument(parsed)
      if (backup && !this.forcedReadOnly) {
        const safePrimary = assertWithinRoot(filePath, root)
        atomicWriteTextResult(safePrimary, JSON.stringify(backup, null, 2), { skipBackup: true })
      }
      return backup
    } catch (err) {
      if (err instanceof Error && err.message === 'INVALID_PATH') throw err
      return null
    }
  }

  private listCardsFromBase(
    root: string,
    baseDir: string,
    options: { readonly q?: string; readonly kind?: string } = {},
  ): readonly CardDocument[] {
    let wsCache = this.cardFileCache.get(baseDir)
    if (!wsCache) {
      wsCache = { files: new Map(), sorted: null }
      this.cardFileCache.set(baseDir, wsCache)
    }
    let changed = false
    const extraBakCards: CardDocument[] = []
    let names: string[] = []
    let dirReadable = true
    try {
      names = readdirSync(baseDir)
    } catch {
      dirReadable = false
    }
    if (dirReadable) {
      const prevCount = wsCache.files.size
      const seen = prevCount > 0 ? new Set<string>() : null
      for (let i = 0; i < names.length; i += 1) {
        const name = names[i]!
        if (!name.endsWith('.card.json')) continue
        const filePath = join(baseDir, name)
        const st = lstatSafeFile(filePath)
        if (!st) continue
        if (!st.isFile()) {
          if (wsCache.files.delete(name)) changed = true
          const bak = this.readCardBackup(filePath, root)
          if (bak) {
            const stAfter = lstatSafeFile(filePath)
            if (stAfter?.isFile()) {
              wsCache.files.set(name, { sig: statSig(stAfter), card: bak })
              seen?.add(name)
              changed = true
              continue
            }
            extraBakCards.push(bak)
          }
          continue
        }
        const sig = statSig(st)
        const cached = prevCount > 0 ? wsCache.files.get(name) : undefined
        if (cached && cached.sig === sig) {
          seen?.add(name)
          continue
        }
        changed = true
        let card: CardDocument | null = null
        try {
          card = migrateCardDocument(JSON.parse(readFileSync(filePath, 'utf8')))
        } catch {
          card = null
        }
        if (card) {
          wsCache.files.set(name, { sig, card })
          seen?.add(name)
        } else {
          const bak = this.readCardBackup(filePath, root)
          if (bak && !this.forcedReadOnly) {
            const stAfter = lstatSafeFile(filePath)
            if (stAfter?.isFile() && statSig(stAfter) !== sig) {
              wsCache.files.set(name, { sig: statSig(stAfter), card: bak })
              seen?.add(name)
            } else {
              wsCache.files.delete(name)
              extraBakCards.push(bak)
            }
          } else {
            wsCache.files.delete(name)
            if (bak) extraBakCards.push(bak)
          }
        }
      }
      if (seen && wsCache.files.size > seen.size) {
        for (const cachedName of wsCache.files.keys()) {
          if (!seen.has(cachedName)) {
            wsCache.files.delete(cachedName)
            changed = true
          }
        }
      }
    } else if (wsCache.files.size > 0) {
      wsCache.files.clear()
      changed = true
    }

    if (changed || wsCache.sorted === null) {
      const byId = new Map<string, CardDocument>()
      for (const entry of wsCache.files.values()) {
        byId.set(entry.card.id, entry.card)
      }
      wsCache.sorted = [...byId.values()].sort((a, b) =>
        a.updatedAt > b.updatedAt ? -1 : a.updatedAt < b.updatedAt ? 1 : 0,
      )
    }

    let list: readonly CardDocument[] = wsCache.sorted
    const prefix = `${baseDir}::`
    let hasMemForBase = false
    if (this.memoryCards.size > 0) {
      for (const key of this.memoryCards.keys()) {
        if (key.startsWith(prefix)) {
          hasMemForBase = true
          break
        }
      }
    }
    if (hasMemForBase || extraBakCards.length > 0) {
      const byId = new Map<string, CardDocument>()
      for (const c of wsCache.sorted) byId.set(c.id, c)
      for (const c of extraBakCards) byId.set(c.id, c)
      for (const [key, mem] of this.memoryCards.entries()) {
        if (!key.startsWith(prefix)) continue
        const existing = byId.get(mem.id)
        if (!existing || mem.updatedAt >= existing.updatedAt) {
          byId.set(mem.id, mem)
        }
      }
      list = [...byId.values()].sort((a, b) =>
        a.updatedAt > b.updatedAt ? -1 : a.updatedAt < b.updatedAt ? 1 : 0,
      )
    }

    const hasKind = Boolean(options.kind && options.kind !== 'all')
    const query = options.q?.trim().toLowerCase() ?? ''
    if (!hasKind && !query) {
      return list.slice()
    }
    let filtered = list
    if (hasKind) {
      filtered = filtered.filter((c) => c.kind === options.kind)
    }
    if (query) {
      filtered = filtered.filter(
        (c) => getCardSearchableText(c).includes(query) || c.id.toLowerCase().includes(query),
      )
    }
    return filtered === list ? list.slice() : filtered
  }

  listCards(
    options: { readonly workspaceDir?: string; readonly q?: string; readonly kind?: string } = {},
  ): readonly CardDocument[] {
    const { root, baseDir } = this.resolveCardsBase(options.workspaceDir)
    return this.listCardsFromBase(root, baseDir, options)
  }

  listCardsWithAccess(
    options: { readonly workspaceDir?: string; readonly q?: string; readonly kind?: string } = {},
  ): { readonly cards: readonly CardDocument[]; readonly readOnly: boolean } {
    if (this.listCards !== CardStore.prototype.listCards) {
      return {
        cards: this.listCards(options),
        readOnly: this.isReadOnly(options.workspaceDir),
      }
    }
    const { root, baseDir } = this.resolveCardsBase(options.workspaceDir)
    return {
      cards: this.listCardsFromBase(root, baseDir, options),
      readOnly: this.checkReadOnlyFromBase(root, baseDir),
    }
  }

  getCard(id: string, workspaceDir?: string): CardDocument | null {
    const cleanId = normalizeCardId(id)
    if (!cleanId) return null
    const { root, baseDir } = this.resolveCardsBase(workspaceDir)
    const fileName = `${cleanId}.card.json`
    const filePath = assertWithinRoot(join(baseDir, fileName), root)
    const mem = this.memoryCards.get(this.memoryKey(baseDir, cleanId))
    let disk: CardDocument | null = null
    let st: BigIntStats | null = null
    try {
      st = lstatSync(filePath, { bigint: true })
    } catch (err) {
      const code = (err as NodeJS.ErrnoException | null)?.code
      if (code !== 'ENOENT') {
        if (isFsReadOnlyError(err)) throw new Error('READ_ONLY_WORKSPACE')
        throw new Error('INVALID_PATH')
      }
    }
    if (st?.isSymbolicLink()) {
      throw new Error('INVALID_PATH')
    }
    if (st?.isFile()) {
      const sig = statSig(st)
      const wsCache = this.cardFileCache.get(baseDir)
      const cached = wsCache?.files.get(fileName)
      if (cached && cached.sig === sig) {
        disk = cached.card
      } else {
        try {
          disk = migrateCardDocument(JSON.parse(readFileSync(filePath, 'utf8')))
        } catch {
          disk = null
        }
        if (disk && wsCache) {
          wsCache.files.set(fileName, { sig, card: disk })
          wsCache.sorted = null
        }
      }
    }
    if (!disk) {
      disk = this.readCardBackup(filePath, root)
    }
    if (mem && disk) {
      return mem.updatedAt >= disk.updatedAt ? mem : disk
    }
    return mem ?? disk
  }

  saveCard(input: CardDocument, workspaceDir?: string): SaveCardResult {
    const cleanId = normalizeCardId(input.id) ?? generateCardId()
    const now = new Date().toISOString()
    const card: CardDocument = {
      ...input,
      schema: 1,
      id: cleanId,
      createdAt: input.createdAt || now,
      updatedAt: now,
    }
    const { root, baseDir } = this.resolveCardsBase(workspaceDir)
    const memKey = this.memoryKey(baseDir, cleanId)
    const fileName = `${cleanId}.card.json`
    const filePath = assertWithinRoot(join(baseDir, fileName), root)
    assertWithinRoot(`${filePath}.bak`, root)
    const rel = relative(root, filePath).replace(/\\/g, '/')
    if (this.forcedReadOnly) {
      this.memoryCards.set(memKey, card)
      return { card, path: filePath, relativePath: rel, persisted: false, readOnly: true }
    }
    const writeRes = atomicWriteTextResult(filePath, JSON.stringify(card))
    if (writeRes.ok) {
      this.memoryCards.delete(memKey)
      const wsCache = this.cardFileCache.get(baseDir)
      if (wsCache) {
        try {
          const st = lstatSync(filePath, { bigint: true })
          if (st.isFile() && !st.isSymbolicLink()) {
            wsCache.files.set(fileName, { sig: statSig(st), card })
          } else {
            wsCache.files.delete(fileName)
          }
        } catch {
          wsCache.files.delete(fileName)
        }
        wsCache.sorted = null
      }
    } else if (writeRes.readOnly) {
      this.memoryCards.set(memKey, card)
    }
    return {
      card,
      path: filePath,
      relativePath: rel,
      persisted: writeRes.ok,
      readOnly: writeRes.readOnly,
    }
  }

  duplicateCard(id: string, workspaceDir?: string, locale?: UiLocale): SaveCardResult | null {
    const src = this.getCard(id, workspaceDir)
    if (!src) return null
    const now = new Date().toISOString()
    const effectiveLang = locale ?? this.getSettings().language
    const suffix = effectiveLang === 'en' ? 'Copy' : '副本'
    const firstPage = src.content.pages[0]
    const baseTitle = firstPage?.title || src.title
    const nextTitle = baseTitle ? `${baseTitle} (${suffix})` : ''
    const nextPages =
      src.content.pages.length > 0
        ? src.content.pages.map((pg, idx) =>
            idx === 0 && nextTitle ? { ...pg, title: nextTitle } : pg,
          )
        : undefined
    const copy = createDefaultCard({
      ...src,
      id: generateCardId(),
      title: nextTitle,
      content: nextPages ? { ...src.content, pages: nextPages } : src.content,
      createdAt: now,
      updatedAt: now,
    })
    return this.saveCard(copy, workspaceDir)
  }

  deleteCard(id: string, workspaceDir?: string): boolean {
    const cleanId = normalizeCardId(id)
    if (!cleanId) return false
    const { root, baseDir } = this.resolveCardsBase(workspaceDir)
    const filePath = assertWithinRoot(join(baseDir, `${cleanId}.card.json`), root)
    const bakPath = assertWithinRoot(`${filePath}.bak`, root)
    const hadMem = this.memoryCards.delete(this.memoryKey(baseDir, cleanId))
    let hadDisk = false
    if (this.forcedReadOnly) {
      if (!hadMem && (existsSync(filePath) || existsSync(bakPath))) {
        throw new Error('READ_ONLY_WORKSPACE')
      }
      return hadMem
    }
    for (const target of [filePath, bakPath]) {
      if (!existsSync(target)) continue
      try {
        unlinkSync(target)
        hadDisk = true
      } catch (err) {
        if (isFsReadOnlyError(err)) {
          throw new Error('READ_ONLY_WORKSPACE')
        }
      }
    }
    const wsCache = this.cardFileCache.get(baseDir)
    if (wsCache) {
      wsCache.files.delete(`${cleanId}.card.json`)
      wsCache.sorted = null
    }
    return hadMem || hadDisk
  }

  saveAsset(
    dataUrl: string,
    workspaceDir?: string,
  ): { readonly hash: string; readonly fileName: string; readonly urlPath: string } | null {
    if (this.forcedReadOnly) {
      throw new Error('READ_ONLY_WORKSPACE')
    }
    const match = /^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=\s]+)$/i.exec(
      dataUrl.trim(),
    )
    if (!match) return null
    const mime = match[1]!.toLowerCase()
    const ext = IMAGE_EXT_BY_MIME[mime]
    if (!ext) return null
    const buf = Buffer.from(match[2]!, 'base64')
    if (buf.length === 0 || buf.length > 8 * 1024 * 1024) return null
    const detectedExt = detectRasterImageExt(buf)
    if (!detectedExt || detectedExt !== ext) return null
    const hash = createHash('sha256').update(buf).digest('hex').slice(0, 16)
    const fileName = `${hash}${ext}`
    const { root, baseDir } = this.resolveCardsBase(workspaceDir)
    const realGlob = this.resolveGlobalRootReal()
    let persistedCount = 0
    let lastError: unknown = null
    for (const { dirRoot, assetsDir } of [
      { dirRoot: realGlob, assetsDir: join(realGlob, 'assets') },
      { dirRoot: root, assetsDir: join(baseDir, 'assets') },
    ]) {
      try {
        const safeAssetsDir = assertWithinRoot(assetsDir, dirRoot)
        ensureDirOrThrow(safeAssetsDir, 'WRITE_FAILED')
        const dest = assertWithinRoot(join(safeAssetsDir, fileName), dirRoot)
        if (existsSync(dest)) {
          persistedCount += 1
          continue
        }
        atomicWriteBinaryOrThrow(dest, buf)
        persistedCount += 1
      } catch (err) {
        if (err instanceof Error && err.message === 'INVALID_PATH') throw err
        lastError = err
      }
    }
    if (persistedCount === 0) {
      if (lastError instanceof Error) throw lastError
      throw new Error('WRITE_FAILED')
    }
    return {
      hash,
      fileName,
      urlPath: `/api/card-studio/assets/${fileName}`,
    }
  }

  readAsset(
    fileName: string,
    workspaceDir?: string,
  ): { readonly data: Buffer; readonly mime: string; readonly etag: string } | null {
    const res = this.readAssetResponse(fileName, workspaceDir)
    if (!res || res.notModified) return null
    return { data: res.data, mime: res.mime, etag: res.etag }
  }

  readAssetResponse(
    fileName: string,
    workspaceDir?: string,
    ifNoneMatch?: string,
  ): BinaryReadResult | null {
    if (!isSimpleSafeFileName(fileName, /^[a-zA-Z0-9_-]+\.(?:png|jpe?g|webp|gif)$/i)) {
      return null
    }
    const { root, baseDir } = this.resolveCardsBase(workspaceDir)
    const realGlob = this.resolveGlobalRootReal()
    const wsAsset = assertWithinRoot(join(baseDir, 'assets', fileName), root)
    const globAsset = assertWithinRoot(join(realGlob, 'assets', fileName), realGlob)
    return readBinaryWithEtag([wsAsset, globAsset], fileName, ifNoneMatch)
  }

  saveExportFile(options: {
    readonly title: string
    readonly pageIndex: number
    readonly ext: 'png' | 'jpg' | 'webp' | 'zip'
    readonly base64Data: string
    readonly workspaceDir?: string
    readonly locale?: UiLocale
  }): ExportSaveResult {
    if (this.forcedReadOnly) {
      throw new Error('READ_ONLY_WORKSPACE')
    }
    if (!Number.isInteger(options.pageIndex) || options.pageIndex < 0) {
      throw new Error('INVALID_PAGE_INDEX')
    }
    const buf = Buffer.from(options.base64Data, 'base64')
    if (
      buf.length === 0 ||
      buf.length > 32 * 1024 * 1024 ||
      !hasValidExportMagic(buf, options.ext)
    ) {
      throw new Error('INVALID_EXPORT_BUFFER')
    }
    const { root, baseDir } = this.resolveCardsBase(options.workspaceDir)
    const exportsDir = assertWithinRoot(join(baseDir, 'exports'), root)
    ensureDirOrThrow(exportsDir, 'WRITE_FAILED')
    const stamp = new Date().toISOString().slice(0, 10)
    const effectiveLang = options.locale ?? this.getSettings().language
    const defaultPrefix = effectiveLang === 'en' ? 'card-studio' : '方寸卡片'
    const stem = sanitizeFileName(options.title, `${defaultPrefix}-${stamp}`)
    const suffix = options.ext === 'zip' ? '' : `-${pad2(options.pageIndex)}`
    const fileName = `${stem}${suffix}.${options.ext}`
    const target = assertWithinRoot(join(exportsDir, fileName), root)
    atomicWriteBinaryOrThrow(target, buf)
    return {
      path: target,
      relativePath: relative(root, target).replace(/\\/g, '/'),
      bytes: buf.length,
    }
  }

  listFonts(): { readonly fonts: readonly CustomFontEntry[]; readonly totalBytes: number } {
    const realGlob = this.resolveGlobalRootReal()
    const fontsDir = assertWithinRoot(join(realGlob, 'fonts'), realGlob)
    const metaFile = join(fontsDir, 'index.json')
    const metaSt = lstatSafeFile(metaFile)
    if (!metaSt?.isFile()) {
      this.fontsCache = null
      return { fonts: [], totalBytes: 0 }
    }
    const metaSig = statSig(metaSt)
    if (this.fontsCache && this.fontsCache.metaSig === metaSig) {
      let valid = true
      for (const [safeName, expectedSig] of this.fontsCache.fileSigs.entries()) {
        const st = lstatSafeFile(join(fontsDir, safeName))
        const actualSig = st?.isFile() ? statSig(st) : ''
        if (actualSig !== expectedSig) {
          valid = false
          break
        }
      }
      if (valid) return this.fontsCache.result
    }
    const indexEntries = readFontsIndex(metaFile)
    if (!indexEntries) {
      this.fontsCache = null
      return { fonts: [], totalBytes: 0 }
    }
    const fonts: CustomFontEntry[] = []
    const fileSigs = new Map<string, string>()
    let totalBytes = 0
    for (const entry of indexEntries) {
      const st = lstatSafeFile(join(fontsDir, entry.fileName))
      if (!st?.isFile()) {
        fileSigs.set(entry.fileName, '')
        continue
      }
      const sz = Number(st.size)
      totalBytes += sz
      fileSigs.set(entry.fileName, statSig(st))
      fonts.push({ ...entry, sizeBytes: sz })
    }
    const result = { fonts, totalBytes }
    this.fontsCache = { metaSig, fileSigs, result }
    return result
  }

  importFont(options: {
    readonly family: string
    readonly fileName: string
    readonly base64Data: string
  }): CustomFontEntry {
    if (this.forcedReadOnly) throw new Error('READ_ONLY_WORKSPACE')
    const ext = extname(options.fileName).toLowerCase()
    const format =
      ext === '.woff2' ? 'woff2' : ext === '.otf' ? 'opentype' : ext === '.ttf' ? 'truetype' : null
    if (!format) throw new Error('UNSUPPORTED_FONT_FORMAT')
    const buf = Buffer.from(options.base64Data, 'base64')
    if (buf.length === 0 || buf.length > 24 * 1024 * 1024) {
      throw new Error('INVALID_FONT_SIZE')
    }
    if (!isValidFontMagic(buf, format)) {
      throw new Error('INVALID_FONT_DATA')
    }
    const realGlob = this.resolveGlobalRootReal()
    const fontsDir = assertWithinRoot(join(realGlob, 'fonts'), realGlob)
    ensureDirOrThrow(fontsDir, 'WRITE_FAILED')
    const hash = createHash('sha256').update(buf).digest('hex').slice(0, 12)
    const id = `font_${hash}`
    const safeFileName = `${id}${ext}`
    const fontPath = assertWithinRoot(join(fontsDir, safeFileName), realGlob)
    const metaPath = assertWithinRoot(join(fontsDir, 'index.json'), realGlob)
    const existedBefore = existsSync(fontPath)
    atomicWriteBinaryOrThrow(fontPath, buf)
    const safeFamily = sliceCodePoints(
      options.family.replace(/['"\\;{}<>()\r\n\u0000-\u001f]/g, '').trim(),
      64,
    )
    const entry: CustomFontEntry = {
      id,
      family: safeFamily || `CustomFont_${hash.slice(0, 6)}`,
      fileName: safeFileName,
      format,
      sizeBytes: buf.length,
      addedAt: new Date().toISOString(),
    }
    const existing = this.listFonts().fonts.filter((f) => f.id !== id)
    existing.unshift(entry)
    this.fontsCache = null
    const writeRes = atomicWriteTextResult(metaPath, JSON.stringify(existing, null, 2))
    if (!writeRes.ok) {
      if (!existedBefore) {
        try {
          rmSync(fontPath, { force: true })
        } catch {}
      }
      throw new Error(writeRes.readOnly ? 'READ_ONLY_WORKSPACE' : 'WRITE_FAILED')
    }
    return entry
  }

  readFontFile(
    fileName: string,
  ): { readonly data: Buffer; readonly mime: string; readonly etag: string } | null {
    const res = this.readFontFileResponse(fileName)
    if (!res || res.notModified) return null
    return { data: res.data, mime: res.mime, etag: res.etag }
  }

  readFontFileResponse(fileName: string, ifNoneMatch?: string): BinaryReadResult | null {
    if (!isSimpleSafeFileName(fileName, /^[a-zA-Z0-9_-]+\.(?:ttf|otf|woff2)$/i)) {
      return null
    }
    const realGlob = this.resolveGlobalRootReal()
    const full = assertWithinRoot(join(realGlob, 'fonts', fileName), realGlob)
    return readBinaryWithEtag([full], fileName, ifNoneMatch)
  }

  deleteFont(id: string): boolean {
    if (this.forcedReadOnly) throw new Error('READ_ONLY_WORKSPACE')
    const realGlob = this.resolveGlobalRootReal()
    const fontsDir = assertWithinRoot(join(realGlob, 'fonts'), realGlob)
    const existing = this.listFonts().fonts
    const target = existing.find((f) => f.id === id)
    if (!target) return false
    const next = existing.filter((f) => f.id !== id)
    const metaPath = assertWithinRoot(join(fontsDir, 'index.json'), realGlob)
    atomicWriteJsonOrThrow(metaPath, next)
    this.fontsCache = null
    try {
      const targetFont = assertWithinRoot(join(fontsDir, basename(target.fileName)), realGlob)
      rmSync(targetFont, { force: true })
    } catch {}
    return true
  }

  clearFonts(): void {
    if (this.forcedReadOnly) throw new Error('READ_ONLY_WORKSPACE')
    this.fontsCache = null
    const realGlob = this.resolveGlobalRootReal()
    const fontsDir = assertWithinRoot(join(realGlob, 'fonts'), realGlob)
    if (existsSync(fontsDir)) {
      try {
        rmSync(fontsDir, { recursive: true, force: true })
      } catch (err) {
        throw new Error(isFsReadOnlyError(err) ? 'READ_ONLY_WORKSPACE' : 'WRITE_FAILED')
      }
    }
  }
}
