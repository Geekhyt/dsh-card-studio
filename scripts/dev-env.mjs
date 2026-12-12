#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { startMockLlmServer } from './mock-llm.mjs'

const ROOT = resolve(import.meta.dirname, '..')
const DSH_HOME = resolve(ROOT, '.dsh-dev')
const WEB_PORT = Number(process.env.DSH_DEV_PORT ?? 18995)
const MOCK_PORT = Number(process.env.MOCK_LLM_PORT ?? 18996)

function resolveDshBin() {
  if (process.env.DSH_BIN) return process.env.DSH_BIN
  const candidates = [
    '/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh',
    '/opt/DeepSeek Harness/resources/runtime/cli/bin/dsh',
    '/usr/lib/deepseek-harness/resources/runtime/cli/bin/dsh',
    process.env.LOCALAPPDATA
      ? join(
          process.env.LOCALAPPDATA,
          'Programs',
          'DeepSeek Harness',
          'resources',
          'runtime',
          'cli',
          'bin',
          'dsh.exe',
        )
      : '',
    process.env.PROGRAMFILES
      ? join(
          process.env.PROGRAMFILES,
          'DeepSeek Harness',
          'resources',
          'runtime',
          'cli',
          'bin',
          'dsh.exe',
        )
      : '',
  ].filter(Boolean)
  for (const c of candidates) {
    if (existsSync(c)) return c
  }
  return process.platform === 'win32' ? 'dsh.exe' : 'dsh'
}

const DSH_BIN = resolveDshBin()
const baseEnv = {
  ...process.env,
  DSH_HOME,
  MOCK_CARD_API_KEY: 'mock-local-key',
  DSH_TELEMETRY_MODE: 'DISABLED',
}

function runSync(args) {
  const res = spawnSync(DSH_BIN, args, { cwd: ROOT, env: baseEnv, stdio: 'inherit' })
  if (res.status !== 0) process.exit(res.status ?? 1)
}

const cmd = process.argv[2] ?? 'setup'
mkdirSync(DSH_HOME, { recursive: true })

if (cmd === 'setup') {
  console.log(`[dev-env] Installing dsh-card-studio into isolated DSH_HOME=${DSH_HOME}...`)
  runSync(['plugin', '--profile', 'web', 'add', `link:${ROOT}`])
  const check = spawnSync(
    DSH_BIN,
    ['--profile', 'web', '--patch', resolve(ROOT, 'scripts/mock-overlay.yml'), '--dump-config'],
    { cwd: ROOT, env: baseEnv, encoding: 'utf8' },
  )
  if (check.status !== 0 || !check.stdout.includes('dsh-card-studio')) {
    console.error('[dev-env] Failed to verify composed config:', check.stderr || check.stdout)
    process.exit(1)
  }
  console.log('[dev-env] OK: dsh-card-studio verified in isolated web profile.')
} else if (cmd === 'serve') {
  const mockServer = await startMockLlmServer(MOCK_PORT)
  console.log(`[dev-env] Mock LLM ready at http://127.0.0.1:${MOCK_PORT}/v1`)
  const child = spawn(
    DSH_BIN,
    [
      '--profile',
      'web',
      '--patch',
      resolve(ROOT, 'scripts/mock-overlay.yml'),
      '--no-open',
      '--host',
      '127.0.0.1',
      '--port',
      String(WEB_PORT),
    ],
    {
      cwd: process.env.DSH_DEV_CWD || ROOT,
      env: baseEnv,
      stdio: 'inherit',
    },
  )
  const shutdown = () => {
    child.kill('SIGTERM')
    mockServer.close(() => process.exit(0))
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
  child.on('exit', (code) => {
    mockServer.close(() => process.exit(code ?? 0))
  })
} else {
  console.error(`Unknown subcommand: ${cmd}`)
  process.exit(1)
}
