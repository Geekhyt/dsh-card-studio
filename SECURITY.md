# 安全策略 / Security Policy

## 支持版本 / Supported Versions

| Version | Supported |
| :--- | :--- |
| `0.1.x` | Yes |

## 安全边界设计（简体中文）

`dsh-card-studio` 在宿主层、共享域与前端渲染层实施多重安全边界，确保本地编辑与卡片导出过程不发生未授权访问、路径穿越或脚本注入：

1. **纯本地存储与零遥测（Local-Only, Zero Telemetry）**：卡片文档、品牌预设、自定义渐变主题、本地图片与自定义字体文件仅保存在用户本机工作区（`<workspace>/cards/`）或 DeepSeek Harness 插件数据目录（`$DSH_HOME/card-studio/`）。JSON 与二进制写入采用临时文件原子替换，并自动维护 `.bak` 备份以防损坏；模式迁移失败时自动回滚。插件不上传卡片内容，也不内置遥测或埋点。
2. **宿主鉴权本地接口与路径边界**：Host 侧 HTTP 路由（`src/host/http-routes.ts`）仅通过 Cordis `webServer` 挂载于 `/api/card-studio` 前缀，强制校验回环套接字地址（`127.0.0.0/8` / `::1`）、严格 `Host` / `Origin` / `Sec-Fetch-Site` 同源或受信任 Electron 协议策略，以及 `connection.requestRejection` 失败关闭鉴权；JSON 请求体上限 `46 MiB` 且带 `15 s` 读取超时。`src/host/store.ts` 与 `src/host/fs-security.ts` 拒绝系统目录与敏感路径段、拦截符号链接与 `..` 遍历、校验图片/字体/导出文件的魔数（单张图片上限 `8 MiB`、字体上限 `24 MiB`、导出文件上限 `32 MiB`），并对二进制响应下发 `Content-Security-Policy: default-src 'none'; sandbox` 与 `X-Content-Type-Options: nosniff`。
3. **零原始 HTML 执行与 XSS 防护**：前端严格运行于 Light DOM，禁用 `attachShadow`、`<iframe>`、`dangerouslySetInnerHTML`、`eval`、`new Function`、`.innerHTML`、`.outerHTML`、`insertAdjacentHTML` 与 `document.write`，由 `scripts/check-invariants.mjs` 与 Biome 规则阻断。Markdown 解析器（`src/shared/markdown.ts`）以结构化 AST 渲染，自动剥离内联原始 HTML、畸形事件属性（如 `<img "" onerror=...>`）与不安全链接协议（仅允许 `http:`、`https:` 与 `mailto:`）。
4. **出站网络边界说明**：插件零打包第三方运行期 npm 依赖。唯一的主动网络请求是按需加载内置 SIL OFL 1.1 开源字体样式表与字体文件（来自 `cdn.jsdelivr.net`、`fonts.googleapis.com` 与 `fonts.gstatic.com`，请求携带 `crossOrigin="anonymous"` 与 `referrerPolicy="no-referrer"`，导出字体内联仅允许白名单前缀）。如需完全离线使用，可在设置中导入本地 TTF、OTF 或 WOFF2 字体。
5. **零运行期第三方依赖**：`lib/index.js`、`lib/client.js` 与 `lib/client.studio.js` 不打包第三方 npm 运行期代码，减少供应链攻击面。

## 报告安全漏洞（简体中文）

请勿在公开 Issue 中披露未修复的安全漏洞。请通过 GitHub 私密安全通告提交报告：

https://github.com/Geekhyt/dsh-card-studio/security/advisories/new

请在报告中附上复现步骤、触发问题的卡片 Markdown 或配置片段、DeepSeek Harness 版本与操作系统信息。我们会在收到报告后尽快核实并推进修复。

## Security Model (English)

`dsh-card-studio` enforces layered boundaries across the Host layer, shared domain, and Light DOM client to prevent unauthorized local access, path traversal, and script injection.

1. **Local-only storage and zero telemetry.** Card documents, brand presets, custom gradient themes, uploaded images, and imported local fonts remain on disk under `<workspace>/cards/` or `$DSH_HOME/card-studio/`. Store writes replace targets atomically through temporary files and maintain `.bak` copies for corruption recovery. Storage-mode migrations roll back automatically if a write fails. The plugin uploads no user content and includes no telemetry.
2. **Authenticated local HTTP boundary and filesystem containment.** Host routes in `src/host/http-routes.ts` register under `/api/card-studio` through Cordis `webServer`. Every request must arrive over a loopback socket (`127.0.0.0/8` or `::1`), pass strict `Host`, `Origin`, and `Sec-Fetch-Site` checks (same-port loopback or trusted Electron protocol), and pass fail-closed `connection.requestRejection` auth. JSON bodies are capped at `46 MiB` with a `15 s` read timeout. `src/host/store.ts` and `src/host/fs-security.ts` block system directories and sensitive dotfiles, reject symlinks and `..` traversal, verify file magic bytes (`8 MiB` max for uploaded images, `24 MiB` max for fonts, `32 MiB` max for saved exports), and serve binary assets with `Content-Security-Policy: default-src 'none'; sandbox` and `X-Content-Type-Options: nosniff`.
3. **No raw HTML execution and XSS protection.** The client runs in Light DOM and blocks `attachShadow`, `<iframe>`, `dangerouslySetInnerHTML`, `eval`, `new Function`, `.innerHTML`, `.outerHTML`, `insertAdjacentHTML`, and `document.write` via `scripts/check-invariants.mjs` and Biome. `src/shared/markdown.ts` parses Markdown into a structured AST, strips raw HTML tags and malformed event attributes, and restricts links to `http:`, `https:`, and `mailto:`.
4. **Outbound network disclosure.** The plugin makes no outbound calls except on-demand requests for built-in SIL OFL 1.1 webfont stylesheets and WOFF2 files from `cdn.jsdelivr.net`, `fonts.googleapis.com`, and `fonts.gstatic.com`. Font stylesheet links set `crossOrigin="anonymous"` and `referrerPolicy="no-referrer"`, and export-time font inlining restricts fetches to an explicit URL prefix allowlist. For offline use, import local TTF, OTF, or WOFF2 fonts in Settings.
5. **Zero bundled third-party runtime dependencies.** `lib/index.js`, `lib/client.js`, and `lib/client.studio.js` bundle no third-party runtime npm packages, keeping the runtime supply-chain footprint minimal.

## Reporting a Vulnerability (English)

Do not disclose unpatched security issues in public GitHub issues. Submit a private security advisory instead:

https://github.com/Geekhyt/dsh-card-studio/security/advisories/new

Include reproduction steps, the triggering card Markdown or settings payload, your DeepSeek Harness version, and your operating system. We will review the report and coordinate a fix.
