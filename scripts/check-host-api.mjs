#!/usr/bin/env node
import {
  closeSync,
  existsSync,
  fstatSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

function resolveAsarPath() {
  if (process.env.DSH_ASAR_PATH) return process.env.DSH_ASAR_PATH
  const candidates = [
    '/Applications/DeepSeek Harness.app/Contents/Resources/app.asar',
    process.env.LOCALAPPDATA
      ? join(process.env.LOCALAPPDATA, 'Programs', 'DeepSeek Harness', 'resources', 'app.asar')
      : '',
    process.env.PROGRAMFILES
      ? join(process.env.PROGRAMFILES, 'DeepSeek Harness', 'resources', 'app.asar')
      : '',
    '/opt/DeepSeek Harness/resources/app.asar',
    '/usr/lib/deepseek-harness/resources/app.asar',
  ].filter(Boolean)

  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  return candidates[0]
}

const REQUIRED_PLATFORM_MODULES = [
  'react',
  'react/jsx-runtime',
  'react-dom',
  'react-dom/client',
  '@deepseek-ai/cordis',
]

const REQUIRED_SLOTS = ['sidebar.panellist', 'main', 'settings.section']

const REQUIRED_PRIMITIVES = [
  'Button',
  'Input',
  'Switch',
  'SegmentedControl',
  'SegmentedTabs',
  'Tag',
  'Pill',
  'Modal',
  'IconBrowseOutlineRegular',
  'IconCheckOutlineRegular',
  'IconChecklistOutlineRegular',
  'IconChevronDownOutlineRegular',
  'IconChevronLeftOutlineRegular',
  'IconChevronRightOutlineRegular',
  'IconChevronUpOutlineRegular',
  'IconCloseOutlineRegular',
  'IconCopyOutlineRegular',
  'IconDownloadOutlineRegular',
  'IconDragHandleOutlineRegular',
  'IconEditOutlineRegular',
  'IconFlatListOutlineRegular',
  'IconLayersOutlineRegular',
  'IconPanelLeftOutlineRegular',
  'IconPlusOutlineRegular',
  'IconQuestionOutlineRegular',
  'IconRefreshOutlineRegular',
  'IconSaveOutlineRegular',
  'IconSearchOutlineRegular',
  'IconSettingsOutlineRegular',
  'IconTrashOutlineRegular',
  'IconUploadOutlineRegular',
]

function openAsarReader(asarPath) {
  const fd = openSync(asarPath, 'r')
  let handoff = false
  try {
    const fileSize = fstatSync(fd).size
    if (fileSize < 16) return null
    const hdr = Buffer.alloc(16)
    if (readSync(fd, hdr, 0, 16, 0) !== 16) return null
    const pickleSize = hdr.readUInt32LE(0)
    const headerSize = hdr.readUInt32LE(4)
    const strPickleSize = hdr.readUInt32LE(8)
    const jsonLen = hdr.readUInt32LE(12)
    const baseOffset = 8 + headerSize
    if (
      pickleSize !== 4 ||
      headerSize < 8 ||
      strPickleSize < 4 ||
      jsonLen === 0 ||
      16 + jsonLen > baseOffset ||
      baseOffset > fileSize
    ) {
      return null
    }
    const jsonBuf = Buffer.alloc(jsonLen)
    if (readSync(fd, jsonBuf, 0, jsonLen, 16) !== jsonLen) return null
    const header = JSON.parse(jsonBuf.toString('utf8'))
    if (!header || typeof header !== 'object' || !header.files) return null

    const getNode = (rel) => {
      let cur = header
      for (const seg of rel.split('/').filter(Boolean)) {
        if (!cur?.files || !Object.hasOwn(cur.files, seg)) return null
        cur = cur.files[seg]
        if (!cur) return null
      }
      return cur
    }

    const listFiles = (rel, prefix = '') => {
      const node = getNode(rel)
      if (!node?.files) return []
      const out = []
      for (const [name, child] of Object.entries(node.files)) {
        const nextPrefix = prefix ? `${prefix}/${name}` : name
        if (child?.files) {
          out.push(...listFiles(`${rel}/${name}`, nextPrefix))
        } else {
          out.push(nextPrefix)
        }
      }
      return out
    }

    const listDirs = (rel) => {
      const node = getNode(rel)
      if (!node?.files) return []
      return Object.entries(node.files)
        .filter(([, child]) => Boolean(child?.files))
        .map(([name]) => name)
    }

    const unpackedRoot = resolve(`${asarPath}.unpacked`)
    const readText = (rel) => {
      const node = getNode(rel)
      if (!node || node.files) return null
      if (node.unpacked) {
        const unpackedPath = resolve(unpackedRoot, rel)
        if (!unpackedPath.startsWith(`${unpackedRoot}/`) && unpackedPath !== unpackedRoot) {
          return null
        }
        return existsSync(unpackedPath) ? readFileSync(unpackedPath, 'utf8') : null
      }
      if (
        (typeof node.offset !== 'string' && typeof node.offset !== 'number') ||
        String(node.offset).trim() === '' ||
        !Number.isSafeInteger(node.size) ||
        node.size < 0
      ) {
        return null
      }
      const relOffset = Number(node.offset)
      if (!Number.isSafeInteger(relOffset) || relOffset < 0) return null
      const offset = baseOffset + relOffset
      if (!Number.isSafeInteger(offset) || offset < baseOffset || offset + node.size > fileSize) {
        return null
      }
      const buf = Buffer.alloc(node.size)
      if (node.size > 0 && readSync(fd, buf, 0, node.size, offset) !== node.size) return null
      return buf.toString('utf8')
    }

    handoff = true
    return {
      isAsar: true,
      hasPath: (rel) => Boolean(getNode(rel)),
      listFiles,
      listDirs,
      readText,
      close: () => closeSync(fd),
    }
  } catch {
    return null
  } finally {
    if (!handoff) closeSync(fd)
  }
}

function collectUsedTokens(srcRoot) {
  const usedTokens = new Set()
  const scan = (dir) => {
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, ent.name)
      if (ent.isDirectory()) {
        scan(full)
      } else if (/\.(?:css|ts|tsx)$/.test(ent.name)) {
        const text = readFileSync(full, 'utf8')
        for (const m of text.matchAll(/--dsw-[a-z0-9-]+/g)) {
          usedTokens.add(m[0])
        }
      }
    }
  }
  scan(srcRoot)
  return usedTokens
}

function readJsonVersion(text) {
  if (!text) return null
  try {
    const parsed = JSON.parse(text)
    return typeof parsed?.version === 'string' ? parsed.version : null
  } catch {
    return null
  }
}

function hasModuleLiteral(text, mod) {
  return text.includes(`"${mod}"`) || text.includes(`'${mod}'`)
}

function checkHostContracts(wsText, connText, errors) {
  if (!wsText) {
    errors.push('missing package file "dsh-host-webserver/lib/index.js"')
  }
  if (!connText) {
    errors.push('missing package file "dsh-client-connection/lib/index.js"')
  }
  if (!wsText || !connText) return
  if (!/\bregister\s*\(/.test(wsText)) {
    errors.push('dsh-host-webserver missing "register" method')
  }
  const hasModernAuth =
    /\bauth\b/.test(wsText) &&
    wsText.includes('webserver/authorize') &&
    /\badmit\s*\(/.test(connText)
  const hasLegacyAuth = /\brequestRejection\s*\(/.test(connText)
  if (!hasModernAuth && !hasLegacyAuth) {
    errors.push(
      'missing Host auth contract: expected (auth + webserver/authorize + connection.admit) or legacy connection.requestRejection',
    )
  }
}

function checkSessionsContract(scClient, uiSession, errors) {
  const clientCorpus = `${scClient}\n${uiSession}`
  if (!clientCorpus.includes('retainedBy')) {
    errors.push(
      'sessions contract missing "retainedBy" in dsh-api-session-controller/dsh-client-ui-session',
    )
  }
  if (!clientCorpus.includes('mainView')) {
    errors.push(
      'sessions contract missing "mainView" in dsh-api-session-controller/dsh-client-ui-session',
    )
  }
  if (!clientCorpus.includes('workingDirectory')) {
    errors.push(
      'sessions contract missing "workingDirectory" in dsh-api-session-controller/dsh-client-ui-session',
    )
  }
}

export function checkHostApiArchive(asarPath, options = {}) {
  const projectRoot = options.projectRoot ?? resolve(import.meta.dirname, '..')
  const pkg = JSON.parse(readFileSync(join(projectRoot, 'package.json'), 'utf8'))
  const injectModules = Array.isArray(pkg?.dsh?.client?.inject) ? pkg.dsh.client.inject : []
  const usedTokens = collectUsedTokens(join(projectRoot, 'src'))
  const errors = []

  const asar = openAsarReader(asarPath)
  if (!asar) {
    if (asarPath.toLowerCase().endsWith('.asar')) {
      errors.push(`failed to parse ASAR archive "${asarPath}"`)
      return {
        ok: false,
        errors,
        version: 'unknown',
        isAsar: false,
        platformModules: REQUIRED_PLATFORM_MODULES.length,
        injectModules: injectModules.length,
        slots: REQUIRED_SLOTS.length,
        primitives: REQUIRED_PRIMITIVES.length,
        tokens: usedTokens.size,
      }
    }
    const raw = readFileSync(asarPath, 'latin1')
    for (const mod of REQUIRED_PLATFORM_MODULES) {
      if (!hasModuleLiteral(raw, mod)) {
        errors.push(`missing platform module "${mod}"`)
      }
    }
    for (const mod of injectModules) {
      if (!hasModuleLiteral(raw, mod)) {
        errors.push(`missing dsh.client.inject module "${mod}"`)
      }
    }
    for (const slot of REQUIRED_SLOTS) {
      if (!raw.includes(slot)) {
        errors.push(`missing slot "${slot}"`)
      }
    }
    for (const sym of REQUIRED_PRIMITIVES) {
      if (!raw.includes(`${sym}:`) && !raw.includes(`exports.${sym}`)) {
        errors.push(`missing primitive export "${sym}"`)
      }
    }
    for (const token of [...usedTokens].sort()) {
      if (!new RegExp(`${token}\\s*:`).test(raw)) {
        errors.push(`unknown or undeclared host CSS token "${token}" not declared in app.asar`)
      }
    }
    checkHostContracts(raw, raw, errors)
    checkSessionsContract(raw, raw, errors)
    return {
      ok: errors.length === 0,
      errors,
      version: 'unknown',
      isAsar: false,
      platformModules: REQUIRED_PLATFORM_MODULES.length,
      injectModules: injectModules.length,
      slots: REQUIRED_SLOTS.length,
      primitives: REQUIRED_PRIMITIVES.length,
      tokens: usedTokens.size,
    }
  }

  try {
    const pkgBase = 'dsh/node_modules/@deepseek-ai'
    const version =
      readJsonVersion(asar.readText('dsh/package.json')) ??
      readJsonVersion(asar.readText('package.json')) ??
      'unknown'

    const platformCorpus = [
      'dsh-client-ui-react',
      'dsh-client-ui-renderer',
      'dsh-cordis-client-runner',
      'dsh-client-ui-primitives',
      'dsh-client-ui-layout',
    ]
      .map((name) => asar.readText(`${pkgBase}/${name}/lib/client.js`) ?? '')
      .join('\n')

    for (const mod of REQUIRED_PLATFORM_MODULES) {
      if (!hasModuleLiteral(platformCorpus, mod)) {
        errors.push(`missing platform module "${mod}"`)
      }
    }

    for (const mod of injectModules) {
      if (!asar.hasPath(`dsh/node_modules/${mod}/package.json`)) {
        errors.push(`missing dsh.client.inject package "${mod}"`)
      }
    }

    const slotSources = new Set([
      `${pkgBase}/dsh-client-ui-slots/lib/client.js`,
      `${pkgBase}/dsh-client-ui-layout/lib/client.js`,
      `${pkgBase}/dsh-client-ui-sidebar/lib/client.js`,
    ])
    for (const dirName of asar.listDirs(pkgBase)) {
      if (dirName.startsWith('dsh-client-ui-settings')) {
        slotSources.add(`${pkgBase}/${dirName}/lib/client.js`)
      }
    }
    const slotCorpus = [...slotSources].map((rel) => asar.readText(rel) ?? '').join('\n')
    for (const slot of REQUIRED_SLOTS) {
      if (!slotCorpus.includes(slot)) {
        errors.push(`missing slot "${slot}"`)
      }
    }

    const primText = asar.readText(`${pkgBase}/dsh-client-ui-primitives/lib/client.js`) ?? ''
    if (!primText) {
      errors.push('missing package file "dsh-client-ui-primitives/lib/client.js"')
    } else {
      for (const sym of REQUIRED_PRIMITIVES) {
        if (!primText.includes(`${sym}:`) && !primText.includes(`exports.${sym}`)) {
          errors.push(`missing primitive export "${sym}" in dsh-client-ui-primitives/lib/client.js`)
        }
      }
    }

    const themeFiles = asar
      .listFiles(`${pkgBase}/dsh-client-ui-theme/lib`)
      .map((rel) => `${pkgBase}/dsh-client-ui-theme/lib/${rel}`)
    const tokenCorpus = [
      ...themeFiles.map((rel) => asar.readText(rel) ?? ''),
      asar.readText(`${pkgBase}/dsh-client-ui-layout/lib/client.js`) ?? '',
      primText,
    ].join('\n')
    for (const token of [...usedTokens].sort()) {
      if (!new RegExp(`${token}\\s*:`).test(tokenCorpus)) {
        errors.push(`unknown or undeclared host CSS token "${token}" not declared in app.asar`)
      }
    }

    const wsText = asar.readText(`${pkgBase}/dsh-host-webserver/lib/index.js`)
    const connText = asar.readText(`${pkgBase}/dsh-client-connection/lib/index.js`)
    checkHostContracts(wsText, connText, errors)

    const scClient = asar.readText(`${pkgBase}/dsh-api-session-controller/lib/client.js`) ?? ''
    const uiSession = asar.readText(`${pkgBase}/dsh-client-ui-session/lib/client.js`) ?? ''
    checkSessionsContract(scClient, uiSession, errors)

    return {
      ok: errors.length === 0,
      errors,
      version,
      isAsar: true,
      platformModules: REQUIRED_PLATFORM_MODULES.length,
      injectModules: injectModules.length,
      slots: REQUIRED_SLOTS.length,
      primitives: REQUIRED_PRIMITIVES.length,
      tokens: usedTokens.size,
    }
  } finally {
    asar.close()
  }
}

const isMain =
  Boolean(process.argv[1]) && pathToFileURL(resolve(process.argv[1])).href === import.meta.url

if (isMain) {
  const asarPath = resolveAsarPath()
  if (!existsSync(asarPath)) {
    const strict = process.argv.includes('--strict')
    console[strict ? 'error' : 'log'](
      `[check-host-api] ${strict ? 'FAILED' : 'Skipped'}: ${asarPath} not found.`,
    )
    process.exit(strict ? 1 : 0)
  }

  const report = checkHostApiArchive(asarPath)
  if (!report.ok) {
    console.error(
      `[check-host-api] FAILED against ${asarPath}:\n  - ${report.errors.join('\n  - ')}`,
    )
    process.exit(1)
  }

  const modeLabel = report.isAsar ? 'asar' : 'plain'
  console.log(
    `[check-host-api] OK (dsh ${report.version}, ${modeLabel}): verified ${report.platformModules} platform modules, ${report.injectModules} injected client modules, ${report.slots} slots, ${report.primitives} primitives, ${report.tokens} CSS tokens, Host auth contract, and sessions workspace contract against ${asarPath}.`,
  )
}
