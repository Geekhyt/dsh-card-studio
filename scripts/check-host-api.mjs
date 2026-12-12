#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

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

const ASAR_PATH = resolveAsarPath()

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

if (!existsSync(ASAR_PATH)) {
  const strict = process.argv.includes('--strict')
  console[strict ? 'error' : 'log'](
    `[check-host-api] ${strict ? 'FAILED' : 'Skipped'}: ${ASAR_PATH} not found.`,
  )
  process.exit(strict ? 1 : 0)
}

const raw = readFileSync(ASAR_PATH, 'latin1')
const pkg = JSON.parse(readFileSync(resolve(import.meta.dirname, '../package.json'), 'utf8'))
const injectModules = Array.isArray(pkg?.dsh?.client?.inject) ? pkg.dsh.client.inject : []
const errors = []

for (const mod of REQUIRED_PLATFORM_MODULES) {
  if (!raw.includes(`"${mod}"`) && !raw.includes(`'${mod}'`)) {
    errors.push(`missing platform module "${mod}"`)
  }
}

for (const mod of injectModules) {
  if (!raw.includes(`"${mod}"`) && !raw.includes(`'${mod}'`)) {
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

const srcRoot = resolve(import.meta.dirname, '../src')
const usedTokens = new Set()
const scanSourceForTokens = (dir) => {
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, ent.name)
    if (ent.isDirectory()) {
      scanSourceForTokens(full)
    } else if (/\.(?:css|ts|tsx)$/.test(ent.name)) {
      const text = readFileSync(full, 'utf8')
      for (const m of text.matchAll(/--dsw-[a-z0-9-]+/g)) {
        usedTokens.add(m[0])
      }
    }
  }
}
scanSourceForTokens(srcRoot)

for (const token of [...usedTokens].sort()) {
  if (!new RegExp(`${token}\\s*:`).test(raw)) {
    errors.push(`unknown or undeclared host CSS token "${token}" not declared in app.asar`)
  }
}

if (errors.length > 0) {
  console.error(`[check-host-api] FAILED against ${ASAR_PATH}:\n  - ${errors.join('\n  - ')}`)
  process.exit(1)
}

console.log(
  `[check-host-api] OK: verified ${REQUIRED_PLATFORM_MODULES.length} platform modules, ${injectModules.length} injected client modules, ${REQUIRED_SLOTS.length} slots, ${REQUIRED_PRIMITIVES.length} primitives, and ${usedTokens.size} CSS tokens against ${ASAR_PATH}.`,
)
