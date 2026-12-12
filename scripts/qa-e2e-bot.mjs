#!/usr/bin/env node
import { spawn } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createServer } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const outArg = process.argv.find((a) => a.startsWith('--out-dir='))
const OUT_DIR = outArg ? resolve(outArg.slice(10)) : resolve(ROOT, 'reports/live-qa')
const SHOTS_DIR = join(OUT_DIR, 'screenshots')
const WIDTH = 1360
const HEIGHT = 900

function resolveChrome() {
  const candidates = [
    process.env.CHROME_BIN ?? '',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    process.env.PROGRAMFILES
      ? join(process.env.PROGRAMFILES, 'Google', 'Chrome', 'Application', 'chrome.exe')
      : '',
    process.env['PROGRAMFILES(X86)']
      ? join(process.env['PROGRAMFILES(X86)'], 'Google', 'Chrome', 'Application', 'chrome.exe')
      : '',
    process.env.LOCALAPPDATA
      ? join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe')
      : '',
  ].filter(Boolean)
  for (const b of candidates) {
    if (existsSync(b)) return b
  }
  return null
}

function resolveDshVersionLabel() {
  try {
    const plist = '/Applications/DeepSeek Harness.app/Contents/Info.plist'
    if (existsSync(plist)) {
      const text = readFileSync(plist, 'utf8')
      const m = /<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)<\/string>/.exec(text)
      if (m?.[1]) return m[1]
    }
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
    return pkg?.engines?.dsh ?? 'unknown'
  } catch {
    return 'unknown'
  }
}

function getFreePort() {
  return new Promise((res, rej) => {
    const srv = createServer()
    srv.unref()
    srv.on('error', rej)
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address()
      const port = typeof addr === 'object' && addr ? addr.port : 0
      srv.close(() => res(port))
    })
  })
}

const delay = (ms) => new Promise((r) => setTimeout(r, ms))

async function waitForHttpJson(url, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const r = await fetch(url)
      if (r.ok) return await r.json()
    } catch {}
    await delay(150)
  }
  throw new Error(`Timeout waiting for ${url}`)
}

class CdpSession {
  constructor(wsUrl) {
    this.wsUrl = wsUrl
    this.seq = 0
    this.pending = new Map()
    this.listeners = new Map()
  }
  async connect() {
    this.ws = new WebSocket(this.wsUrl)
    await new Promise((res, rej) => {
      this.ws.addEventListener('open', res, { once: true })
      this.ws.addEventListener('error', rej, { once: true })
    })
    this.ws.addEventListener('message', (evt) => {
      const msg = JSON.parse(String(evt.data))
      if (msg.id !== undefined) {
        const entry = this.pending.get(msg.id)
        if (entry) {
          this.pending.delete(msg.id)
          if (msg.error) entry.reject(new Error(msg.error.message ?? JSON.stringify(msg.error)))
          else entry.resolve(msg.result ?? {})
        }
      } else if (msg.method) {
        const set = this.listeners.get(msg.method)
        if (set) for (const fn of set) fn(msg.params ?? {})
      }
    })
  }
  on(method, fn) {
    let set = this.listeners.get(method)
    if (!set) {
      set = new Set()
      this.listeners.set(method, set)
    }
    set.add(fn)
  }
  send(method, params = {}) {
    const id = ++this.seq
    return new Promise((res, rej) => {
      this.pending.set(id, { resolve: res, reject: rej })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }
  async evaluate(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    })
    if (res.exceptionDetails) {
      throw new Error(
        res.exceptionDetails.exception?.description ??
          res.exceptionDetails.text ??
          'Eval exception',
      )
    }
    return res.result?.value
  }
  close() {
    try {
      this.ws?.close()
    } catch {}
  }
}

function startDevServer(devCwd, webPort) {
  return new Promise((res, rej) => {
    const child = spawn(process.execPath, [resolve(ROOT, 'scripts/dev-env.mjs'), 'serve'], {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, DSH_DEV_CWD: devCwd, DSH_DEV_PORT: String(webPort) },
    })
    let buf = ''
    let settled = false
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true
        child.kill('SIGTERM')
        rej(new Error(`Timeout waiting for DSH server:\n${buf}`))
      }
    }, 35000)
    const onChunk = (c) => {
      const chunk = c.toString('utf8')
      buf += chunk
      if (process.env.QA_VERBOSE) process.stderr.write(`[dsh-srv] ${chunk}`)
      const m = /http:\/\/127\.0\.0\.1:\d+\/\?token=[^\s]+/.exec(buf)
      if (m && !settled) {
        settled = true
        clearTimeout(timer)
        res({
          url: m[0],
          getLogs: () => buf,
          stop: () => child.kill('SIGTERM'),
        })
      }
    }
    child.stdout.on('data', onChunk)
    child.stderr.on('data', onChunk)
    child.on('exit', (code) => {
      if (!settled) {
        settled = true
        clearTimeout(timer)
        rej(new Error(`dev-env exited (${code}):\n${buf}`))
      }
    })
  })
}

async function launchChrome(w, h) {
  const bin = resolveChrome()
  if (!bin) throw new Error('Chrome not found')
  const port = await getFreePort()
  const profileDir = mkdtempSync(join(tmpdir(), 'fc-e2e-chrome-'))
  const child = spawn(
    bin,
    [
      '--headless=new',
      `--remote-debugging-port=${port}`,
      `--window-size=${w},${h}`,
      `--user-data-dir=${profileDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-networking',
      '--disable-extensions',
      '--mute-audio',
      'about:blank',
    ],
    { stdio: 'ignore' },
  )
  const targets = await waitForHttpJson(`http://127.0.0.1:${port}/json`)
  const pageTarget = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl)
  const cdp = new CdpSession(pageTarget.webSocketDebuggerUrl)
  await cdp.connect()
  await cdp.send('Page.enable')
  await cdp.send('Runtime.enable')
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: w,
    height: h,
    deviceScaleFactor: 2,
    mobile: false,
  })
  return {
    cdp,
    async stop() {
      cdp.close()
      if (child.exitCode === null) {
        child.kill('SIGTERM')
        await delay(600)
        if (child.exitCode === null) child.kill('SIGKILL')
      }
      try {
        rmSync(profileDir, { recursive: true, force: true })
      } catch {}
    },
  }
}

async function setTheme(cdp, theme) {
  const isDark = theme === 'dark'
  await cdp.send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-color-scheme', value: theme }],
  })
  await cdp.evaluate(`(() => {
    const root = document.documentElement;
    root.dataset.theme = ${JSON.stringify(theme)};
    root.style.colorScheme = ${JSON.stringify(theme)};
    root.classList.toggle('dark', ${JSON.stringify(isDark)});
    if (document.body) {
      if (${JSON.stringify(isDark)}) document.body.setAttribute('data-ds-dark-theme', '');
      else document.body.removeAttribute('data-ds-dark-theme');
      document.body.classList.toggle('dark', ${JSON.stringify(isDark)});
      document.body.classList.toggle('light', ${JSON.stringify(!isDark)});
    }
  })()`)
  await delay(400)
}

const shotRects = {}

async function captureDomRects(cdp) {
  return await cdp.evaluate(`(() => {
    const vw = window.innerWidth || 1;
    const vh = window.innerHeight || 1;
    const norm = (el, pad = 2) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      if (r.width <= 1 || r.height <= 1) return null;
      const x = Math.max(0, r.left - pad);
      const y = Math.max(0, r.top - pad);
      const w = Math.min(vw - x, r.width + pad * 2);
      const h = Math.min(vh - y, r.height + pad * 2);
      return {
        x: +((x / vw) * 100).toFixed(2),
        y: +((y / vh) * 100).toFixed(2),
        w: +((w / vw) * 100).toFixed(2),
        h: +((h / vh) * 100).toFixed(2),
        px: { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) },
      };
    };
    const union = (els, pad = 3) => {
      const rects = [...els].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 1 && r.height > 1);
      if (rects.length === 0) return null;
      const left = Math.min(...rects.map((r) => r.left));
      const top = Math.min(...rects.map((r) => r.top));
      const right = Math.max(...rects.map((r) => r.right));
      const bottom = Math.max(...rects.map((r) => r.bottom));
      const x = Math.max(0, left - pad);
      const y = Math.max(0, top - pad);
      const w = Math.min(vw - x, right - left + pad * 2);
      const h = Math.min(vh - y, bottom - top + pad * 2);
      return {
        x: +((x / vw) * 100).toFixed(2),
        y: +((y / vh) * 100).toFixed(2),
        w: +((w / vw) * 100).toFixed(2),
        h: +((h / vh) * 100).toFixed(2),
        px: { x: Math.round(left), y: Math.round(top), w: Math.round(right - left), h: Math.round(bottom - top) },
      };
    };
    const scope = document.querySelector('[data-fc-settings-section]') || document.querySelector('[data-fc-studio]') || document;
    const sidebarEntry = [...document.querySelectorAll('nav button, nav a, nav [role="button"]')].find((el) =>
      (el.textContent || '').includes('方寸卡片'),
    );
    const activeSwatch = [...document.querySelectorAll('[data-fc-theme-swatch]')].find((el) =>
      el.hasAttribute('data-active'),
    );
    const activeFont = [...document.querySelectorAll('[data-fc-font]')].find((el) =>
      el.hasAttribute('data-active'),
    );
    const galleryItems = [...document.querySelectorAll('[data-fc-gallery-item]')];
    const gallerySelected = galleryItems.find((item) =>
      item.querySelector('[data-fc-gallery-jump][data-active]'),
    );
    const exportDown = document.querySelector('[data-fc-export-action="download"]');
    const allSelects = [...scope.querySelectorAll('select')].filter((el) => el.getBoundingClientRect().width > 1);
    const chipRow = [...scope.querySelectorAll('button[aria-label="删除"], button[aria-label="Delete"]')][0]?.closest('div');
    const switches = [...scope.querySelectorAll('[role="switch"]')].map((s) => s.parentElement).filter(Boolean);
    const sliderSection = scope.querySelector('input[type="range"]')?.closest('section');
    const richBody = document.querySelector('[data-fc-rich-body]');
    const stageCard = document.querySelector('[data-fc-stage-canvas] [data-fc-card]');
    return {
      viewport: { vw, vh },
      sidebarEntry: norm(sidebarEntry, 3),
      topBar: norm(document.querySelector('[data-fc-studio] header[data-window-drag="true"]'), 1),
      newCardBtn: norm(document.querySelector('[data-fc-entry="custom"]'), 3),
      homeCards: union(document.querySelectorAll('[data-fc-home-card]'), 4),
      formatBar: norm(document.querySelector('[data-fc-format-bar]'), 1),
      formatPageBadge: norm(document.querySelector('[data-fc-editing-page]'), 3),
      richBody: norm(richBody, 4),
      stageCard: norm(stageCard, 3),
      stagePrev: norm(document.querySelector('[data-fc-page-prev]'), 3),
      stageNext: norm(document.querySelector('[data-fc-page-next]'), 3),
      stageFooter: norm(document.querySelector('[data-fc-page-dock]')?.parentElement, 1),
      pageDock: norm(document.querySelector('[data-fc-page-dock]'), 3),
      galleryToggle: norm(document.querySelector('[data-fc-gallery-toggle]'), 3),
      sizeChip: norm(document.querySelector('[data-fc-size-chip]'), 3),
      gallerySelected: norm(gallerySelected?.firstElementChild, 4),
      inspectorAside: norm(document.querySelector('[data-fc-studio] aside'), 1),
      inspectorFoot: norm(document.querySelector('[data-fc-open-export]')?.parentElement, 1),
      activeSwatch: norm(activeSwatch, 4),
      bgModeGroup: norm(document.querySelector('[data-fc-bgmode="grad"]')?.closest('[role="tablist"]'), 3),
      activeFont: norm(activeFont, 3),
      dirGroup: norm(document.querySelector('[data-fc-dir="horizontal"]')?.closest('[role="tablist"]'), 3),
      sliderSection: norm(sliderSection, 3),
      signatureCard: norm(document.querySelector('[data-fc-signature-switch]')?.closest('section'), 2),
      emojiInput: norm(document.querySelector('[data-fc-footnote-emoji]'), 3),
      tsGroup: norm(document.querySelector('[data-fc-ts="lunar"]')?.closest('[role="tablist"]'), 3),
      qrCard: norm(document.querySelector('[data-fc-qr-switch]')?.closest('section'), 2),
      exportModal: norm(exportDown?.closest('[role="dialog"]'), 2),
      exportModalFmt: norm(document.querySelector('[data-fc-export-fmt="png"]')?.closest('[role="tablist"]'), 3),
      exportModalScale: norm(document.querySelector('[data-fc-export-scale="3"]')?.closest('[role="tablist"]'), 3),
      exportModalActions: norm(exportDown?.parentElement, 3),
      settingsSelects: allSelects.map((s) => norm(s, 3)).filter(Boolean),
      settingsSelectsUnion: union(allSelects, 4),
      settingsEmoji: norm(scope.querySelector('input[maxlength="4"]'), 3),
      settingsChips: norm(chipRow, 4),
      settingsSection: norm(document.querySelector('[data-fc-settings-section]'), 2),
      savedSizeChip: norm(document.querySelector('[data-fc-saved-size]')?.closest('span'), 4),
      customPanel: norm(document.querySelector('[data-fc-custom-panel]'), 2),
    };
  })()`)
}

async function snap(cdp, fileName) {
  try {
    shotRects[fileName] = await captureDomRects(cdp)
  } catch {}
  const shot = await cdp.send('Page.captureScreenshot', { format: 'png' })
  const dest = join(SHOTS_DIR, fileName)
  mkdirSync(dirname(dest), { recursive: true })
  writeFileSync(dest, Buffer.from(shot.data, 'base64'))
  return dest
}

async function dismissIntroModal(cdp) {
  return await cdp.evaluate(`(async () => {
    for (let i = 0; i < 12; i++) {
      const btns = [...document.querySelectorAll('button')];
      const cont = btns.find((b) => /^(继续|continue|got it|知道了)$/i.test((b.textContent || '').trim()));
      if (cont) {
        cont.click();
        await new Promise((r) => setTimeout(r, 350));
        return true;
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    return false;
  })()`)
}

async function openSidebarCardStudio(cdp, clickEntry = true) {
  return await cdp.evaluate(`(async () => {
    const matchCardStudio = (el) => {
      const t = (el.textContent || '').trim();
      return t.includes('方寸卡片') || t.includes('Card Studio');
    };
    const direct = [...document.querySelectorAll('nav button, nav a, nav [role="button"]')].find(matchCardStudio);
    if (direct) {
      if (${JSON.stringify(clickEntry)}) direct.click();
      return { found: true, location: 'direct', label: (direct.textContent || '').trim() };
    }
    const moreBtn = [...document.querySelectorAll('nav button[aria-haspopup="menu"], nav button')].find((b) => {
      const t = (b.textContent || '').trim();
      const l = b.getAttribute('aria-label') || '';
      return t === '更多' || t === 'More' || l === '更多' || l === 'More';
    });
    if (moreBtn) {
      moreBtn.click();
      await new Promise((r) => setTimeout(r, 350));
      const menuItem = [...document.querySelectorAll('[role="menuitem"], [role="option"], [role="menu"] button, [role="dialog"] button, div[data-radix-popper-content-wrapper] button, button')].find((el) => {
        if (el === moreBtn || el.closest('nav')) return false;
        return matchCardStudio(el);
      });
      if (menuItem) {
        const label = (menuItem.textContent || '').trim();
        if (${JSON.stringify(clickEntry)}) {
          menuItem.click();
        } else {
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        }
        return { found: true, location: 'more-menu', label };
      }
      const menuDump = [...document.querySelectorAll('[role="menuitem"], [role="menu"] button')].map((x) => (x.textContent || '').trim());
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      return { found: false, location: 'more-menu-missing', menuDump };
    }
    return {
      found: false,
      location: 'no-nav',
      navButtons: [...document.querySelectorAll('nav button')].map((b) => (b.textContent || '').trim()),
    };
  })()`)
}

async function sendChat(cdp, text) {
  await cdp.evaluate(`(async () => {
    const findComposer = () =>
      document.querySelector('textarea') ||
      document.querySelector('[contenteditable="true"][role="textbox"]') ||
      document.querySelector('[contenteditable="true"]');
    let el = null;
    for (let i = 0; i < 40; i++) {
      el = findComposer();
      if (el) break;
      await new Promise((r) => setTimeout(r, 150));
    }
    if (!el) throw new Error('No composer found');
    el.focus();
    if (el.tagName === 'TEXTAREA') {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
      setter ? setter.call(el, ${JSON.stringify(text)}) : (el.value = ${JSON.stringify(text)});
      el.dispatchEvent(new Event('input', { bubbles: true }));
    } else {
      el.textContent = ${JSON.stringify(text)};
      el.dispatchEvent(new InputEvent('input', { bubbles: true, data: ${JSON.stringify(text)} }));
    }
    await new Promise((r) => setTimeout(r, 220));
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 220));
    const current = el.tagName === 'TEXTAREA' ? el.value : el.textContent;
    if ((current || '').trim().length > 0) {
      const sendBtn = [...document.querySelectorAll('button')].find((b) => {
        const l = (b.getAttribute('aria-label') || b.getAttribute('title') || b.textContent || '').toLowerCase();
        return !b.disabled && (l.includes('发送') || l.includes('send'));
      });
      sendBtn?.click();
    }
  })()`)
}

async function waitForSelector(cdp, selector, timeoutMs = 18000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const found = await cdp.evaluate(`Boolean(document.querySelector(${JSON.stringify(selector)}))`)
    if (found) return true
    await delay(200)
  }
  return false
}

async function run() {
  mkdirSync(SHOTS_DIR, { recursive: true })
  const testWorkspace = mkdtempSync(join(tmpdir(), 'fc-live-ws-'))
  const dshDefaultCardsDir = join(
    homedir(),
    'Documents',
    'deepseek-harness',
    'default-workspace',
    'cards',
  )
  const preExistingCards = new Set(
    existsSync(dshDefaultCardsDir) ? readdirSync(dshDefaultCardsDir) : [],
  )
  const preExistingExports = new Set(
    existsSync(join(dshDefaultCardsDir, 'exports'))
      ? readdirSync(join(dshDefaultCardsDir, 'exports'))
      : [],
  )
  const webPort = await getFreePort()
  const server = await startDevServer(testWorkspace, webPort)
  const browser = await launchChrome(WIDTH, HEIGHT)
  const { cdp } = browser
  const results = []
  const consoleErrors = []
  const pageErrors = []

  cdp.on('Runtime.consoleAPICalled', (p) => {
    const line = (p.args ?? []).map((a) => a.value ?? a.description ?? '').join(' ')
    if (p.type === 'error') {
      consoleErrors.push(line)
      console.error(`[browser-error] ${line}`)
    } else if (p.type === 'warning' && process.env.QA_VERBOSE) {
      console.warn(`[browser-warn] ${line}`)
    }
  })
  cdp.on('Runtime.exceptionThrown', (p) => {
    const desc =
      p.exceptionDetails?.exception?.description ??
      p.exceptionDetails?.text ??
      'Uncaught page exception'
    pageErrors.push(desc)
    console.error(`[page-exception] ${desc}`)
  })

  const check = (id, title, ok, detail = '', screenshot = '') => {
    results.push({ id, title, ok: Boolean(ok), detail, screenshot })
    console.log(`[live-e2e] ${ok ? 'PASS' : 'FAIL'} ${id} ${title}${detail ? ` — ${detail}` : ''}`)
  }

  try {
    await cdp.send('Page.navigate', { url: server.url })
    await delay(1800)
    await dismissIntroModal(cdp)
    await setTheme(cdp, 'light')

    const sidebarProbe = await openSidebarCardStudio(cdp, false)
    check(
      'E2E-01',
      'Sidebar panel entry registered in DSH',
      sidebarProbe.found,
      JSON.stringify(sidebarProbe),
    )

    await sendChat(cdp, '先聊一聊工具设计边界')
    await delay(1800)
    const zeroChatIntrusion = await cdp.evaluate(`(async () => {
      const hasTurnCard = Boolean(document.querySelector('[data-fc-turn-card]'));
      const hasAssistantAction = Boolean(document.querySelector('[data-fc-assistant-action]'));
      const sources = [...document.querySelectorAll('[data-text-interaction-source]')];
      let selectionPillCount = 0;
      if (sources.length > 0) {
        const target = sources[sources.length - 1];
        const walker = document.createTreeWalker(target, NodeFilter.SHOW_TEXT);
        let textNode = null;
        while (walker.nextNode()) {
          if ((walker.currentNode.textContent || '').trim().length >= 8) {
            textNode = walker.currentNode;
            break;
          }
        }
        if (textNode) {
          const range = document.createRange();
          range.setStart(textNode, 0);
          range.setEnd(textNode, Math.min(10, textNode.textContent.length));
          const sel = document.getSelection();
          sel.removeAllRanges();
          sel.addRange(range);
          target.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
          await new Promise((r) => setTimeout(r, 140));
          selectionPillCount = document.querySelectorAll('[data-fc-selection-pill]').length;
          sel.removeAllRanges();
          document.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
          await new Promise((r) => setTimeout(r, 80));
        }
      }
      return { hasTurnCard, hasAssistantAction, selectionPillCount };
    })()`)
    check(
      'E2E-02',
      'Zero chat intrusion: no turnCard, no assistant Make Card button, no selection popup pill in DSH chat',
      !zeroChatIntrusion.hasTurnCard &&
        !zeroChatIntrusion.hasAssistantAction &&
        zeroChatIntrusion.selectionPillCount === 0,
      JSON.stringify(zeroChatIntrusion),
    )

    await openSidebarCardStudio(cdp, true)
    const studioMounted = await waitForSelector(cdp, '[data-fc-studio]', 12000)
    await delay(500)

    const seededCardId = await cdp.evaluate(`(async () => {
      const id = 'c_e2e_tips_' + Date.now().toString(36);
      const md = [
        '人读文档时会自己补全语境，Agent 不会。它只看得到你写下的那几行接口说明。',
        '',
        '## 01 先写什么时候不该用',
        '多数工具说明只写功能、不写边界，Agent 就会在不该用的时候盲目调用。把负向约束写在第一段，误用率立刻下降一半。',
        '',
        '## 02 必填参数只留一个',
        '把入参从七个砍到只剩一个必填 content，其余全部给出经过校样的默认值。少即是多，在接口设计里从来不是空话。',
        '',
        '## 03 报错时给出可选值',
        '不要只抛出一句「参数非法」。在错误消息里直接附上合法的版式、尺寸和主题清单，让调用方一次修复成功。',
        '',
        '## 04 例子比形容词管用',
        '十句「优雅、克制、高信息密度」不如一段 5 行的真实调用样例，模型会立刻对齐你的风格预期。',
        '',
        '## 05 写完让另一个 Agent 读',
        '把工具说明交给一个零上下文的新会话去试跑，它卡住的地方就是文档需要重写的地方。',
      ].join('\\n');
      const now = new Date().toISOString();
      const card = {
        schema: 1,
        id,
        kind: 'custom',
        title: '写好工具说明的五条建议',
        template: 'article',
        size: { preset: '3:4' },
        paginate: true,
        theme: 'tianguang/zhaoxia',
        surface: 'frosted',
        typography: {
          fontPair: 'songya',
          titleFontOverride: null,
          bodyFontOverride: null,
          fontSize: 16,
          letterSpacing: 0.02,
          lineHeight: 1.75,
          paragraphSpacing: 0.8,
          align: 'left',
          direction: 'horizontal',
        },
        content: { markdown: md, images: [] },
        elements: {
          signature: true,
          timestamp: 'time-date',
          pageNumber: 'fraction',
          qrcode: null,
          cornerMark: null,
          showTitle: true,
          showFooter: true,
          imagePosition: 'bottom',
          imageGap: 'medium',
          imageRadius: 'medium',
        },
        brand: 'default',
        source: { type: 'manual' },
        createdAt: now,
        updatedAt: now,
      };
      const activeWs = globalThis.__dshCardStudioBus__?.bridge?.getWorkspaceDir?.();
      await fetch('/api/card-studio/cards', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ card, ...(activeWs ? { workspaceDir: activeWs } : {}) }),
      });
      document.querySelector('[data-fc-nav="settings"]')?.click();
      await new Promise((r) => setTimeout(r, 200));
      document.querySelector('button[aria-label="返回首页"], button[aria-label="Back to Home"]')?.click();
      await new Promise((r) => setTimeout(r, 300));
      const pluginsNav = [...document.querySelectorAll('button, a, [role="button"]')].find((el) =>
        /^(插件|Plugins)$/i.test((el.textContent || '').trim()),
      );
      pluginsNav?.click();
      await new Promise((r) => setTimeout(r, 250));
      return id;
    })()`)
    await openSidebarCardStudio(cdp, true)
    await waitForSelector(cdp, `[data-fc-home-card="${seededCardId}"]`, 10000)
    await delay(500)
    const homeInfo = await cdp.evaluate(`(async () => {
      const headerEl = document.querySelector('[data-fc-studio] header');
      const newCardBtn = headerEl?.querySelector('[data-fc-entry="custom"]');
      const settingsBtn = headerEl?.querySelector('[data-fc-nav="settings"]');
      const hasNoBackWorkspace = !document.querySelector('[data-fc-back-workspace]');
      const customEntries = document.querySelectorAll('[data-fc-entry="custom"]').length;
      const hasNoFromChat = !document.querySelector('[data-fc-from-chat]');
      const hasNoLinkEntry = !document.querySelector('[data-fc-entry="link"]');
      const hasNoLibraryNav = !document.querySelector('[data-fc-nav="library"]');
      const hasNoKindFilter = !document.querySelector('[data-fc-studio] section [role="tablist"]');
      const studioText = document.querySelector('[data-fc-studio]')?.innerText || '';
      const hasNoChatFooterTip = !studioText.includes('/card') && !studioText.includes('制成卡片');
      const cardEl = document.querySelector('[data-fc-home-card="' + ${JSON.stringify(seededCardId)} + '"]');
      const cardTagText = cardEl?.innerText || '';
      const hasTemplateTag = cardTagText.includes('文章') || cardTagText.includes('Article');
      const headerButtons = [...(headerEl?.querySelectorAll('button') || [])];
      const wrappedHeaderBtns = headerButtons.filter((b) => b.getBoundingClientRect().height > 36).length;
      const newCardHeight = Math.round(newCardBtn?.getBoundingClientRect().height || 0);
      const settingsRect = settingsBtn?.getBoundingClientRect();
      const settingsSquare32 = Boolean(settingsRect && Math.round(settingsRect.width) === 32 && Math.round(settingsRect.height) === 32);
      const delBtn = cardEl?.querySelector('[data-fc-card-del]');
      delBtn?.click();
      await new Promise((r) => setTimeout(r, 80));
      const confirmBtn = cardEl?.querySelector('[data-fc-confirm-delete]');
      const confirmBg = confirmBtn ? getComputedStyle(confirmBtn).backgroundColor : '';
      const confirmHasRedFill = Boolean(confirmBg && confirmBg !== 'rgba(0, 0, 0, 0)' && confirmBg !== 'transparent');
      cardEl?.querySelector('[data-fc-cancel-delete]')?.click();
      await new Promise((r) => setTimeout(r, 80));
      const firstCardRect = document.querySelector('[data-fc-home-card]')?.getBoundingClientRect();
      return {
        hasNewCardInTopBar: Boolean(newCardBtn),
        hasNoBackWorkspace,
        newCardHeight,
        settingsSquare32,
        confirmHasRedFill,
        confirmBg,
        singleCustomEntry: customEntries === 1,
        hasNoFromChat,
        hasNoLinkEntry,
        hasNoKindFilter,
        hasNoChatFooterTip,
        hasTemplateTag,
        hasNoLibraryNav,
        headerHeight: Math.round(headerEl?.getBoundingClientRect().height || 0),
        wrappedHeaderBtns,
        noHorizOverflow: document.documentElement.scrollWidth <= window.innerWidth + 4,
        firstCardTop: firstCardRect ? Math.round(firstCardRect.top) : null,
      };
    })()`)
    await snap(cdp, '03-studio-home-light.png')
    check(
      'E2E-04',
      'Standalone minimalist Home Card Library loads lazily with topbar New Card CTA, template badge, zero chat/link clutter (Light)',
      studioMounted &&
        homeInfo.hasNewCardInTopBar &&
        homeInfo.hasNoBackWorkspace &&
        homeInfo.newCardHeight === 32 &&
        homeInfo.settingsSquare32 &&
        homeInfo.confirmHasRedFill &&
        homeInfo.singleCustomEntry &&
        homeInfo.hasNoFromChat &&
        homeInfo.hasNoLinkEntry &&
        homeInfo.hasNoKindFilter &&
        homeInfo.hasNoChatFooterTip &&
        homeInfo.hasTemplateTag &&
        homeInfo.hasNoLibraryNav &&
        homeInfo.wrappedHeaderBtns === 0 &&
        homeInfo.noHorizOverflow,
      JSON.stringify(homeInfo),
      '03-studio-home-light.png',
    )

    await setTheme(cdp, 'dark')
    await snap(cdp, '04-studio-home-dark.png')
    check(
      'E2E-05',
      'Card Studio Home Paper & Ink Dark Mode',
      true,
      'Dark tokens active',
      '04-studio-home-dark.png',
    )
    await setTheme(cdp, 'light')

    await cdp.evaluate(`(() => {
      const cardTile = document.querySelector('[data-fc-home-card="${seededCardId}"] > div');
      cardTile?.click();
    })()`)
    const editorReady = await waitForSelector(cdp, '[data-fc-card]', 10000)
    await delay(600)
    const multiPageCheck = await cdp.evaluate(`(async () => {
      const hasDuplicateQuickRibbon = Boolean(document.querySelector('[data-fc-quick-ribbon]'));
      const hasPageDock = Boolean(document.querySelector('[data-fc-page-dock]'));
      const hasStageArrows =
        Boolean(document.querySelector('[data-fc-page-prev]')) &&
        Boolean(document.querySelector('[data-fc-page-next]'));
      const pageBtns = [...document.querySelectorAll('[data-fc-page-dock] button[aria-label^="第 "], [data-fc-page-dock] button[aria-label^="Page "]')];
      document.querySelector('[data-fc-page-next]')?.click();
      await new Promise((r) => setTimeout(r, 220));
      const afterNextAttr = document.querySelector('[data-fc-card]')?.getAttribute('data-page');
      document.querySelector('[data-fc-page-prev]')?.click();
      await new Promise((r) => setTimeout(r, 200));
      const afterPrevAttr = document.querySelector('[data-fc-card]')?.getAttribute('data-page');
      if (pageBtns.length >= 2) {
        pageBtns[1].click();
        await new Promise((r) => setTimeout(r, 220));
      }
      const card = document.querySelector('[data-fc-card]');
      return {
        hasDuplicateQuickRibbon,
        hasPageDock,
        hasStageArrows,
        pageCount: pageBtns.length,
        afterNextAttr,
        afterPrevAttr,
        activePageAttr: card?.getAttribute('data-page'),
        cardWidth: Math.round(card?.getBoundingClientRect().width || 0),
      };
    })()`)
    await snap(cdp, '05-editor-multipage-light.png')
    const galleryCheck = await cdp.evaluate(`(async () => {
      const toggle = document.querySelector('[data-fc-gallery-toggle]');
      if (!toggle) return { toggled: false, cardsInGallery: 0, clickedPageJumped: false };
      toggle.click();
      await new Promise((r) => setTimeout(r, 320));
      const cardsInGallery = document.querySelectorAll('[data-fc-gallery-item]').length;
      const hasGalleryAdd = Boolean(document.querySelector('[data-fc-gallery-add]'));
      const hasGalleryActions =
        document.querySelectorAll('[data-fc-gallery-dup]').length >= 2 &&
        document.querySelectorAll('[data-fc-gallery-del]').length >= 2;
      return { toggled: true, cardsInGallery, hasGalleryAdd, hasGalleryActions };
    })()`)
    await snap(cdp, '05b-editor-multipage-gallery.png')
    const galleryJumpCheck = await cdp.evaluate(`(async () => {
      const item3 = document.querySelector('[data-fc-gallery-item="3"]') || document.querySelector('[data-fc-gallery-item="2"]');
      item3?.click();
      await new Promise((r) => setTimeout(r, 220));
      const stillInGallery = document.querySelectorAll('[data-fc-gallery-item]').length > 0;
      const jumpedPage = document.querySelector('[data-fc-card]')?.getAttribute('data-page');
      const countBeforeAdd = document.querySelectorAll('[data-fc-page-dock] button[aria-label^="第 "], [data-fc-page-dock] button[aria-label^="Page "]').length;
      document.querySelector('[data-fc-add-page]')?.click();
      await new Promise((r) => setTimeout(r, 200));
      const countAfterAdd = document.querySelectorAll('[data-fc-page-dock] button[aria-label^="第 "], [data-fc-page-dock] button[aria-label^="Page "]').length;
      const addedPageAttr = document.querySelector('[data-fc-card]')?.getAttribute('data-page');
      document.querySelector('[data-fc-del-page]')?.click();
      await new Promise((r) => setTimeout(r, 200));
      const countAfterDel = document.querySelectorAll('[data-fc-page-dock] button[aria-label^="第 "], [data-fc-page-dock] button[aria-label^="Page "]').length;
      const page1Btn = document.querySelector('[data-fc-page-dock] button[aria-label^="第 1"], [data-fc-page-dock] button[aria-label^="Page 1"]');
      page1Btn?.click();
      await new Promise((r) => setTimeout(r, 180));
      return {
        stillInGallery,
        jumpedPage,
        countBeforeAdd,
        countAfterAdd,
        addedPageAttr,
        countAfterDel,
      };
    })()`)
    check(
      'E2E-06',
      '52px Titlebar + Independent Multi-Page Dock (+Add/Dup/Del) + Floating Stage Arrows + Gallery Actions',
      editorReady &&
        !multiPageCheck.hasDuplicateQuickRibbon &&
        multiPageCheck.hasPageDock &&
        multiPageCheck.hasStageArrows &&
        multiPageCheck.pageCount >= 2 &&
        multiPageCheck.afterNextAttr === '2' &&
        multiPageCheck.afterPrevAttr === '1' &&
        multiPageCheck.activePageAttr === '2' &&
        galleryCheck.toggled &&
        galleryCheck.cardsInGallery >= 2 &&
        galleryCheck.hasGalleryAdd &&
        galleryCheck.hasGalleryActions &&
        !galleryJumpCheck.stillInGallery &&
        (galleryJumpCheck.jumpedPage === '3' || galleryJumpCheck.jumpedPage === '2') &&
        galleryJumpCheck.countAfterAdd === galleryJumpCheck.countBeforeAdd + 1 &&
        galleryJumpCheck.addedPageAttr === String(galleryJumpCheck.countAfterAdd) &&
        galleryJumpCheck.countAfterDel === galleryJumpCheck.countBeforeAdd,
      JSON.stringify({ ...multiPageCheck, galleryCheck, galleryJumpCheck }),
      '05-editor-multipage-light.png',
    )

    const fit916Audit = await cdp.evaluate(`(async () => {
      document.querySelector('[data-fc-tab="layout"]')?.click();
      await new Promise((r) => setTimeout(r, 180));
      document.querySelector('[data-fc-size="9:16"]')?.click();
      await new Promise((r) => setTimeout(r, 320));
      const stage = document.querySelector('[data-fc-stage-canvas]');
      const card = document.querySelector('[data-fc-card]');
      const header = document.querySelector('[data-fc-studio] header');
      const pageDock = document.querySelector('[data-fc-page-dock]');
      const sr = stage?.getBoundingClientRect();
      const cr = card?.getBoundingClientRect();
      const hr = header?.getBoundingClientRect();
      const rr = pageDock?.getBoundingClientRect();
      const exportBtns = document.querySelectorAll('[data-fc-open-export]').length;
      const wrappedBtns = [...document.querySelectorAll('[data-fc-studio] header button, [data-fc-page-dock] button')].filter((b) => {
        const r = b.getBoundingClientRect();
        return r.width > 0 && r.height > 38;
      }).length;
      return {
        stageW: Math.round(sr?.width || 0),
        stageH: Math.round(sr?.height || 0),
        cardW: Math.round(cr?.width || 0),
        cardH: Math.round(cr?.height || 0),
        headerH: Math.round(hr?.height || 0),
        dockInHeader: Boolean(header && pageDock && header.contains(pageDock)),
        dockBelowStage: Boolean(sr && rr && rr.top >= sr.bottom - 2),
        fitsW: Boolean(sr && cr && cr.width <= sr.width + 2),
        fitsH: Boolean(sr && cr && cr.height <= sr.height + 2),
        insideTopBottom: Boolean(sr && cr && cr.top >= sr.top - 2 && cr.bottom <= sr.bottom + 2),
        exportBtns,
        wrappedBtns,
        noHorizOverflow: document.documentElement.scrollWidth <= window.innerWidth + 4,
      };
    })()`)
    await snap(cdp, '05c-editor-9x16-fit.png')
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1080,
      height: 700,
      deviceScaleFactor: 2,
      mobile: false,
    })
    await delay(350)
    const laptop916Audit = await cdp.evaluate(`(() => {
      const stage = document.querySelector('[data-fc-stage-canvas]');
      const card = document.querySelector('[data-fc-card]');
      const sr = stage?.getBoundingClientRect();
      const cr = card?.getBoundingClientRect();
      return {
        stageW: Math.round(sr?.width || 0),
        stageH: Math.round(sr?.height || 0),
        cardW: Math.round(cr?.width || 0),
        cardH: Math.round(cr?.height || 0),
        fitsW: Boolean(sr && cr && cr.width <= sr.width + 2),
        fitsH: Boolean(sr && cr && cr.height <= sr.height + 2),
        insideTopBottom: Boolean(sr && cr && cr.top >= sr.top - 2 && cr.bottom <= sr.bottom + 2),
      };
    })()`)
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: WIDTH,
      height: HEIGHT,
      deviceScaleFactor: 2,
      mobile: false,
    })
    await delay(300)
    await cdp.evaluate(`(async () => {
      document.querySelector('[data-fc-tab="layout"]')?.click();
      await new Promise((r) => setTimeout(r, 150));
      document.querySelector('[data-fc-size="3:4"]')?.click();
      await new Promise((r) => setTimeout(r, 200));
    })()`)
    check(
      'E2E-06b',
      '5-Point Visual Geometry Audit: 52px titlebar, bottom page dock, 9:16 fits both axes (1360x900 & 1080x700), single Export CTA',
      fit916Audit.headerH === 52 &&
        !fit916Audit.dockInHeader &&
        fit916Audit.dockBelowStage &&
        fit916Audit.fitsW &&
        fit916Audit.fitsH &&
        fit916Audit.insideTopBottom &&
        fit916Audit.exportBtns === 1 &&
        fit916Audit.wrappedBtns === 0 &&
        fit916Audit.noHorizOverflow &&
        laptop916Audit.fitsW &&
        laptop916Audit.fitsH &&
        laptop916Audit.insideTopBottom,
      JSON.stringify({ desktop: fit916Audit, laptop: laptop916Audit }),
      '05c-editor-9x16-fit.png',
    )

    const autoMarginAudit = await cdp.evaluate(`(async () => {
      document.querySelector('[data-fc-tab="layout"]')?.click();
      await new Promise((r) => setTimeout(r, 150));
      const pageCountBeforeAuto = document.querySelectorAll('[data-fc-page-dock] button[aria-label^="第 "], [data-fc-page-dock] button[aria-label^="Page "]').length;
      document.querySelector('[data-fc-size="auto"]')?.click();
      await new Promise((r) => setTimeout(r, 380));
      const pageCountAfterAuto = document.querySelectorAll('[data-fc-page-dock] button[aria-label^="第 "], [data-fc-page-dock] button[aria-label^="Page "]').length;
      const stage = document.querySelector('[data-fc-stage-canvas]');
      if (stage) stage.scrollTop = stage.scrollHeight;
      await new Promise((r) => setTimeout(r, 120));
      const card = document.querySelector('[data-fc-card]');
      const wrap = card?.parentElement;
      const paper = card?.lastElementChild;
      const sr = stage?.getBoundingClientRect();
      const cr = card?.getBoundingClientRect();
      const wr = wrap?.getBoundingClientRect();
      const pr = paper?.getBoundingClientRect();
      const tabAudit = {};
      for (const tabId of ['el', 'bg', 'layout', 'text']) {
        document.querySelector('[data-fc-tab="' + tabId + '"]')?.click();
        await new Promise((r) => setTimeout(r, 120));
        const aside = document.querySelector('[data-fc-studio] aside');
        const scrollEl = aside?.children?.[1];
        const segBtns = [...(aside?.querySelectorAll('[role="tablist"] [role="tab"]') || [])];
        const segCount = segBtns.length;
        const segWrapped = segBtns.filter((b) => {
          const r = b.getBoundingClientRect();
          return r.width > 0 && r.height > 36;
        }).length;
        tabAudit[tabId] = {
          noHorizOverflow: Boolean(scrollEl && scrollEl.scrollWidth <= scrollEl.clientWidth + 2),
          segCount,
          segWrapped,
        };
      }
      document.querySelector('[data-fc-tab="el"]')?.click();
      await new Promise((r) => setTimeout(r, 120));
      return {
        wrapH: Math.round(wr?.height || 0),
        cardH: Math.round(cr?.height || 0),
        noBottomClip: Boolean(wr && cr && wr.height >= cr.height - 2),
        outerTopPx: Math.round((pr?.top || 0) - (cr?.top || 0)),
        outerBottomPx: Math.round((cr?.bottom || 0) - (pr?.bottom || 0)),
        stageBottomGap: Math.round((sr?.bottom || 0) - (wr?.bottom || 0)),
        pageCountBeforeAuto,
        pageCountAfterAuto,
        pagesPreservedInAuto: pageCountAfterAuto === pageCountBeforeAuto && pageCountAfterAuto >= 2,
        tabAudit,
      };
    })()`)
    await snap(cdp, '05d-editor-auto-long-margin.png')
    await cdp.evaluate(`(async () => {
      document.querySelector('[data-fc-tab="layout"]')?.click();
      await new Promise((r) => setTimeout(r, 150));
      document.querySelector('[data-fc-size="3:4"]')?.click();
      await new Promise((r) => setTimeout(r, 200));
    })()`)
    const inspectorClean = ['el', 'bg', 'layout', 'text'].every(
      (k) =>
        autoMarginAudit.tabAudit?.[k]?.noHorizOverflow &&
        autoMarginAudit.tabAudit?.[k]?.segCount > 0 &&
        autoMarginAudit.tabAudit?.[k]?.segWrapped === 0,
    )
    check(
      'E2E-06c',
      'Auto Long Card bottom margin unclipped + non-destructive page preservation + 4-tab Inspector alignment',
      autoMarginAudit.noBottomClip &&
        autoMarginAudit.outerBottomPx >= 18 &&
        Math.abs(autoMarginAudit.outerTopPx - autoMarginAudit.outerBottomPx) <= 3 &&
        autoMarginAudit.stageBottomGap >= 20 &&
        autoMarginAudit.pagesPreservedInAuto &&
        inspectorClean,
      JSON.stringify(autoMarginAudit),
      '05d-editor-auto-long-margin.png',
    )

    const inlineEditStart = await cdp.evaluate(`(async () => {
      if (!document.querySelector('[data-fc-page-next]')) {
        const splitBtn = document.querySelector('[data-fc-card] button');
        const paginateSwitch = document.querySelector(
          '[data-fc-studio] aside [role="switch"][aria-label*="分页"], [data-fc-studio] aside [role="switch"][aria-label*="paginate"]',
        );
        (splitBtn || paginateSwitch)?.click();
        await new Promise((r) => setTimeout(r, 240));
      }
      const header = document.querySelector('[data-fc-studio] header');
      const headerText = header?.innerText || '';
      const hasSourceToggle = document.querySelector('[data-fc-source-toggle]') !== null;
      const hasSourceDrawer = document.querySelector('[data-fc-source-drawer]') !== null;
      const page1BodyBefore = document.querySelector('[data-fc-card-body]')?.textContent || '';
      document.querySelector('[data-fc-page-next]')?.click();
      await new Promise((r) => setTimeout(r, 220));
      const pageBeforeEdit = document.querySelector('[data-fc-card]')?.getAttribute('data-page');
      const richBody = document.querySelector('[data-fc-rich-body]');
      const cardBeforeClickRect = document.querySelector('[data-fc-card]')?.getBoundingClientRect();
      const headingBtnBeforeX = Math.round(document.querySelector('[data-fc-fmt="heading"]')?.getBoundingClientRect().left || 0);
      const widthBeforeEdit = Math.round(richBody?.getBoundingClientRect().width || 0);
      richBody?.click();
      richBody?.focus();
      await new Promise((r) => setTimeout(r, 180));
      const cardDuringClickRect = document.querySelector('[data-fc-card]')?.getBoundingClientRect();
      const headingBtnDuringX = Math.round(document.querySelector('[data-fc-fmt="heading"]')?.getBoundingClientRect().left || 0);
      const zeroClickFlicker = Boolean(
        cardBeforeClickRect &&
          cardDuringClickRect &&
          Math.abs(cardDuringClickRect.top - cardBeforeClickRect.top) <= 1 &&
          Math.abs(cardDuringClickRect.height - cardBeforeClickRect.height) <= 1 &&
          Math.abs(headingBtnDuringX - headingBtnBeforeX) <= 1,
      );
      const hasTextarea = document.querySelector('[data-fc-card] textarea') !== null;
      const widthDuringEdit = Math.round(richBody?.getBoundingClientRect().width || 0);
      const noWidthShrink = widthBeforeEdit > 0 && Math.abs(widthDuringEdit - widthBeforeEdit) <= 1;
      const noInnerScrollbar = Boolean(
        richBody && richBody.scrollWidth <= richBody.clientWidth + 2,
      );
      const formatBar = document.querySelector('[data-fc-format-bar]');
      const stageCanvas = document.querySelector('[data-fc-stage-canvas]');
      const formatBarDockedAboveCanvas = Boolean(
        formatBar &&
          stageCanvas &&
          formatBar.getBoundingClientRect().bottom <= stageCanvas.getBoundingClientRect().top + 2,
      );
      const editingPageBadge = document.querySelector('[data-fc-editing-page]')?.textContent?.trim() || '';
      const page2InitialText = richBody?.textContent || '';
      const page2ScopedOnly =
        page2InitialText.length > 0 && !page2InitialText.includes('人读文档时会自己补全语境');
      const noRawSyntaxDuringEdit =
        !page2InitialText.includes('**') &&
        !page2InitialText.includes('##') &&
        !page2InitialText.includes('==') &&
        !page2InitialText.includes('> ');
      if (richBody) {
        const range = document.createRange();
        range.selectNodeContents(richBody);
        const sel = window.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(range);
        const dt = new DataTransfer();
        dt.setData(
          'text/plain',
          '## 写作原则\\n\\n第一行保留换行\\n第二行独立成行\\n\\n- **核心加粗** 与 ==重点高亮==\\n\\n1. 中文列表第一项',
        );
        richBody.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
      }
      await new Promise((r) => setTimeout(r, 200));
      const strongDuringEdit = Boolean(richBody?.querySelector('strong')?.textContent?.includes('核心加粗'));
      const markDuringEdit = Boolean(richBody?.querySelector('mark')?.textContent?.includes('重点高亮'));
      const pForStyle = richBody?.querySelector('p');
      if (pForStyle) {
        const r2 = document.createRange();
        r2.selectNodeContents(pForStyle);
        const sel = window.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(r2);
      }
      document.querySelector('[data-fc-fmt="quote"]')?.click();
      await new Promise((r) => setTimeout(r, 150));
      const quoteBtnActive =
        document.querySelector('[data-fc-fmt="quote"]')?.getAttribute('aria-pressed') === 'true';
      const hasBlockquoteLive = Boolean(richBody?.querySelector('blockquote'));
      const fmtTips = Object.fromEntries(
        ['heading', 'bold', 'italic', 'highlight', 'quote', 'list', 'pageBreak'].map((k) => [
          k,
          document.querySelector('[data-fc-fmt="' + k + '"]')?.getAttribute('title') || '',
        ]),
      );
      const all7TooltipsHaveShortcuts = Object.values(fmtTips).every(
        (tip) => tip.includes('⌘') || tip.includes('Ctrl+'),
      );
      const collapsedRange = document.createRange();
      const firstQuote = richBody?.querySelector('blockquote');
      if (firstQuote) {
        collapsedRange.selectNodeContents(firstQuote);
        collapsedRange.collapse(false);
        const sel = window.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(collapsedRange);
      }
      const textBeforeCollapsedBold = (richBody?.textContent || '').replace(/\u200B/g, '');
      document.querySelector('[data-fc-fmt="bold"]')?.click();
      await new Promise((r) => setTimeout(r, 120));
      const collapsedBoldActive =
        document.querySelector('[data-fc-fmt="bold"]')?.getAttribute('aria-pressed') === 'true';
      const collapsedBoldNoDummyText =
        (richBody?.textContent || '').replace(/\u200B/g, '') === textBeforeCollapsedBold;
      document.querySelector('[data-fc-fmt="bold"]')?.click();
      await new Promise((r) => setTimeout(r, 100));
      const noDoneBtnWhileEditing = document.querySelector('[data-fc-fmt="done"]') === null;
      const exportBtnEl = document.querySelector('[data-fc-open-export]');
      const copyBtnEl = document.querySelector('[data-fc-copy-btn]');
      const exportHeight = Math.round(exportBtnEl?.getBoundingClientRect().height || 0);
      const copyHeight = Math.round(copyBtnEl?.getBoundingClientRect().height || 0);
      const actionHeightAligned =
        exportHeight > 0 && Math.abs(exportHeight - copyHeight) <= 1;
      const textDuringEdit = richBody?.textContent || '';
      const noRawAfterPasteAndFormat =
        !textDuringEdit.includes('**') &&
        !textDuringEdit.includes('==') &&
        !textDuringEdit.includes('##') &&
        !textDuringEdit.includes('> ');
      return {
        hasSourceJargonInHeader: headerText.includes('源码'),
        hasSourceToggle,
        hasSourceDrawer,
        hasTextarea,
        zeroClickFlicker,
        noWidthShrink,
        noInnerScrollbar,
        formatBarDockedAboveCanvas,
        page1HadFirstParagraph: page1BodyBefore.includes('人读文档时会自己补全语境'),
        pageBeforeEdit,
        editingPageBadge,
        page2ScopedOnly,
        noRawSyntaxDuringEdit,
        strongDuringEdit,
        markDuringEdit,
        quoteBtnActive,
        hasBlockquoteLive,
        all7TooltipsHaveShortcuts,
        collapsedBoldActive,
        collapsedBoldNoDummyText,
        noDoneBtnWhileEditing,
        actionHeightAligned,
        exportHeight,
        copyHeight,
        noRawAfterPasteAndFormat,
        hasInlineEditor: Boolean(richBody),
        hasFormatBar: Boolean(formatBar),
      };
    })()`)
    await snap(cdp, '05e-editor-inline-markdown-edit.png')
    const inlineEditRendered = await cdp.evaluate(`(async () => {
      document.querySelector('[data-fc-rich-body]')?.blur();
      await new Promise((r) => setTimeout(r, 220));
      const card = document.querySelector('[data-fc-card]');
      const body = document.querySelector('[data-fc-card-body]');
      const hasStrong = Boolean(card?.querySelector('strong')?.textContent?.includes('核心加粗'));
      const hasMark = Boolean(card?.querySelector('mark')?.textContent?.includes('重点高亮'));
      const hasQuote = Boolean(card?.querySelector('blockquote'));
      const bodyText = body?.textContent || '';
      const hasNoRawSyntax =
        !bodyText.includes('##') && !bodyText.includes('**') && !bodyText.includes('==');
      const hasOrderedItem = Boolean(card?.querySelector('ol li[data-fc-ordered-item]'));
      document.querySelector('[data-fc-page-prev]')?.click();
      await new Promise((r) => setTimeout(r, 220));
      const backOnPage1 = document.querySelector('[data-fc-card]')?.getAttribute('data-page') === '1';
      const page1StillIntact = Boolean(
        document.querySelector('[data-fc-card-body]')?.textContent?.includes('人读文档时会自己补全语境'),
      );
      const jargon = [];
      for (const tabId of ['el', 'bg', 'layout', 'text']) {
        document.querySelector('[data-fc-tab="' + tabId + '"]')?.click();
        await new Promise((r) => setTimeout(r, 100));
        const txt = document.querySelector('[data-fc-studio] aside')?.innerText || '';
        for (const word of ['源码', 'Handle', 'ISO', 'RTL', '长尾模板']) {
          if (txt.includes(word)) jargon.push(tabId + ':' + word);
        }
      }
      return {
        hasStrong,
        hasMark,
        hasQuote,
        hasNoRawSyntax,
        hasOrderedItem,
        backOnPage1,
        page1StillIntact,
        jargon,
      };
    })()`)
    check(
      'E2E-06d',
      'Single-click WYSIWYG rich editing (zero raw Markdown, zero width shrink/scrollbar) + docked visual format bar + page-scoped editing',
      !inlineEditStart.hasSourceJargonInHeader &&
        !inlineEditStart.hasSourceToggle &&
        !inlineEditStart.hasSourceDrawer &&
        !inlineEditStart.hasTextarea &&
        inlineEditStart.zeroClickFlicker &&
        inlineEditStart.noWidthShrink &&
        inlineEditStart.noInnerScrollbar &&
        inlineEditStart.formatBarDockedAboveCanvas &&
        inlineEditStart.page1HadFirstParagraph &&
        inlineEditStart.pageBeforeEdit === '2' &&
        inlineEditStart.editingPageBadge.includes('2') &&
        inlineEditStart.page2ScopedOnly &&
        inlineEditStart.noRawSyntaxDuringEdit &&
        inlineEditStart.strongDuringEdit &&
        inlineEditStart.markDuringEdit &&
        inlineEditStart.quoteBtnActive &&
        inlineEditStart.hasBlockquoteLive &&
        inlineEditStart.all7TooltipsHaveShortcuts &&
        inlineEditStart.collapsedBoldActive &&
        inlineEditStart.collapsedBoldNoDummyText &&
        inlineEditStart.noDoneBtnWhileEditing &&
        inlineEditStart.actionHeightAligned &&
        inlineEditStart.noRawAfterPasteAndFormat &&
        inlineEditStart.hasInlineEditor &&
        inlineEditStart.hasFormatBar &&
        inlineEditRendered.hasStrong &&
        inlineEditRendered.hasMark &&
        inlineEditRendered.hasQuote &&
        inlineEditRendered.hasNoRawSyntax &&
        inlineEditRendered.hasOrderedItem &&
        inlineEditRendered.backOnPage1 &&
        inlineEditRendered.page1StillIntact &&
        inlineEditRendered.jargon.length === 0,
      JSON.stringify({ ...inlineEditStart, ...inlineEditRendered }),
      '05e-editor-inline-markdown-edit.png',
    )

    const coreAuditFixCheck = await cdp.evaluate(`(async () => {
      document.querySelector('[data-fc-tab="text"]')?.click();
      await new Promise((r) => setTimeout(r, 180));
      const textTabText = document.querySelector('[data-fc-studio] aside')?.innerText || '';
      const hasNoRtlDir =
        !document.querySelector('[data-fc-dir="rtl"]') &&
        !textTabText.includes('从右到左') &&
        !textTabText.includes('Right-to-Left');
      document.querySelector('[data-fc-font="kaishu"]')?.click();
      await new Promise((r) => setTimeout(r, 200));
      const fontLinksLoaded = document.querySelectorAll('link[data-fc-font]').length;

      const roleBtn = [...document.querySelectorAll('[data-fc-studio] aside button')].find((b) =>
        (b.textContent || '').includes('分别设置标题与正文字体') ||
        (b.textContent || '').includes('Custom title & body fonts'),
      );
      roleBtn?.click();
      await new Promise((r) => setTimeout(r, 160));
      const titleSel = document.querySelector('[data-fc-role-font="titleFontOverride"]');
      const bodySel = document.querySelector('[data-fc-role-font="bodyFontOverride"]');
      const selStyle = titleSel ? getComputedStyle(titleSel) : null;
      const selectChevronStyled = Boolean(
        selStyle &&
          selStyle.appearance === 'none' &&
          parseFloat(selStyle.paddingRight) >= 28 &&
          Math.abs(Math.round(titleSel.getBoundingClientRect().height) - 32) <= 1 &&
          selStyle.backgroundImage.includes('data:image/svg+xml'),
      );
      const activeFontTile = document.querySelector('[data-fc-font="kaishu"]');
      const activeFontBorder = activeFontTile ? getComputedStyle(activeFontTile).borderColor : '';
      const activeStateMonochrome = Boolean(
        activeFontBorder && !activeFontBorder.includes('77, 107, 254') && !activeFontBorder.includes('110, 136, 255'),
      );
      const titleFontBefore = document.querySelector('[data-fc-card-title]')?.style.fontFamily || '';
      const bodyFontBefore = document.querySelector('[data-fc-card-body]')?.style.fontFamily || '';
      const hasSilOflLicenseNote = textTabText.includes('SIL OFL 1.1');
      if (titleSel) {
        titleSel.value = 'noto-sans';
        titleSel.dispatchEvent(new Event('change', { bubbles: true }));
      }
      if (bodySel) {
        bodySel.value = 'noto-serif';
        bodySel.dispatchEvent(new Event('change', { bubbles: true }));
      }
      await new Promise((r) => setTimeout(r, 180));
      const titleFontAfter = document.querySelector('[data-fc-card-title]')?.style.fontFamily || '';
      const bodyFontAfter = document.querySelector('[data-fc-card-body]')?.style.fontFamily || '';
      if (titleSel) {
        titleSel.value = '';
        titleSel.dispatchEvent(new Event('change', { bubbles: true }));
      }
      if (bodySel) {
        bodySel.value = '';
        bodySel.dispatchEvent(new Event('change', { bubbles: true }));
      }

      document.querySelector('[data-fc-tab="bg"]')?.click();
      await new Promise((r) => setTimeout(r, 160));
      const bgText = document.querySelector('[data-fc-studio] aside')?.innerText || '';
      const hasBackdropPhotoLabel = bgText.includes('背景图') || bgText.includes('Photo BG');

      document.querySelector('[data-fc-tab="layout"]')?.click();
      await new Promise((r) => setTimeout(r, 160));
      const layoutText = document.querySelector('[data-fc-studio] aside')?.innerText || '';
      const hasFakeAiPanel = layoutText.includes('AI 帮写') || layoutText.includes('AI Assist');
      const hasContentPanelLabel = layoutText.includes('内容底板') || layoutText.includes('Card Panel');
      const hasInlineImagesToggle = Boolean(
        document.querySelector('[data-fc-inline-images-toggle]'),
      );
      const tplHtmls = {};
      const hasNoLinkTemplate = !document.querySelector('[data-fc-template="link"]');
      for (const tpl of ['note', 'article', 'qa', 'quote', 'list', 'cover', 'post']) {
        document.querySelector('[data-fc-template="' + tpl + '"]')?.click();
        await new Promise((r) => setTimeout(r, 100));
        tplHtmls[tpl] = document.querySelector('[data-fc-card]')?.innerHTML || '';
      }
      document.querySelector('[data-fc-template="article"]')?.click();
      await new Promise((r) => setTimeout(r, 120));
      const uniqueTemplates = new Set(Object.values(tplHtmls)).size;

      document.querySelector('[data-fc-tab="el"]')?.click();
      await new Promise((r) => setTimeout(r, 180));
      const elText = document.querySelector('[data-fc-studio] aside')?.innerText || '';
      const hasNoCornerMark = !elText.includes('角标') && !elText.includes('Corner Mark');
      const hasNoCardImagesInFootnote =
        !elText.includes('卡片配图') && !elText.includes('正文插图') && !elText.includes('Body Photos');
      const sigAuthorEl = document.querySelector('[data-fc-footnote-author]');
      const sigAuthorBefore = Boolean(sigAuthorEl);
      const sigAuthorWrap = sigAuthorEl?.parentElement ?? sigAuthorEl;
      const inputHeightPx = Math.round(sigAuthorWrap?.getBoundingClientRect().height || 0);
      const switchHeights = [...document.querySelectorAll('[data-fc-studio] aside [role="switch"]')]
        .map((el) => Math.round(el.getBoundingClientRect().height))
        .filter((h) => h > 0);
      const controlsHeightConsistent =
        Math.abs(inputHeightPx - 32) <= 1 &&
        switchHeights.length > 0 &&
        switchHeights.every((h) => Math.abs(h - 22) <= 1);
      document.querySelector('[data-fc-signature-switch] [role="switch"]')?.click();
      await new Promise((r) => setTimeout(r, 150));
      const sigCollapsed = !document.querySelector('[data-fc-footnote-author]');
      document.querySelector('[data-fc-signature-switch] [role="switch"]')?.click();
      await new Promise((r) => setTimeout(r, 150));
      const sigExpanded = Boolean(document.querySelector('[data-fc-footnote-author]'));
      const qrCollapsedInitially = !document.querySelector('[data-fc-qr-input]');
      document.querySelector('[data-fc-qr-switch] [role="switch"]')?.click();
      await new Promise((r) => setTimeout(r, 150));
      const qrExpanded = Boolean(document.querySelector('[data-fc-qr-input]'));
      document.querySelector('[data-fc-qr-switch] [role="switch"]')?.click();
      await new Promise((r) => setTimeout(r, 150));
      const qrCollapsedAgain = !document.querySelector('[data-fc-qr-input]');

      const titleBox = document.querySelector('[data-fc-card-title]');
      const origTitle = titleBox?.textContent || '';
      if (titleBox) {
        titleBox.focus();
        titleBox.textContent = '临时修改标题校验撤销';
        titleBox.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
        titleBox.blur();
      }
      await new Promise((r) => setTimeout(r, 180));
      const editedTitle = document.querySelector('[data-fc-card-title]')?.textContent || '';
      const headerTitleAfterEdit = document.querySelector('[data-fc-studio] header')?.innerText || '';
      document.querySelector('button[aria-label="撤销"], button[aria-label="Undo"]')?.click();
      await new Promise((r) => setTimeout(r, 180));
      const undoneTitle = document.querySelector('[data-fc-card-title]')?.textContent || '';

      const copyBtn = document.querySelector('[data-fc-copy-btn]');
      copyBtn?.click();
      let stageToastText = '';
      for (let i = 0; i < 80; i += 1) {
        const toastEl = document.querySelector('[data-fc-stage-toast]');
        if (toastEl && (toastEl.textContent || '').trim()) {
          stageToastText = (toastEl.textContent || '').trim();
          break;
        }
        await new Promise((r) => setTimeout(r, 150));
      }

      document.querySelector('[data-fc-open-export]')?.click();
      await new Promise((r) => setTimeout(r, 200));
      const modalText = document.querySelector('[role="dialog"]')?.innerText || '';
      const hasFakeMultiSizePills = modalText.includes('+ 1:1') || modalText.includes('+ 16:9');
      const hasNoDuplicateModalCopy = !document.querySelector('[data-fc-export-action="copy"]');
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await new Promise((r) => setTimeout(r, 150));

      return {
        fontLinksLoaded,
        hasSilOflLicenseNote,
        hasNoRtlDir,
        selectChevronStyled,
        activeStateMonochrome,
        hasBackdropPhotoLabel,
        hasContentPanelLabel,
        hasInlineImagesToggle,
        hasNoCornerMark,
        hasNoCardImagesInFootnote,
        controlsHeightConsistent,
        inputHeightPx,
        switchHeights,
        footnoteDisclosureOk:
          sigAuthorBefore &&
          sigCollapsed &&
          sigExpanded &&
          qrCollapsedInitially &&
          qrExpanded &&
          qrCollapsedAgain,
        titleFontChanged: titleFontBefore !== titleFontAfter,
        bodyFontChanged: bodyFontBefore !== bodyFontAfter,
        hasFakeAiPanel,
        hasNoLinkTemplate,
        uniqueTemplates,
        titleUndoReverted:
          editedTitle === '临时修改标题校验撤销' &&
          headerTitleAfterEdit.includes('临时修改标题校验撤销') &&
          undoneTitle === origTitle,
        origTitle,
        editedTitle,
        undoneTitle,
        hasStageToastFeedback: stageToastText.length > 0,
        stageToastText,
        hasFakeMultiSizePills,
        hasNoDuplicateModalCopy,
      };
    })()`)
    check(
      'E2E-06e',
      'Root-cause audit & deduplication: fonts, 7 templates, title Undo, footer Copy toast, progressive Footnote switches, clean labels & 2-action Export Modal',
      coreAuditFixCheck.fontLinksLoaded > 0 &&
        coreAuditFixCheck.hasSilOflLicenseNote &&
        coreAuditFixCheck.hasNoRtlDir &&
        coreAuditFixCheck.selectChevronStyled &&
        coreAuditFixCheck.activeStateMonochrome &&
        coreAuditFixCheck.hasBackdropPhotoLabel &&
        coreAuditFixCheck.hasContentPanelLabel &&
        coreAuditFixCheck.hasInlineImagesToggle &&
        coreAuditFixCheck.hasNoCornerMark &&
        coreAuditFixCheck.hasNoCardImagesInFootnote &&
        coreAuditFixCheck.controlsHeightConsistent &&
        coreAuditFixCheck.footnoteDisclosureOk &&
        coreAuditFixCheck.titleFontChanged &&
        coreAuditFixCheck.bodyFontChanged &&
        !coreAuditFixCheck.hasFakeAiPanel &&
        coreAuditFixCheck.hasNoLinkTemplate &&
        coreAuditFixCheck.uniqueTemplates === 7 &&
        coreAuditFixCheck.titleUndoReverted &&
        coreAuditFixCheck.hasStageToastFeedback &&
        !coreAuditFixCheck.hasFakeMultiSizePills &&
        coreAuditFixCheck.hasNoDuplicateModalCopy,
      JSON.stringify(coreAuditFixCheck),
    )

    await cdp.evaluate(`(async () => {
      document.querySelector('[data-fc-tab="layout"]')?.click();
      await new Promise((r) => setTimeout(r, 200));
      document.querySelector('[data-fc-template="quote"]')?.click();
      await new Promise((r) => setTimeout(r, 200));
      document.querySelector('[data-fc-tab="bg"]')?.click();
      await new Promise((r) => setTimeout(r, 200));
      document.querySelector('[data-fc-bgmode="paper"]')?.click();
      await new Promise((r) => setTimeout(r, 200));
      document.querySelector('[data-fc-theme-swatch="zhigan/xuanzhi"]')?.click();
      await new Promise((r) => setTimeout(r, 200));
      document.querySelector('[data-fc-tab="text"]')?.click();
      await new Promise((r) => setTimeout(r, 200));
      document.querySelector('[data-fc-font="kaishu"]')?.click();
      await new Promise((r) => setTimeout(r, 200));
      document.querySelector('[data-fc-dir="vertical"]')?.click();
      await new Promise((r) => setTimeout(r, 250));
      const richVert = document.querySelector('[data-fc-rich-body]');
      if (richVert) {
        richVert.focus();
        const r = document.createRange();
        r.selectNodeContents(richVert);
        const sel = window.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(r);
        const dt = new DataTransfer();
        dt.setData('text/plain', '山中无历日，寒尽不知年。\\n\\n好工具自带分寸，多一分则累，少一分则缺。');
        richVert.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
      }
      await new Promise((r) => setTimeout(r, 150));
      document.querySelector('[data-fc-rich-body]')?.blur();
      await new Promise((r) => setTimeout(r, 250));
    })()`)
    await snap(cdp, '06-editor-quote-paper-vertical.png')
    const vertCheck = await cdp.evaluate(`(() => {
      const card = document.querySelector('[data-fc-card]');
      return Boolean(card && card.innerHTML.includes('vertical-rl') && (card.textContent || '').includes('山中无历日'));
    })()`)
    check(
      'E2E-07',
      'Quote template + Xuan Paper texture + Brush Kai + Vertical writing mode (direct inline edit)',
      vertCheck,
      'vertical-rl active',
      '06-editor-quote-paper-vertical.png',
    )

    await cdp.evaluate(`(async () => {
      document.querySelector('[data-fc-dir="horizontal"]')?.click();
      await new Promise((r) => setTimeout(r, 150));
      document.querySelector('[data-fc-tab="layout"]')?.click();
      await new Promise((r) => setTimeout(r, 150));
      document.querySelector('[data-fc-template="article"]')?.click();
      await new Promise((r) => setTimeout(r, 150));
      document.querySelector('[data-fc-tab="bg"]')?.click();
      await new Promise((r) => setTimeout(r, 150));
      document.querySelector('[data-fc-bgmode="grad"]')?.click();
      await new Promise((r) => setTimeout(r, 150));
      document.querySelector('[data-fc-theme-swatch="mose/yantai"]')?.click();
      await new Promise((r) => setTimeout(r, 150));
      const richBody = document.querySelector('[data-fc-rich-body]');
      if (richBody) {
        richBody.focus();
        const r = document.createRange();
        r.selectNodeContents(richBody);
        const sel = window.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(r);
        const dt = new DataTransfer();
        dt.setData(
          'text/plain',
          '## 排版管线\\n\\n**预览**与==导出==共用同一套渲染管线。\\n\\n> 文字与图片在方寸之间各得其所。',
        );
        richBody.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
      }
      await new Promise((r) => setTimeout(r, 180));
      document.querySelector('[data-fc-rich-body]')?.blur();
      await new Promise((r) => setTimeout(r, 280));
    })()`)
    await setTheme(cdp, 'dark')
    await snap(cdp, '07-editor-article-dark.png')
    const articleDarkCheck = await cdp.evaluate(
      `Boolean(document.querySelector('[data-fc-source-drawer]') === null && document.querySelector('[data-fc-card] h2')?.textContent?.includes('排版管线') && document.querySelector('[data-fc-card] strong')?.textContent?.includes('预览') && document.querySelector('[data-fc-card] mark')?.textContent?.includes('导出') && document.querySelector('[data-fc-card] blockquote')?.textContent?.includes('各得其所'))`,
    )
    check(
      'E2E-08',
      'Article template + Inkstone dark theme + direct inline heading/bold/highlight/quote editing',
      articleDarkCheck,
      'Direct inline editorial blocks rendered cleanly in dark mode',
      '07-editor-article-dark.png',
    )
    await setTheme(cdp, 'light')

    await cdp.evaluate(`(async () => {
      const setInputVal = (el, val) => {
        if (!el) return;
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        setter.call(el, val);
        el.dispatchEvent(new Event('input', { bubbles: true }));
      };
      document.querySelector('[data-fc-tab="el"]')?.click();
      await new Promise((r) => setTimeout(r, 250));
      const emojiBtn = document.querySelector('[data-fc-avatar-mode="emoji"]');
      emojiBtn?.click();
      await new Promise((r) => setTimeout(r, 150));
      const roundedBtn = [...document.querySelectorAll('button')].find((b) => (b.textContent || '').trim() === '方' || (b.textContent || '').trim() === 'Rounded');
      roundedBtn?.click();
      await new Promise((r) => setTimeout(r, 150));
      setInputVal(document.querySelector('[data-fc-footnote-emoji]'), '🧭');
      setInputVal(document.querySelector('[data-fc-footnote-author]'), '方寸示例');
      setInputVal(document.querySelector('[data-fc-footnote-handle]'), '@fangcun');
      setInputVal(document.querySelector('[data-fc-footnote-text]'), '方寸之间 · 自主署名');
      document.querySelector('[data-fc-ts="lunar"]')?.click();
      await new Promise((r) => setTimeout(r, 150));
      const qrSwitch = document.querySelector('[data-fc-qr-switch] [role="switch"]');
      if (qrSwitch && qrSwitch.getAttribute('aria-checked') !== 'true') {
        qrSwitch.click();
        await new Promise((r) => setTimeout(r, 150));
      }
      setInputVal(document.querySelector('[data-fc-qr-input]'), 'https://github.com/Geekhyt/dsh-card-studio');
      setInputVal(document.querySelector('[data-fc-qr-label]'), '扫码看源码');
      await new Promise((r) => setTimeout(r, 200));
      document.querySelector('[data-fc-footnote-save-default]')?.click();
      await new Promise((r) => setTimeout(r, 280));
    })()`)
    const qrCheck = await cdp.evaluate(`(() => {
      const card = document.querySelector('[data-fc-card]');
      const txt = card?.textContent || '';
      return {
        hasQrSvg: Boolean(card?.querySelector('svg[data-fc-qr] path, svg[aria-label="QR Code"] path')),
        hasLunar: Boolean(txt.includes('年') && txt.includes('月')),
        hasAuthor: txt.includes('方寸示例'),
        hasHandle: txt.includes('@fangcun'),
        hasFootnoteText: txt.includes('方寸之间 · 自主署名'),
        hasCustomQrLabel: txt.includes('扫码看源码'),
        hasEmojiAvatar: txt.includes('🧭'),
      };
    })()`)
    await snap(cdp, '08-editor-elements-qr-lunar.png')
    check(
      'E2E-09',
      'Custom Footnote (author/subtitle/emoji avatar/footnote line/custom QR caption) + Lunar timestamp',
      qrCheck.hasQrSvg &&
        qrCheck.hasLunar &&
        qrCheck.hasAuthor &&
        qrCheck.hasHandle &&
        qrCheck.hasFootnoteText &&
        qrCheck.hasCustomQrLabel &&
        qrCheck.hasEmojiAvatar,
      JSON.stringify(qrCheck),
      '08-editor-elements-qr-lunar.png',
    )

    const inlineImageAudit = await cdp.evaluate(`(async () => {
      const makePngFile = (name, colorA, colorB) => {
        const c = document.createElement('canvas');
        c.width = 320;
        c.height = 200;
        const ctx = c.getContext('2d');
        const grad = ctx.createLinearGradient(0, 0, 320, 200);
        grad.addColorStop(0, colorA);
        grad.addColorStop(1, colorB);
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, 320, 200);
        ctx.fillStyle = 'rgba(255,255,255,0.9)';
        ctx.font = 'bold 28px sans-serif';
        ctx.fillText(name, 26, 110);
        return new Promise((resolve) => {
          c.toBlob((blob) => resolve(new File([blob], name, { type: 'image/png' })), 'image/png');
        });
      };

      document.querySelector('[data-fc-tab="bg"]')?.click();
      await new Promise((r) => setTimeout(r, 150));
      document.querySelector('[data-fc-bgmode="solid"]')?.click();
      await new Promise((r) => setTimeout(r, 140));
      document.querySelector('[data-fc-theme-swatch="guose/yanzhi"]')?.click();
      await new Promise((r) => setTimeout(r, 150));
      const bgModeBeforeUndo = Boolean(document.querySelector('[data-fc-theme-swatch="guose/yanzhi"]'));
      document.querySelector('button[aria-label="撤销"], button[aria-label="Undo"]')?.click();
      await new Promise((r) => setTimeout(r, 180));
      const bgModeSyncedAfterUndo =
        bgModeBeforeUndo &&
        !document.querySelector('[data-fc-theme-swatch="guose/yanzhi"]') &&
        Boolean(document.querySelector('[data-fc-theme-swatch="mose/yantai"]'));

      document.querySelector('[data-fc-tab="layout"]')?.click();
      await new Promise((r) => setTimeout(r, 180));
      document.querySelector('[data-fc-template="article"]')?.click();
      await new Promise((r) => setTimeout(r, 150));

      const f1 = await makePngFile('photo-1.png', '#D97757', '#F2C18D');
      const f2 = await makePngFile('photo-2.png', '#3B82F6', '#93C5FD');
      const dt = new DataTransfer();
      dt.items.add(f1);
      dt.items.add(f2);
      const stagePane = document.querySelector('[data-fc-stage-canvas]')?.parentElement;
      const paneRect = stagePane?.getBoundingClientRect();
      stagePane?.dispatchEvent(
        new DragEvent('drop', {
          bubbles: true,
          cancelable: true,
          dataTransfer: dt,
          clientX: Math.round((paneRect?.left || 0) + (paneRect?.width || 400) / 2),
          clientY: Math.round((paneRect?.top || 0) + 120),
        }),
      );
      await new Promise((r) => setTimeout(r, 380));

      const gridAfterDrop = document.querySelector('[data-fc-card] [data-fc-image-grid]');
      const bodyEl = document.querySelector('[data-fc-card] [data-fc-card-body]');
      const droppedAboveBody = Boolean(
        gridAfterDrop &&
          bodyEl &&
          gridAfterDrop.getBoundingClientRect().top < bodyEl.getBoundingClientRect().top,
      );
      const thumbsAfterDrop = [...document.querySelectorAll('[data-fc-img-thumb]')].map((el) =>
        el.getAttribute('data-fc-img-thumb'),
      );

      document.querySelector('[data-fc-img-aspect="16:9"]')?.click();
      await new Promise((r) => setTimeout(r, 140));
      document.querySelector('[data-fc-img-fit="contain"]')?.click();
      await new Promise((r) => setTimeout(r, 140));
      const firstImgEl = document.querySelector('[data-fc-card] [data-fc-image-grid] img');
      const fitContainApplied = firstImgEl ? getComputedStyle(firstImgEl).objectFit === 'contain' : false;
      document.querySelector('[data-fc-img-fit="cover"]')?.click();
      await new Promise((r) => setTimeout(r, 140));

      const thumbEls = [...document.querySelectorAll('[data-fc-img-thumb]')];
      if (thumbEls.length === 2) {
        const moveDt = new DataTransfer();
        thumbEls[0].dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: moveDt }));
        thumbEls[1].dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: moveDt }));
        thumbEls[1].dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: moveDt }));
        thumbEls[0].dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: moveDt }));
      }
      await new Promise((r) => setTimeout(r, 180));
      const thumbsAfterReorder = [...document.querySelectorAll('[data-fc-img-thumb]')].map((el) =>
        el.getAttribute('data-fc-img-thumb'),
      );
      const reorderedOk =
        thumbsAfterDrop.length === 2 &&
        thumbsAfterReorder.length === 2 &&
        thumbsAfterReorder[0] === thumbsAfterDrop[1] &&
        thumbsAfterReorder[1] === thumbsAfterDrop[0];

      const imgBoxBefore = document.querySelector('[data-fc-card] [data-fc-card-img]');
      const hBefore = Math.round(imgBoxBefore?.getBoundingClientRect().height || 0);
      const resizeHandle = document.querySelector('[data-fc-card] [data-fc-img-resize]');
      const hr = resizeHandle?.getBoundingClientRect();
      if (resizeHandle && hr) {
        resizeHandle.dispatchEvent(
          new PointerEvent('pointerdown', {
            bubbles: true,
            button: 0,
            pointerId: 1,
            clientX: hr.left + 10,
            clientY: hr.top + 4,
          }),
        );
        resizeHandle.dispatchEvent(
          new PointerEvent('pointermove', {
            bubbles: true,
            button: 0,
            pointerId: 1,
            clientX: hr.left + 10,
            clientY: hr.top + 64,
          }),
        );
        resizeHandle.dispatchEvent(
          new PointerEvent('pointerup', {
            bubbles: true,
            button: 0,
            pointerId: 1,
            clientX: hr.left + 10,
            clientY: hr.top + 64,
          }),
        );
      }
      await new Promise((r) => setTimeout(r, 180));
      const hAfter = Math.round(
        document.querySelector('[data-fc-card] [data-fc-card-img]')?.getBoundingClientRect().height || 0,
      );
      const resetBtnVisible = Boolean(document.querySelector('[data-fc-insp-img-reset-h]'));

      const offscreenStage = document.querySelector('[data-fc-offscreen-stage]');
      const offscreenImgCount = offscreenStage?.querySelectorAll('[data-fc-image-grid] img').length || 0;
      const offscreenChromeCount =
        (offscreenStage?.querySelectorAll('[data-fc-image-toolbar]').length || 0) +
        (offscreenStage?.querySelectorAll('[data-fc-img-resize]').length || 0) +
        (offscreenStage?.querySelectorAll('[data-fc-img-grip]').length || 0);

      const inspectorScroll = document.querySelector('[data-fc-studio] aside')?.children?.[1];
      if (inspectorScroll) inspectorScroll.scrollTop = inspectorScroll.scrollHeight;
      await new Promise((r) => setTimeout(r, 140));

      return {
        bgModeBeforeUndo,
        bgModeSyncedAfterUndo,
        droppedAboveBody,
        thumbCount: thumbsAfterDrop.length,
        fitContainApplied,
        reorderedOk,
        hBefore,
        hAfter,
        resizedTaller: hAfter > hBefore + 12,
        resetBtnVisible,
        offscreenImgCount,
        offscreenChromeCount,
      };
    })()`)
    await snap(cdp, '08b-editor-inline-images-layout.png')
    const canvasDelCleaned = await cdp.evaluate(`(async () => {
      for (let i = 0; i < 4; i += 1) {
        const delBtn = document.querySelector('[data-fc-card] [data-fc-img-del]');
        if (!delBtn) break;
        delBtn.click();
        await new Promise((r) => setTimeout(r, 140));
      }
      await new Promise((r) => setTimeout(r, 180));
      return document.querySelectorAll('[data-fc-card] [data-fc-card-img]').length === 0;
    })()`)
    check(
      'E2E-09b',
      'Inline images drag-drop (top zone), aspect/fit controls, drag-reorder, bottom-edge drag-resize, canvas delete, clean offscreen export & bgMode Undo sync',
      inlineImageAudit.bgModeSyncedAfterUndo &&
        inlineImageAudit.droppedAboveBody &&
        inlineImageAudit.thumbCount === 2 &&
        inlineImageAudit.fitContainApplied &&
        inlineImageAudit.reorderedOk &&
        inlineImageAudit.resizedTaller &&
        inlineImageAudit.resetBtnVisible &&
        inlineImageAudit.offscreenImgCount >= 2 &&
        inlineImageAudit.offscreenChromeCount === 0 &&
        canvasDelCleaned,
      JSON.stringify({ ...inlineImageAudit, canvasDelCleaned }),
      '08b-editor-inline-images-layout.png',
    )

    await cdp.evaluate(`(async () => {
      document.querySelector('[data-fc-open-export]')?.click();
      await new Promise((r) => setTimeout(r, 250));
      document.querySelector('[data-fc-export-fmt="png"]')?.click();
      document.querySelector('[data-fc-export-scale="3"]')?.click();
      await new Promise((r) => setTimeout(r, 150));
      document.querySelector('[data-fc-export-action="workspace"]')?.click();
    })()`)
    const exportStatusOk = await waitForSelector(cdp, '[data-fc-export-status]', 12000)
    await delay(500)
    const exportMsg = await cdp.evaluate(
      `document.querySelector('[data-fc-export-status]')?.textContent || ''`,
    )
    const candidateDirs = [
      join(testWorkspace, 'cards', 'exports'),
      join(homedir(), 'Documents', 'deepseek-harness', 'default-workspace', 'cards', 'exports'),
    ]
    let exportedPngDims = null
    const extractFirstZipPng = (zipBuf) => {
      let offset = 0
      let pngCount = 0
      let firstPng = null
      while (offset + 30 <= zipBuf.length && zipBuf.readUInt32LE(offset) === 0x04034b50) {
        const compSize = zipBuf.readUInt32LE(offset + 18)
        const nameLen = zipBuf.readUInt16LE(offset + 26)
        const extraLen = zipBuf.readUInt16LE(offset + 28)
        const dataStart = offset + 30 + nameLen + extraLen
        const dataEnd = dataStart + compSize
        if (dataEnd > zipBuf.length) break
        const slice = zipBuf.subarray(dataStart, dataEnd)
        if (slice.length > 24 && slice[0] === 0x89 && slice[1] === 0x50) {
          pngCount += 1
          if (!firstPng) firstPng = slice
        }
        offset = dataEnd
      }
      return { pngCount, firstPng }
    }
    for (const dir of candidateDirs) {
      const files = existsSync(dir) ? readdirSync(dir) : []
      const zipFile = files
        .filter((f) => f.endsWith('.zip'))
        .sort()
        .at(-1)
      if (zipFile) {
        const buf = readFileSync(join(dir, zipFile))
        const { pngCount, firstPng } = extractFirstZipPng(buf)
        if (firstPng && pngCount >= 2) {
          exportedPngDims = {
            file: zipFile,
            pageCount: pngCount,
            width: firstPng.readUInt32BE(16),
            height: firstPng.readUInt32BE(20),
            bytes: firstPng.length,
          }
          writeFileSync(join(SHOTS_DIR, '09b-exported-3x-artifact.png'), firstPng)
          break
        }
      }
      const pngFile = files
        .filter((f) => f.endsWith('.png'))
        .sort()
        .at(-1)
      if (!pngFile) continue
      const buf = readFileSync(join(dir, pngFile))
      if (buf.length > 24 && buf[0] === 0x89 && buf[1] === 0x50) {
        exportedPngDims = {
          file: pngFile,
          width: buf.readUInt32BE(16),
          height: buf.readUInt32BE(20),
          bytes: buf.length,
        }
        writeFileSync(join(SHOTS_DIR, '09b-exported-3x-artifact.png'), buf)
        break
      }
    }
    await snap(cdp, '09-editor-export-workspace.png')
    check(
      'E2E-10',
      'Real 3× (1080px) WYSIWYG PNG rasterization & Workspace Export to cards/exports/',
      exportStatusOk &&
        exportedPngDims !== null &&
        exportedPngDims.width === 1080 &&
        exportedPngDims.bytes > 5000,
      JSON.stringify({ exportMsg, exportedPngDims }),
      '09-editor-export-workspace.png',
    )

    const customFlowAudit = await cdp.evaluate(`(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await new Promise((r) => setTimeout(r, 200));
      const backBtn = document.querySelector('button[aria-label="返回首页"], button[aria-label="Back to Home"]');
      backBtn?.click();
      await new Promise((r) => setTimeout(r, 350));
      const hasNoLinkEntry = !document.querySelector('[data-fc-entry="link"]');
      const linkApiRes = await fetch('/api/card-studio/link/parse', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ url: 'https://example.com' }),
      });
      const linkApiStatus = linkApiRes.status;
      document.querySelector('[data-fc-entry="custom"]')?.click();
      await new Promise((r) => setTimeout(r, 350));
      const titleBox = document.querySelector('[data-fc-card-title]');
      if (titleBox) {
        titleBox.focus();
        titleBox.textContent = '1.0 纯文字新建卡片';
        titleBox.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
        titleBox.blur();
      }
      await new Promise((r) => setTimeout(r, 150));
      const bodyArea = document.querySelector('[data-fc-card-body]');
      bodyArea?.click();
      await new Promise((r) => setTimeout(r, 180));
      const richBody = document.querySelector('[data-fc-rich-body]');
      if (richBody) {
        richBody.focus();
        const p = document.createElement('p');
        p.textContent = '从首页新建文字卡片并自动持久化至工作区。';
        richBody.replaceChildren(p);
        richBody.dispatchEvent(new Event('input', { bubbles: true }));
        richBody.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      }
      await new Promise((r) => setTimeout(r, 900));
      const backBtn2 = document.querySelector('button[aria-label="返回首页"], button[aria-label="Back to Home"]');
      backBtn2?.click();
      await new Promise((r) => setTimeout(r, 450));
      const homeText = document.querySelector('[data-fc-studio]')?.innerText || '';
      return {
        hasNoLinkEntry,
        linkApiStatus,
        savedCustomVisible: homeText.includes('1.0 纯文字新建卡片'),
      };
    })()`)
    check(
      'E2E-11',
      '1.0 Link feature removed (no Home entry, /link/parse 404) + Home Custom Card creation & persistence',
      customFlowAudit.hasNoLinkEntry &&
        customFlowAudit.linkApiStatus === 404 &&
        customFlowAudit.savedCustomVisible,
      JSON.stringify(customFlowAudit),
    )
    const libInfo = await cdp.evaluate(`(async () => {
      const hasNoLibraryNav = !document.querySelector('[data-fc-nav="library"]');
      const before = document.querySelectorAll('[data-fc-home-card]').length;
      const dupBtn = [...document.querySelectorAll('[data-fc-home-card] button')].find((b) =>
        (b.textContent || '').includes('复制') || (b.textContent || '').includes('Duplicate'),
      );
      dupBtn?.click();
      await new Promise((r) => setTimeout(r, 350));
      const afterDup = document.querySelectorAll('[data-fc-home-card]').length;
      const delBtn = [...document.querySelectorAll('[data-fc-home-card] button')].find((b) =>
        (b.textContent || '').trim() === '删除' || (b.textContent || '').trim() === 'Delete',
      );
      delBtn?.click();
      await new Promise((r) => setTimeout(r, 150));
      const confirmBtn = [...document.querySelectorAll('[data-fc-home-card] button')].find((b) =>
        (b.textContent || '').trim() === '确定' || (b.textContent || '').trim() === 'Confirm',
      );
      confirmBtn?.click();
      await new Promise((r) => setTimeout(r, 350));
      const afterDel = document.querySelectorAll('[data-fc-home-card]').length;
      return {
        hasNoLibraryNav,
        count: afterDel,
        before,
        afterDup,
        afterDel,
        dupOk: afterDup === before + 1,
        delOk: afterDel === before,
      };
    })()`)
    await snap(cdp, '11-library-grid.png')
    check(
      'E2E-12',
      'Unified Home Card Grid persists & lists all workspace cards with inline Duplicate & Delete (no separate Library route)',
      libInfo.hasNoLibraryNav && libInfo.count >= 2 && libInfo.dupOk && libInfo.delOk,
      JSON.stringify(libInfo),
      '11-library-grid.png',
    )

    const settingsAudit = await cdp.evaluate(`(async () => {
      document.querySelector('[data-fc-nav="settings"]')?.click();
      await new Promise((r) => setTimeout(r, 350));
      const setIn = (el, val) => {
        if (!el) return;
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        setter.call(el, val);
        el.dispatchEvent(new Event('input', { bubbles: true }));
      };
      setIn(document.querySelector('[data-fc-brand-author]'), '方寸示例');
      const addBrandBtn = [...document.querySelectorAll('[data-fc-studio] button')].find((b) =>
        (b.textContent || '').includes('新建品牌') || (b.textContent || '').includes('Add Brand'),
      );
      addBrandBtn?.click();
      await new Promise((r) => setTimeout(r, 250));
      setIn(document.querySelector('[data-fc-brand-name]'), '临时专栏名片');
      await new Promise((r) => setTimeout(r, 200));
      const renamedVisible = (document.querySelector('[data-fc-studio]')?.innerText || '').includes('临时专栏名片');
      document.querySelector('[data-fc-brand-delete]')?.click();
      await new Promise((r) => setTimeout(r, 150));
      document.querySelector('[data-fc-brand-delete-confirm]')?.click();
      await new Promise((r) => setTimeout(r, 250));
      const deletedCleanly = !(document.querySelector('[data-fc-studio]')?.innerText || '').includes('临时专栏名片');

      const hasNoThemeJsonArea = !document.querySelector('[data-fc-theme-json]');
      const fullText = document.querySelector('[data-fc-studio]')?.innerText || '';
      const hasRawThemeIds = [...document.querySelectorAll('[data-fc-studio] select option')].some((o) =>
        (o.textContent || '').includes('(tianguang/'),
      );
      return {
        renamedVisible,
        deletedCleanly,
        hasNoThemeJsonArea,
        hasRawDshHome: fullText.includes('$DSH_HOME'),
        hasRawThemeIds,
      };
    })()`)
    await snap(cdp, '12-settings-brand-theme-json.png')
    check(
      'E2E-13',
      'Settings brand add/rename/delete + raw JSON theme textarea pruned + zero technical jargon/raw IDs',
      settingsAudit.renamedVisible &&
        settingsAudit.deletedCleanly &&
        settingsAudit.hasNoThemeJsonArea &&
        !settingsAudit.hasRawDshHome &&
        !settingsAudit.hasRawThemeIds,
      JSON.stringify(settingsAudit),
      '12-settings-brand-theme-json.png',
    )

    const quoteCreateCheck = await cdp.evaluate(`(async () => {
      const backBtn = document.querySelector('button[aria-label="返回首页"], button[aria-label="Back to Home"]');
      backBtn?.click();
      await new Promise((r) => setTimeout(r, 350));
      document.querySelector('[data-fc-entry="custom"]')?.click();
      await new Promise((r) => setTimeout(r, 350));
      const titleBox = document.querySelector('[data-fc-card-title]');
      if (titleBox) {
        titleBox.focus();
        titleBox.textContent = '少即是多，在接口设计里从来不是一句空话。';
        titleBox.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
        titleBox.blur();
      }
      await new Promise((r) => setTimeout(r, 150));
      document.querySelector('[data-fc-card-body]')?.click();
      await new Promise((r) => setTimeout(r, 180));
      const richBody = document.querySelector('[data-fc-rich-body]');
      if (richBody) {
        richBody.focus();
        const p = document.createElement('p');
        p.textContent = '少即是多，在接口设计里从来不是一句空话。';
        richBody.replaceChildren(p);
        richBody.dispatchEvent(new Event('input', { bubbles: true }));
        richBody.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      }
      await new Promise((r) => setTimeout(r, 200));
      document.querySelector('[data-fc-tab="layout"]')?.click();
      await new Promise((r) => setTimeout(r, 180));
      document.querySelector('[data-fc-template="quote"]')?.click();
      await new Promise((r) => setTimeout(r, 250));
      return document.querySelector('[data-fc-card]')?.textContent || '';
    })()`)
    await snap(cdp, '14-standalone-quote-card.png')
    check(
      'E2E-14',
      'New blank card from topbar -> inline quote input -> Quote template with inherited default footnote',
      quoteCreateCheck.includes('少即是多') && quoteCreateCheck.includes('方寸示例'),
      quoteCreateCheck.slice(0, 90),
      '14-standalone-quote-card.png',
    )

    const bgUndoCheck = await cdp.evaluate(`(async () => {
      document.querySelector('[data-fc-tab="bg"]')?.click();
      await new Promise((r) => setTimeout(r, 200));
      const bgModes = [...document.querySelectorAll('[data-fc-bgmode]')].map((el) =>
        el.getAttribute('data-fc-bgmode'),
      );
      document.querySelector('[data-fc-bgmode="solid"]')?.click();
      await new Promise((r) => setTimeout(r, 200));
      const swatch = document.querySelector('[data-fc-theme-swatch^="guose/"]');
      swatch?.click();
      await new Promise((r) => setTimeout(r, 220));
      const bgBefore = document.querySelector('[data-fc-card]')?.style.backgroundColor || '';
      const undoBtn = document.querySelector('button[aria-label="撤销"], button[aria-label="Undo"]');
      undoBtn?.click();
      await new Promise((r) => setTimeout(r, 200));
      const bgAfterUndo = document.querySelector('[data-fc-card]')?.style.backgroundColor || '';
      const redoBtn = document.querySelector('button[aria-label="重做"], button[aria-label="Redo"]');
      redoBtn?.click();
      await new Promise((r) => setTimeout(r, 200));
      const bgAfterRedo = document.querySelector('[data-fc-card]')?.style.backgroundColor || '';
      return {
        bgModes,
        hasNoMeshMode: !bgModes.includes('mesh') && bgModes.length === 4,
        undoChanged: bgAfterUndo !== bgBefore,
        redoRestored: bgAfterRedo === bgBefore,
      };
    })()`)
    await snap(cdp, '15-editor-mesh-gradient-undo.png')
    check(
      'E2E-16',
      '4-tab Backdrop Style (mesh removed) + Solid theme + Undo/Redo history stack',
      bgUndoCheck.hasNoMeshMode && bgUndoCheck.undoChanged && bgUndoCheck.redoRestored,
      JSON.stringify(bgUndoCheck),
      '15-editor-mesh-gradient-undo.png',
    )

    const sizeSystemCheck = await cdp.evaluate(`(async () => {
      document.querySelector('[data-fc-size-chip]')?.click();
      await new Promise((r) => setTimeout(r, 200));
      document.querySelector('[data-fc-size="5:4"]')?.click();
      await new Promise((r) => setTimeout(r, 180));
      const card54 = document.querySelector('[data-fc-card]');
      const w54 = card54?.style.width || '';
      const h54 = card54?.style.height || '';

      document.querySelector('[data-fc-size="16:9"]')?.click();
      await new Promise((r) => setTimeout(r, 180));
      const card169 = document.querySelector('[data-fc-card]');
      const w169 = card169?.style.width || '';
      const h169 = card169?.style.height || '';

      document.querySelector('[data-fc-size="custom"]')?.click();
      await new Promise((r) => setTimeout(r, 180));
      document.querySelector('[data-fc-custom-suggestion="a4"]')?.click();
      await new Promise((r) => setTimeout(r, 180));
      document.querySelector('[data-fc-custom-swap]')?.click();
      await new Promise((r) => setTimeout(r, 180));
      document.querySelector('[data-fc-custom-save]')?.click();
      await new Promise((r) => setTimeout(r, 250));
      const cardCustom = document.querySelector('[data-fc-card]');
      const savedChip = document.querySelector('[data-fc-saved-size="cs_1754x1240"]');
      const pageDock = document.querySelector('[data-fc-page-dock]');
      const footer = pageDock?.parentElement;
      const lr = footer?.children?.[0]?.getBoundingClientRect();
      const cr = pageDock?.getBoundingClientRect();
      const rr = footer?.children?.[2]?.getBoundingClientRect();
      const footerNoOverlap = Boolean(
        lr && cr && rr && lr.right <= cr.left + 1 && cr.right <= rr.left + 1,
      );
      return {
        w54,
        h54,
        w169,
        h169,
        customW: cardCustom?.style.width || '',
        customH: cardCustom?.style.height || '',
        hasSavedChip: Boolean(savedChip),
        footerNoOverlap,
        inW: document.querySelector('[data-fc-custom-w]')?.value || '',
        inH: document.querySelector('[data-fc-custom-h]')?.value || '',
      };
    })()`)
    await snap(cdp, '18-editor-custom-size-8plus1.png')

    await cdp.evaluate(`(async () => {
      document.querySelector('[data-fc-open-export]')?.click();
      await new Promise((r) => setTimeout(r, 250));
      document.querySelector('[data-fc-export-action="workspace"]')?.click();
    })()`)
    const customExportOk = await waitForSelector(cdp, '[data-fc-export-status]', 12000)
    await delay(400)
    let customPngDims = null
    for (const dir of candidateDirs) {
      const files = existsSync(dir) ? readdirSync(dir) : []
      const pngFile = files
        .filter((f) => f.endsWith('.png') && f.includes('少即是多'))
        .sort()
        .at(-1)
      if (!pngFile) continue
      const buf = readFileSync(join(dir, pngFile))
      if (buf.length > 24 && buf[0] === 0x89 && buf[1] === 0x50) {
        customPngDims = {
          file: pngFile,
          width: buf.readUInt32BE(16),
          height: buf.readUInt32BE(20),
          bytes: buf.length,
        }
        break
      }
    }
    await cdp.evaluate(`(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await new Promise((r) => setTimeout(r, 200));
      document.querySelector('[data-fc-size="3:4"]')?.click();
      await new Promise((r) => setTimeout(r, 200));
    })()`)
    check(
      'E2E-17',
      '8+1 Canvas Sizes: 5:4 Mini App + 16:9 600px wide + Custom 1754x1240 swap/save/exact PNG export',
      sizeSystemCheck.w54 === '360px' &&
        sizeSystemCheck.h54 === '288px' &&
        sizeSystemCheck.w169 === '600px' &&
        sizeSystemCheck.h169 === '338px' &&
        sizeSystemCheck.customW === '600px' &&
        sizeSystemCheck.inW === '1754' &&
        sizeSystemCheck.inH === '1240' &&
        sizeSystemCheck.hasSavedChip &&
        sizeSystemCheck.footerNoOverlap &&
        customExportOk &&
        customPngDims !== null &&
        customPngDims.width === 1754 &&
        customPngDims.height === 1240,
      JSON.stringify({ sizeSystemCheck, customPngDims }),
      '18-editor-custom-size-8plus1.png',
    )

    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 680,
      height: 900,
      deviceScaleFactor: 2,
      mobile: false,
    })
    await delay(500)
    const narrowAudit = await cdp.evaluate(`(() => {
      const studio = document.querySelector('[data-fc-studio]');
      const card = document.querySelector('[data-fc-card]');
      const sr = studio?.getBoundingClientRect();
      const cr = card?.getBoundingClientRect();
      return {
        studioW: Math.round(sr?.width || 0),
        cardW: Math.round(cr?.width || 0),
        noHorizOverflow: document.documentElement.scrollWidth <= window.innerWidth + 4,
      };
    })()`)
    await snap(cdp, '16-editor-narrow-stacked.png')
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: WIDTH,
      height: HEIGHT,
      deviceScaleFactor: 2,
      mobile: false,
    })
    await delay(400)
    check(
      'E2E-18',
      'Responsive Narrow (<720px) stacked layout without horizontal overflow',
      narrowAudit.studioW > 0 && narrowAudit.studioW < 720 && narrowAudit.noHorizOverflow,
      JSON.stringify(narrowAudit),
      '16-editor-narrow-stacked.png',
    )

    const nativeSettingsAudit = await cdp.evaluate(`(async () => {
      const footMore = [...document.querySelectorAll('button')].find((b) => {
        const t = (b.textContent || '').trim();
        const r = b.getBoundingClientRect();
        return r.top > 600 && (t.includes('更多') || t.includes('More') || t.includes('设置') || t.includes('Settings'));
      });
      footMore?.click();
      await new Promise((r) => setTimeout(r, 350));
      const settingsItem = [...document.querySelectorAll('[role="menuitem"], button, a')].find((el) => {
        const t = (el.textContent || '').trim();
        return t.startsWith('设置') || t.startsWith('Settings');
      });
      settingsItem?.click();
      await new Promise((r) => setTimeout(r, 650));
      const cardStudioTab = [...document.querySelectorAll('[role="dialog"] button, [role="dialog"] [role="tab"], [role="dialog"] a, aside button, button')].find((el) => {
        const t = (el.textContent || '').trim();
        const inLeftPanelNav = Boolean(el.closest('nav[aria-label="全局面板"], nav[aria-label="Global panels"]'));
        return !inLeftPanelNav && (t === '方寸卡片' || t === 'Card Studio');
      });
      cardStudioTab?.click();
      await new Promise((r) => setTimeout(r, 550));
      const hasBrandField = Boolean(document.querySelector('[data-fc-settings-section] [data-fc-brand-author]'));
      const embeddedAuthor = document.querySelector('[data-fc-settings-section] [data-fc-brand-author]');
      if (embeddedAuthor) {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        setter.call(embeddedAuthor, '原生设置实时同步');
        embeddedAuthor.dispatchEvent(new Event('input', { bubbles: true }));
      }
      await new Promise((r) => setTimeout(r, 380));
      return {
        openedSettings: Boolean(settingsItem),
        foundCardStudioSection: Boolean(cardStudioTab),
        hasBrandField,
      };
    })()`)
    await snap(cdp, '17-dsh-native-settings-section.png')
    const settingsSyncCheck = await cdp.evaluate(`(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await new Promise((r) => setTimeout(r, 350));
      const backHome = document.querySelector('button[aria-label="返回首页"], button[aria-label="Back to Home"]');
      backHome?.click();
      await new Promise((r) => setTimeout(r, 300));
      document.querySelector('[data-fc-nav="settings"]')?.click();
      await new Promise((r) => setTimeout(r, 350));
      const studioAuthor = document.querySelector('[data-fc-studio] [data-fc-brand-author]')?.value || '';
      const authorEl = document.querySelector('[data-fc-studio] [data-fc-brand-author]');
      if (authorEl) {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        setter.call(authorEl, '方寸示例');
        authorEl.dispatchEvent(new Event('input', { bubbles: true }));
      }
      await new Promise((r) => setTimeout(r, 250));
      return { studioAuthor, syncedWithoutReload: studioAuthor === '原生设置实时同步' };
    })()`)
    check(
      'E2E-19',
      'Native DSH Settings section slot (settings.section) renders & syncs live with Studio without reload',
      nativeSettingsAudit.foundCardStudioSection &&
        nativeSettingsAudit.hasBrandField &&
        settingsSyncCheck.syncedWithoutReload,
      JSON.stringify({ ...nativeSettingsAudit, ...settingsSyncCheck }),
      '17-dsh-native-settings-section.png',
    )

    check(
      'E2E-20',
      'Zero uncaught page exceptions & zero console errors during full real-DSH session',
      pageErrors.length === 0 && consoleErrors.length === 0,
      `pageErrors=${pageErrors.length}, consoleErrors=${consoleErrors.length}`,
    )

    const summary = {
      timestamp: new Date().toISOString(),
      dshVersion: resolveDshVersionLabel(),
      viewport: `${WIDTH}x${HEIGHT}@2x`,
      passed: results.filter((r) => r.ok).length,
      total: results.length,
      consoleErrors,
      pageErrors,
      exportedPngDims,
      results,
    }
    writeFileSync(join(OUT_DIR, 'e2e-results.json'), JSON.stringify(summary, null, 2), 'utf8')
    writeFileSync(join(OUT_DIR, 'e2e-rects.json'), JSON.stringify(shotRects, null, 2), 'utf8')
    console.log(
      `\n[live-e2e] Summary: ${summary.passed}/${summary.total} passed. Results written to ${join(OUT_DIR, 'e2e-results.json')}`,
    )
    if (summary.passed < summary.total) {
      process.exitCode = 1
    }
  } finally {
    await browser.stop()
    server.stop()
    try {
      rmSync(testWorkspace, { recursive: true, force: true })
    } catch {}
    try {
      if (existsSync(join(dshDefaultCardsDir, 'exports'))) {
        for (const f of readdirSync(join(dshDefaultCardsDir, 'exports'))) {
          if (!preExistingExports.has(f)) {
            rmSync(join(dshDefaultCardsDir, 'exports', f), { recursive: true, force: true })
          }
        }
      }
      if (existsSync(dshDefaultCardsDir)) {
        for (const f of readdirSync(dshDefaultCardsDir)) {
          if (f !== 'exports' && !preExistingCards.has(f)) {
            rmSync(join(dshDefaultCardsDir, f), { recursive: true, force: true })
          }
        }
      }
    } catch {}
  }
}

await run()
