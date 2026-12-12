import { existsSync, readFileSync } from 'node:fs'
import { readFile, utimes } from 'node:fs/promises'
import { builtinModules, createRequire } from 'node:module'
import { dirname, isAbsolute, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { transform } from 'lightningcss'
import type { UserConfig } from 'tsdown'
import { PLATFORM_MODULES } from './web-platform.ts'

const CSS_VIRTUAL_PREFIX = '\0dsh-css:'
const CSS_VIRTUAL_SUFFIX = '.mjs'
const NODE_STUB_ID = '\0dsh-node-empty'
const NODE_BUILTINS = new Set([...builtinModules, ...builtinModules.map((m) => `node:${m}`)])
const ARIA_FORBIDDEN = /^react-aria-components(\/|$)/
const MAX_MAIN_CLIENT_BYTES = 100 * 1024

interface BundleBudgetFile {
  readonly gzipLevel?: number
  readonly chunks?: Readonly<
    Record<string, { readonly maxRawBytes: number; readonly maxGzipBytes: number }>
  >
}

const BUNDLE_BUDGET_PATH = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../.bundle-budget.json',
)
const BUNDLE_BUDGET: BundleBudgetFile | null = existsSync(BUNDLE_BUDGET_PATH)
  ? (JSON.parse(readFileSync(BUNDLE_BUDGET_PATH, 'utf8')) as BundleBudgetFile)
  : null

const BUILD_MODE = process.env.CARD_DEV_BUILD === '1' ? 'development' : 'production'
const NODE_ENV = JSON.stringify(BUILD_MODE)

export const CLIENT_EXTERNALS: readonly string[] = [...PLATFORM_MODULES]

function assertChunkBudget(relFile: string, code: string): void {
  if (BUILD_MODE !== 'production') return
  const buf = Buffer.from(code, 'utf8')
  const rawBytes = buf.length
  if (relFile === 'lib/client.js' && rawBytes >= MAX_MAIN_CLIENT_BYTES) {
    throw new Error(
      `client bundle size gate: lib/client.js is ${rawBytes} bytes (>= ${MAX_MAIN_CLIENT_BYTES} bytes limit)`,
    )
  }
  const limit = BUNDLE_BUDGET?.chunks?.[relFile]
  if (!limit) return
  const gzipLevel = BUNDLE_BUDGET?.gzipLevel ?? 9
  const gzipBytes = gzipSync(buf, { level: gzipLevel }).length
  if (rawBytes > limit.maxRawBytes) {
    throw new Error(
      `bundle budget gate: ${relFile} raw ${rawBytes} B > ${limit.maxRawBytes} B (.bundle-budget.json)`,
    )
  }
  if (gzipBytes > limit.maxGzipBytes) {
    throw new Error(
      `bundle budget gate: ${relFile} gzip ${gzipBytes} B > ${limit.maxGzipBytes} B (.bundle-budget.json)`,
    )
  }
}

function browserChunkInputOptions(): NonNullable<UserConfig['inputOptions']> {
  return {
    platform: 'browser',
    transform: {
      jsx: {
        runtime: 'classic',
        pragma: '_h',
        pragmaFrag: '_F',
      },
    },
    onLog(level, log, defaultHandler) {
      if (
        log.code === 'MODULE_LEVEL_DIRECTIVE' &&
        typeof log.message === 'string' &&
        log.message.includes('use client')
      ) {
        return
      }
      defaultHandler(level, log)
    },
  }
}

export interface PluginBuildOptions {
  readonly libExternal?: readonly (string | RegExp)[]
}

export function pluginBuild(id: string, options: PluginBuildOptions = {}): UserConfig[] {
  return [
    hostConfig(id, options.libExternal ?? []),
    clientChunkConfig(id, 'client.studio.js', 'src/client/chunks/studio-chunk.ts'),
    clientConfig(id),
  ]
}

function hostConfig(id: string, extraExternal: readonly (string | RegExp)[]): UserConfig {
  return {
    name: id,
    entry: ['src/index.ts'],
    outDir: 'lib',
    format: ['esm'],
    platform: 'node',
    target: 'es2024',
    fixedExtension: false,
    dts: false,
    minify: true,
    clean: false,
    deps: {
      onlyBundle: false,
      neverBundle: ['@deepseek-ai/cordis', ...NODE_BUILTINS, ...extraExternal],
      alwaysBundle: (dep: string) => {
        if (dep === '@deepseek-ai/cordis' || dep.startsWith('@deepseek-ai/')) return false
        if (NODE_BUILTINS.has(dep)) return false
        return true
      },
    },
    plugins: [
      {
        name: 'dsh-host-bundle-budget',
        generateBundle(
          _options: unknown,
          bundle: Record<string, { type?: string; fileName?: string; code?: string }>,
        ) {
          for (const item of Object.values(bundle)) {
            if (
              item.type === 'chunk' &&
              item.fileName === 'index.js' &&
              typeof item.code === 'string'
            ) {
              assertChunkBudget('lib/index.js', item.code)
            }
          }
        },
      },
    ],
    outputOptions: {
      comments: false,
    },
  }
}

function sharedBrowserPlugins(id: string) {
  return [
    {
      name: 'dsh-client-node-stub',
      resolveId(source: string, importer?: string) {
        if (NODE_BUILTINS.has(source)) return NODE_STUB_ID
        if (importer?.endsWith('chunk-loader.ts') && source.startsWith('./chunks/')) {
          return NODE_STUB_ID
        }
        return null
      },
      load(modId: string) {
        if (modId === NODE_STUB_ID) {
          return [
            'export default {};',
            'export const readFileSync = undefined, writeFileSync = undefined, existsSync = undefined;',
            'export const join = undefined, resolve = undefined, dirname = undefined;',
          ].join('\n')
        }
        return null
      },
    },
    {
      name: 'dsh-client-bundle-purity',
      resolveId(source: string) {
        if (ARIA_FORBIDDEN.test(source)) {
          throw new Error(
            `client bundle purity: "${source}" is banned; use native accessible HTML/ARIA controls`,
          )
        }
        if (!source.startsWith('@deepseek-ai/')) return null
        if (CLIENT_EXTERNALS.includes(source)) return null
        throw new Error(
          `client bundle purity: "${source}" is not a DSH platform module; use cordis services or type-only imports`,
        )
      },
    },
    cssInlinePlugin(id),
  ]
}

function clientChunkConfig(id: string, chunkFileName: string, entryPath: string): UserConfig {
  return {
    name: `${id}/${chunkFileName}`,
    entry: { chunk: entryPath },
    outDir: 'lib',
    format: 'cjs',
    platform: 'browser',
    target: 'es2022',
    dts: false,
    minify: true,
    clean: false,
    deps: {
      onlyBundle: false,
      neverBundle: [...CLIENT_EXTERNALS],
      alwaysBundle: (dep: string) => !CLIENT_EXTERNALS.includes(dep),
    },
    define: {
      'process.env.NODE_ENV': NODE_ENV,
      'import.meta.env.MODE': NODE_ENV,
      'import.meta.env': JSON.stringify({ MODE: BUILD_MODE }),
      __DSH_BUNDLED_CLIENT__: 'true',
    },
    inputOptions: browserChunkInputOptions(),
    plugins: [
      ...sharedBrowserPlugins(id),
      {
        name: `dsh-client-chunk-wrap:${chunkFileName}`,
        generateBundle(
          _options: unknown,
          bundle: Record<string, { type?: string; fileName?: string; code?: string }>,
        ) {
          for (const item of Object.values(bundle)) {
            if (
              item.type === 'chunk' &&
              item.fileName === chunkFileName &&
              typeof item.code === 'string'
            ) {
              item.code = [
                `window.__ModuleLoader__.load({ id: ${JSON.stringify(id)}, chunk: ${JSON.stringify(chunkFileName)}, factory: (require) => {`,
                'var module = { exports: {} }; var exports = module.exports;',
                'var { createElement: _h, Fragment: _F } = require("react");',
                item.code.trim(),
                'return module.exports; } });',
              ].join('\n')
              assertChunkBudget(`lib/${chunkFileName}`, item.code)
            } else if (item.type === 'chunk') {
              throw new Error(
                `client chunk "${chunkFileName}" emitted unexpected sub-chunk "${item.fileName}"`,
              )
            }
          }
        },
        async writeBundle() {
          const mainEntry = resolve('lib/client.js')
          if (existsSync(mainEntry)) {
            const now = new Date()
            await utimes(mainEntry, now, now).catch(() => {})
          }
        },
      },
    ],
    outputOptions: {
      entryFileNames: chunkFileName,
      codeSplitting: false,
      comments: false,
    },
  }
}

function clientConfig(id: string): UserConfig {
  return {
    name: `${id}/client`,
    entry: { client: 'src/client/index.ts' },
    outDir: 'lib',
    format: 'cjs',
    platform: 'browser',
    target: 'es2022',
    dts: false,
    minify: true,
    clean: false,
    deps: {
      onlyBundle: false,
      neverBundle: [...CLIENT_EXTERNALS],
      alwaysBundle: (dep: string) => !CLIENT_EXTERNALS.includes(dep),
    },
    define: {
      'process.env.NODE_ENV': NODE_ENV,
      'import.meta.env.MODE': NODE_ENV,
      'import.meta.env': JSON.stringify({ MODE: BUILD_MODE }),
      __DSH_BUNDLED_CLIENT__: 'true',
    },
    inputOptions: browserChunkInputOptions(),
    plugins: [
      ...sharedBrowserPlugins(id),
      {
        name: 'dsh-client-module-loader-wrap',
        generateBundle(
          _options: unknown,
          bundle: Record<string, { type?: string; fileName?: string; code?: string }>,
        ) {
          for (const item of Object.values(bundle)) {
            if (
              item.type === 'chunk' &&
              item.fileName === 'client.js' &&
              typeof item.code === 'string'
            ) {
              item.code = [
                `window.__ModuleLoader__.load({ id: ${JSON.stringify(id)}, factory: (require) => {`,
                'var module = { exports: {} }; var exports = module.exports;',
                'var { createElement: _h, Fragment: _F } = require("react");',
                item.code.trim(),
                'return module.exports; } });',
              ].join('\n')
              assertChunkBudget('lib/client.js', item.code)
            } else if (item.type === 'chunk') {
              throw new Error(`client entry emitted unexpected chunk "${item.fileName}"`)
            }
          }
        },
      },
    ],
    outputOptions: {
      entryFileNames: 'client.js',
      codeSplitting: false,
      comments: false,
    },
  }
}

function resolveCssFile(specifier: string, importer: string | undefined): string | undefined {
  if (specifier.startsWith('.') || isAbsolute(specifier)) {
    if (importer === undefined) return specifier
    const cleanImporter = importer.startsWith('file://')
      ? fileURLToPath(importer)
      : (importer.split('?')[0] ?? importer)
    return resolve(dirname(cleanImporter), specifier)
  }
  try {
    return createRequire(
      importer !== undefined && existsSync(importer) ? importer : import.meta.url,
    ).resolve(specifier)
  } catch {
    return undefined
  }
}

const LOCAL_CSS_IMPORT_RE = /^@import\s+['"](\.[^'"]+\.css)['"]\s*;\s*$/

async function readExpandedCssSource(
  filePath: string,
  addWatchFile: (f: string) => void,
  seen = new Set<string>(),
): Promise<string> {
  const abs = resolve(filePath)
  if (seen.has(abs)) return ''
  seen.add(abs)
  addWatchFile(abs)
  const raw = await readFile(abs, 'utf8')
  const parts: string[] = []
  for (const line of raw.split('\n')) {
    const match = LOCAL_CSS_IMPORT_RE.exec(line.trim())
    if (match?.[1]) {
      const target = resolve(dirname(abs), match[1])
      parts.push(await readExpandedCssSource(target, addWatchFile, seen))
    } else {
      parts.push(line)
    }
  }
  return parts.join('\n')
}

function encodeShortCssId(index: number): string {
  const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'
  let n = index
  let out = ''
  do {
    out = chars[n % chars.length]! + out
    n = Math.floor(n / chars.length) - 1
  } while (n >= 0)
  return out
}

const MODULE_CSS_IMPORT_RE =
  /^import\s+([A-Za-z_$][\w$]*)\s+from\s+(['"])([^'"]+\.module\.css)\2[ \t]*;?/gm

function cssInlinePlugin(id: string) {
  const files = new Map<string, string>()
  const compiledModules = new Map<
    string,
    Promise<{ readonly cssText: string; readonly classMap: Readonly<Record<string, string>> }>
  >()

  const compileCss = (file: string, isModule: boolean, addWatch: (f: string) => void) => {
    const key = `${isModule ? 'm' : 'g'}:${file}`
    const cached = compiledModules.get(key)
    if (cached) return cached
    const task = (async () => {
      const expandedCss = await readExpandedCssSource(file, addWatch)
      const { code, exports } = transform({
        filename: file,
        code: Buffer.from(expandedCss, 'utf8'),
        cssModules: isModule ? { pattern: 'fc_[hash]_[local]' } : undefined,
        minify: true,
      })
      const classMap: Record<string, string> = {}
      const renameMap = new Map<string, string>()
      let idx = 0
      for (const [local, exp] of Object.entries(exports ?? {}).sort(([a], [b]) =>
        a < b ? -1 : 1,
      )) {
        const shortName = isModule
          ? `fc_${exp.name.slice(3, 5)}${encodeShortCssId(idx++)}`
          : exp.name
        classMap[local] = shortName
        if (shortName !== exp.name) renameMap.set(exp.name, shortName)
      }
      const rawCss = code.toString()
      const cssText =
        renameMap.size > 0
          ? rawCss.replace(
              /(?<![A-Za-z0-9_-])fc_[A-Za-z0-9_-]+(?![A-Za-z0-9_-])/g,
              (token) => renameMap.get(token) ?? token,
            )
          : rawCss
      return { cssText, classMap }
    })()
    compiledModules.set(key, task)
    return task
  }

  return {
    name: 'dsh-css-inline',
    resolveId(source: string, importer: string | undefined) {
      const specifier = source.split('?')[0] ?? source
      if (!specifier.endsWith('.css')) return null
      const abs = resolveCssFile(specifier, importer)
      if (abs === undefined) return null
      const kind = specifier.endsWith('.module.css') ? 'module' : 'global'
      const virtualId = `${CSS_VIRTUAL_PREFIX}${kind}:${abs}${CSS_VIRTUAL_SUFFIX}`
      files.set(virtualId, abs)
      return virtualId
    },
    async transform(source: string, importer: string) {
      if (!importer.endsWith('.ts') && !importer.endsWith('.tsx')) return null
      if (!source.includes('.module.css')) return null
      const addWatch = (f: string) => {
        ;(this as unknown as { addWatchFile(dep: string): void }).addWatchFile(f)
      }
      let next = source
      let changed = false
      const matches = [...source.matchAll(MODULE_CSS_IMPORT_RE)]
      for (const m of matches) {
        const ident = m[1]!
        const quote = m[2]!
        const spec = m[3]!
        const abs = resolveCssFile(spec, importer)
        if (!abs) continue
        const { classMap } = await compileCss(abs, true, addWatch)
        const bareImportLine = `import ${quote}${spec}${quote};`
        const withoutImport = next.replace(m[0], bareImportLine)
        const memberRe = new RegExp(`(?<![.\\w$])${ident}\\.([A-Za-z_$][\\w$]*)\\b`, 'g')
        let allKnown = true
        const replaced = withoutImport.replace(memberRe, (full, key: string) => {
          const mapped = classMap[key]
          if (!mapped) {
            allKnown = false
            return full
          }
          return JSON.stringify(mapped)
        })
        const strippedStrings = replaced.replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"/g, '')
        const remainingIdentRe = new RegExp(`(?<![.\\w$/])${ident}(?![\\w$])`)
        if (allKnown && !remainingIdentRe.test(strippedStrings)) {
          next = replaced
          changed = true
        }
      }
      return changed ? { code: next, map: null } : null
    },
    async load(virtualId: string) {
      if (!virtualId.startsWith(CSS_VIRTUAL_PREFIX)) return null
      const rest = virtualId.slice(CSS_VIRTUAL_PREFIX.length, -CSS_VIRTUAL_SUFFIX.length)
      const isModule = rest.startsWith('module:')
      const file = files.get(virtualId) ?? rest.slice(7)
      const addWatch = (f: string) => {
        ;(this as unknown as { addWatchFile(dep: string): void }).addWatchFile(f)
      }
      const { cssText, classMap } = await compileCss(file, isModule, addWatch)
      const normalizedFile = file.replace(/\\/g, '/')
      const tagId = `${id}/${normalizedFile.split('/').slice(-2).join('/')}`
      const regKey = `__dshPluginCss__:${id}`
      return [
        `const css = ${JSON.stringify(cssText)};`,
        `const tagId = ${JSON.stringify(tagId)};`,
        `const regKey = ${JSON.stringify(regKey)};`,
        'const reg = globalThis[regKey] || (globalThis[regKey] = { mounted: true, sheets: new Map() });',
        'reg.sheets.set(tagId, css);',
        "if (reg.mounted && typeof document !== 'undefined' && document.head) {",
        "  const existing = document.querySelector('style[data-plugin-css=' + JSON.stringify(tagId) + ']');",
        '  if (existing === null) {',
        "    const tag = document.createElement('style');",
        `    tag.dataset.plugin = ${JSON.stringify(id)};`,
        '    tag.dataset.pluginCss = tagId;',
        '    tag.textContent = css;',
        '    document.head.appendChild(tag);',
        '  } else if (existing.textContent !== css) {',
        '    existing.textContent = css;',
        '  }',
        '}',
        `export default ${JSON.stringify(classMap)};`,
      ].join('\n')
    },
  }
}
