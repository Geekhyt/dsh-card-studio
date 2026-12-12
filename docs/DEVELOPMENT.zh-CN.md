# 开发与技术架构文档（`dsh-card-studio`）

[English](./DEVELOPMENT.md) | **简体中文** | [架构决策记录（ADR）](./adr/README.md) | [返回项目 README](../README.md)

本文档记录 `dsh-card-studio@0.1.0`（方寸卡片）的三分片架构、DeepSeek Harness（DSH）官方插件接口契约、Host HTTP 路由规范、本地原子持久化、仓库目录结构，以及本地调试与自动化验收流程。各项非显而易见的设计取舍记录在 [docs/adr/README.md](./adr/README.md)。

## 1. 三分片架构与依赖边界

`dsh-card-studio` 将宿主持久化（Node.js / Cordis 4）、纯共享领域逻辑（框架无关 TypeScript）与客户端工作台（React 18 / Light DOM）拆分为三个自包含构建产物，零打包第三方运行期 npm 依赖：

```mermaid
flowchart TB
  subgraph HOST["宿主插件 · lib/index.js (Node.js / Cordis 4)"]
    ENTRY["src/index.ts · ctx.inject(['webServer', 'connection'])"]
    HTTP["src/host/http-routes.ts · 回环校验 + Origin 策略 + 宿主鉴权 + 路由分发"]
    STORE["src/host/store.ts + fs-security.ts · 路径边界 + 魔数校验 + 原子替换"]
    DISK["本机磁盘 · <workspace>/cards/ 或 $DSH_HOME/card-studio/ (.bak 恢复)"]
    ENTRY --> HTTP
    HTTP --> STORE
    STORE --> DISK
  end

  subgraph SHELL["冷启动薄壳 · lib/client.js (7.58 kB raw)"]
    CENTRY["src/client/index.ts · 槽位注册 + 会话工作区桥接"]
    SLOTS["DSH 官方槽位 · sidebar.panellist / main / settings.section"]
    LOADER["src/client/chunk-loader.ts · require.async('./client.studio.js')"]
    STYLE["src/client/style-lifecycle.ts · 可逆 style[data-plugin] 样式表管理"]
    CENTRY --> SLOTS
    CENTRY --> STYLE
    SLOTS -->|"首次打开面板或设置"| LOADER
  end

  subgraph STUDIO["懒加载工作台 · lib/client.studio.js (256.02 kB raw)"]
    APP["StudioApp · HomeView / EditorView / EditorInspector / SettingsView"]
    HOOKS["src/client/dom-hooks.ts · 唯一 useEffect / ResizeObserver / DOM 边界"]
    SHARED["src/shared/* · schema / themes / fonts / markdown / paginator / qrcode / zip"]
    RENDER["CardRenderer.tsx · 单一 Light DOM 渲染器 (舞台 + 画廊 + 离屏导出)"]
    EXPORT["exporter.ts · SVG foreignObject + 字体/图片内联 -> Canvas PNG/JPG/WebP/ZIP"]
    API["src/client/api-client.ts · 同源 fetch('/api/card-studio/*')"]
    APP --> HOOKS
    APP --> SHARED
    APP --> RENDER
    RENDER --> EXPORT
    APP --> API
  end

  LOADER --> APP
  API -->|"鉴权回环 HTTP"| HTTP
```

| 产物 | 入口文件 | 职责 | 实测体积（原始 / Gzip） | 预算上限（原始 / Gzip） |
| :--- | :--- | :--- | :--- | :--- |
| `lib/index.js` | `src/index.ts` | Cordis 4 Host 插件、本地原子存储（`src/host/store.ts`）与鉴权 HTTP 路由（`src/host/http-routes.ts`） | `67.55 kB` / `25.68 kB` | `256 kB` / `75 kB` |
| `lib/client.js` | `src/client/index.ts` | 冷启动薄壳：注册 `sidebar.panellist`、`main`、`settings.section` 三个槽位并按需加载工作台分片 | `7.58 kB` / `3.07 kB` | `90 kB` / `28 kB` |
| `lib/client.studio.js` | `src/client/chunks/studio-chunk.ts` | 懒加载工作台：作品库、原地编辑器、参数栏、设置页、渲染器与 PNG/JPG/WebP/ZIP 导出引擎 | `256.02 kB` / `90.11 kB` | `300 kB` / `96 kB` |

执行 `npm run build && npm run check:bundle` 可复现上述构建与体积校验。

自动化边界约束（由 `scripts/check-invariants.mjs`、`biome.json` 与 `build/preset.ts` 拦截）：

- 冷启动薄壳模块（`src/client/index.ts`、`chunk-loader.ts`、`locale.ts`、`theme.ts`、`studio-bus.ts`、`style-lifecycle.ts`、`notify.ts`、`i18n.ts` 与 `src/client/shell/*`）禁止导入 `src/client/studio/*`、`src/client/api-client.ts` 或 `zod`。
- `src/shared/` 保持纯函数与零框架依赖（禁止导入 `react`、`react-dom` 或引用 `window.`、`document.`、`localStorage`）。
- `useEffect` 与 `useLayoutEffect` 仅允许出现在 `src/client/dom-hooks.ts`。
- React 与 DSH 客户端模块通过 `build/web-platform.ts` 声明为外部模块，运行期产物不打包第三方 npm 依赖。

## 2. DeepSeek Harness 官方扩展位与主题契约

- **UI 槽位：** `sidebar.panellist`（左侧导航入口）、`main`（主工作台视图）与 `settings.section`（原生设置页实时同步区块）。
- **注入客户端模块（`package.json` `dsh.client.inject`）：** `@deepseek-ai/dsh-api-session-controller`、`@deepseek-ai/dsh-client-ui-slots`、`@deepseek-ai/dsh-client-ui-primitives`、`@deepseek-ai/dsh-client-ui-layout`。
- **宿主外部平台模块（`build/web-platform.ts`）：** `react`、`react/jsx-runtime`、`react-dom`、`react-dom/client`、`@deepseek-ai/cordis`、`@deepseek-ai/dsh-client-ui-slots`、`@deepseek-ai/dsh-client-ui-primitives`。
- **Light DOM、安全汇点与 `@container` 布局：** 禁止 `attachShadow`、`<iframe>`、`dangerouslySetInnerHTML`、`eval`、`new Function`、`.innerHTML`、`.outerHTML`、`insertAdjacentHTML`、`document.write` 与 `react-aria-components`。`src/client/**/*.css` 禁止使用视口宽度媒体查询（`@media (max-width/min-width)`），统一在 `.root`、`.stagePane` 与 `.inspectorPane` 上通过 `container-type: inline-size` 与 `@container` 适配。
- **双主题同步：** 工作室外壳复用 `--dsw-alias-*`、`--dsw-radius-*` 与 `--dsh-font-family-*` 语义令牌，并在 `.root`、`.modalBody` 与 `.shellStateBox` 上同步切换 `color-scheme: light` / `dark`。

## 3. Host HTTP 路由契约

`src/index.ts` 通过 Cordis `webServer` 注册前缀路由 `/api/card-studio`，交由 `src/host/http-routes.ts` 的 `createCardHttpHandler` 处理。

所有请求进入具体路由前必须依次通过三道校验：

1. **回环套接字校验：** `req.socket.remoteAddress` 必须为 `127.0.0.0/8`、`::ffff:127.0.0.0/8` 或 `::1`，否则返回 `403 Loopback access only`。
2. **Host、Origin 与 Fetch Metadata 校验：** `Host` 必须匹配严格回环主机（`127.0.0.1`、`localhost` 或 `[::1]`，可选端口）；`Sec-Fetch-Site` 不得为 `cross-site`；`Origin` 必须为空（配合空、`same-origin` 或 `none` 的 `Sec-Fetch-Site`）、`null`（配合 `same-origin` 或 `none`）、受信任 Electron 协议（`dsh-app:`、`dsh:`、`app:`）或同端口 HTTP/HTTPS 回环源，否则返回 `403 Origin not allowed`。
3. **Cordis 连接鉴权：** 调用 `connection.requestRejection(req)` 执行失败关闭（fail-closed）鉴权；缺少 `connection` 服务返回 `401 Unauthorized`，显式拒绝时返回 `401` 或 `403`。

请求与响应通用约束：

- JSON 请求体上限 `46 MiB`（`46 * 1024 * 1024` 字节，超限返回 `413 BODY_TOO_LARGE`），读取超时 `15 s`（返回 `408 BODY_TIMEOUT`）。
- JSON 响应固定携带 `Cache-Control: no-store` 与 `X-Content-Type-Options: nosniff`。
- 二进制响应固定携带 `ETag`（命中 `If-None-Match` 返回 `304 Not Modified`）、`Cache-Control: private, max-age=3600`、`X-Content-Type-Options: nosniff` 与 `Content-Security-Policy: default-src 'none'; sandbox`。
- 错误状态码映射：`400`（`BAD_JSON`、`INVALID_EXPORT_BUFFER`、`INVALID_PAGE_INDEX`、`UNSUPPORTED_FONT_FORMAT`、`INVALID_FONT_SIZE`、`INVALID_FONT_DATA`）、`403`（`INVALID_WORKSPACE`、`READ_ONLY_WORKSPACE`、`INVALID_PATH`、`ACCESS_DENIED`）、`408`（`BODY_TIMEOUT`）、`409`（`MIGRATION_FAILED`）、`413`（`BODY_TOO_LARGE`）、`500`（未预期服务端异常）。

| 方法 | 路径 | 工作区参数处理 | 载荷上限与校验 | 响应结构 |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/card-studio/health` | 可选 `?workspace=<absPath>` | 无请求体 | `{ ok, readOnly, workspace }` |
| `GET` | `/api/card-studio/cards` | 可选 `?workspace=<absPath>`、`?q=`、`?kind=` | 无请求体；返回经迁移规范化且按 `updatedAt` 降序排列的卡片 | `{ ok, cards, readOnly }` |
| `POST` | `/api/card-studio/cards` | 优先 `body.workspaceDir`，回退 `?workspace=` | JSON `<= 46 MiB`；接受 `{ card, workspaceDir? }` 或裸卡片对象；经 `migrateCardDocument` 校验 | `{ ok, card, path, relativePath, persisted, readOnly }` |
| `DELETE` | `/api/card-studio/cards` | 可选 `?workspace=<absPath>`；必填 `?id=<cardId>` | 无请求体；缺少 `id` 返回 `400` | `{ ok, deleted }` |
| `POST` | `/api/card-studio/cards/duplicate` | 优先 `body.workspaceDir`，回退 `?workspace=` | JSON `{ id, workspaceDir?, locale? }`；源卡片不存在返回 `404` | `{ ok, card, path, relativePath, persisted, readOnly }` |
| `POST` | `/api/card-studio/assets` | 优先 `body.workspaceDir`，回退 `?workspace=` | JSON `{ dataUrl, workspaceDir? }`；仅允许 `png/jpeg/webp/gif` 魔数一致位图，解码后 `<= 8 MiB` | `{ ok, hash, fileName, urlPath }` |
| `GET` | `/api/card-studio/assets/:fileName` | 可选 `?workspace=<absPath>`（先查工作区再查全局） | 文件名必须匹配 `/^[a-zA-Z0-9_-]+\.(png\|jpe?g\|webp\|gif)$/i`；拒绝符号链接 | `200` 沙箱二进制或 `304`（`ETag`） |
| `POST` | `/api/card-studio/export` | 优先 `body.workspaceDir`，回退 `?workspace=` | JSON `{ title, pageIndex?, ext, base64Data, workspaceDir?, locale? }`；`ext` 限 `png\|jpg\|webp\|zip`，`pageIndex >= 0`，解码后 `<= 32 MiB` 且校验魔数 | `{ ok, path, relativePath, bytes }` |
| `GET` | `/api/card-studio/settings` | 可选 `?workspace=<absPath>`（用于检测 `readOnly`） | 读取全局 `$DSH_HOME/card-studio/settings.json` | `{ ok, settings, readOnly }` |
| `POST` | `/api/card-studio/settings` | 开启 `migrateCards: true` 时使用 `body.workspaceDir` 或 `?workspace=` | JSON `{ settings, migrateCards?, workspaceDir? }` 或裸设置对象；迁移失败自动回滚并返回 `409` | `{ ok, settings }` |
| `GET` | `/api/card-studio/themes` | 仅全局目录 | 读取校验后的 `$DSH_HOME/card-studio/themes.json` | `{ ok, themes }` |
| `POST` | `/api/card-studio/themes` | 仅全局目录 | JSON `{ theme }` 或裸主题对象；经 `validateThemeJson` 校验并拒绝覆盖内置主题 ID（`400`） | `{ ok, theme, themes }` |
| `DELETE` | `/api/card-studio/themes` | 仅全局目录；查询参数 `?id=<themeId>` | 无请求体 | `{ ok, themes }` |
| `GET` | `/api/card-studio/fonts` | 仅全局目录 | 带 stat 缓存读取 `$DSH_HOME/card-studio/fonts/index.json` | `{ ok, fonts, totalBytes }` |
| `POST` | `/api/card-studio/fonts` | 仅全局目录 | JSON `{ family, fileName, base64Data }`；仅允许 `.ttf/.otf/.woff2`，解码后 `<= 24 MiB`，校验 `wOF2`/SFNT/`OTTO` 魔数 | `{ ok, font, fonts, totalBytes }` |
| `DELETE` | `/api/card-studio/fonts` | 仅全局目录；`?id=<fontId>` 或 `?id=__all__` | 无请求体 | `{ ok, fonts, totalBytes }` |
| `GET` | `/api/card-studio/fonts/:fileName` | 仅全局目录 | 文件名必须匹配 `/^[a-zA-Z0-9_-]+\.(ttf\|otf\|woff2)$/i`；拒绝符号链接 | `200` 沙箱二进制或 `304`（`ETag`） |

## 4. 共享领域、渲染管线与本地持久化

- **共享领域（`src/shared/`）：** 文档与设置规范化（`schema.ts`）、48 套内置主题与最暗色标对比度计算（`themes.ts`，与 `themes/catalog.json` 保持单测锁定一致）、8 组 SIL OFL 1.1 开源字体与 10 款分角色字体栈（`fonts.ts`）、剥离原始 HTML 的 AST Markdown 解析器（`markdown.ts`）、横排与 `vertical-rl` 分页引擎（`paginator.ts`）、多图布局算法（`image-layout.ts`）、农历日期格式化（`lunar.ts`）、零依赖 ISO/IEC 18004 二维码编码器（`qrcode.ts`）以及 PKZIP STORE 打包器（`zip.ts`）。
- **单一 Light DOM 渲染器与导出：** 舞台预览、多页画廊、作品库缩略图与离屏导出节点（`[data-fc-offscreen-stage]`）统一复用 `CardRenderer.tsx`。`exporter.ts` 克隆真实渲染节点、内联同源 `/api/card-studio/assets/*` 图片及仅命中当前字符码点的 WOFF2/TTF/OTF 字体规则，封装为 `<svg><foreignObject>` 后在 `<canvas>` 上光栅化（单边上限 `16,384 px`、总像素上限 `48M`），输出 PNG、JPG、WebP 或多页 ZIP。
- **原子本地存储（`src/host/store.ts` 与 `src/host/fs-security.ts`）：** 支持工作区（`<workspace>/cards/`）与全局（`$DSH_HOME/card-studio/cards/`）双模式及失败自动回滚迁移；屏蔽 POSIX 与 Windows 系统目录及敏感隐藏目录；通过 `assertWithinRoot` 拦截符号链接与 `..` 穿越；采用临时文件 `renameSync` 原子替换与 `.bak` 损坏恢复，只读工作区下自动降级为内存保存。

## 5. 核心仓库目录结构

| 路径 | 职责 |
| :--- | :--- |
| `src/index.ts` | Cordis 4 Host 插件入口，注册 `/api/card-studio` 前缀路由并挂载失败关闭 `connection` 鉴权 |
| `src/host/` | `store.ts`（卡片/设置/主题/字体/导出持久化）、`http-routes.ts`（回环 HTTP 路由器）、`fs-security.ts`（路径隔离、符号链接拒绝、魔数校验、原子写入与迁移回滚） |
| `src/shared/` | 框架无关共享领域模块：`constants.ts`、`schema.ts`、`themes.ts`、`fonts.ts`、`templates.ts`、`markdown.ts`、`paginator.ts`、`image-layout.ts`、`lunar.ts`、`qrcode.ts`、`zip.ts`、`i18n.ts`、`shell-meta.ts` |
| `src/client/index.ts` | 冷启动客户端入口，注册 `sidebar.panellist`、`main`、`settings.section` 槽位并订阅活动会话 `workingDirectory` |
| `src/client/dom-hooks.ts` | 唯一允许使用 `useEffect` / `useLayoutEffect` 的模块（ResizeObserver、可中止加载、防抖保存、快捷键/粘贴监听、字体预热、contenteditable 同步） |
| `src/client/style-lifecycle.ts` | 可逆 `style[data-plugin="dsh-card-studio"]` 样式表注册与卸载管理 |
| `src/client/shell/` | 冷启动壳层组件（`BrandIcon.tsx`、`LazyStudioMain.tsx`、`LazySettingsSection.tsx`、`Shell.module.css`）及薄壳模块（`chunk-loader.ts`、`locale.ts`、`theme.ts`、`studio-bus.ts`、`notify.ts`、`i18n.ts`） |
| `src/client/studio/` | 懒加载工作台源码（`StudioApp.tsx`、`HomeView.tsx`、`EditorView.tsx`、`EditorInspector.tsx`、`EditorExportModal.tsx`、`SettingsView.tsx`、`CardRenderer.tsx`、`exporter.ts`、`rich-editor.ts`、`font-loader.ts`、`image-upload.ts`、`ui-kit.tsx`、`Studio.module.css` 及 `card/`、`editor/`、`inspector/`、`styles/`），经 `src/client/chunks/studio-chunk.ts` 导出并通过 `src/client/api-client.ts` 与 Host 通信 |
| `build/` | `preset.ts`（三目标 `tsdown` 构建、LightningCSS 短类名压缩、分片包装与体积门禁）与 `web-platform.ts`（宿主外部平台模块清单） |
| `scripts/` | 工程门禁脚本（`check-no-comments.mjs`、`check-invariants.mjs`、`check-bundle-budget.mjs`、`check-host-api.mjs`）、隔离调试宿主（`dev-env.mjs`、`mock-llm.mjs`、`mock-overlay.yml`）与 23 项 Chrome CDP 端到端验收脚本（`qa-e2e-bot.mjs`） |
| `locale/` | 4 份 DSH 清单语言文件（`zh-CN.json`、`zh-TW.json`、`zh.json`、`en.json`） |
| `themes/` | 随包发布的主题目录（`catalog.json`，单测锁定与 `src/shared/themes.ts` 一致） |
| `docs/adr/` | 架构决策记录（`README.md`、`ADR-0001` 至 `ADR-0004`） |
| `AGENTS.md` | 工程规则与自动门禁矩阵、`@container` 布局契约、5 点视觉几何审计与 `.agents/skills/` 清单 |

## 6. 本地调试环境、E2E 验收与验证门禁

需要 Node.js `^22.18.0 || >=24.11.0`（推荐 `26.x`）。

| 门禁命令 | 检查内容 |
| :--- | :--- |
| `npm run format` / `npx biome check .` | Biome 格式化写入（`--write`）与只读格式/规则检查（2 空格、100 列宽、单引号、无分号） |
| `npm run lint` | `biome check .` + `check:comments`（代码与 CSS 零注释门禁）+ `check:invariants`（分片边界、零 `useEffect`、Light DOM 与安全汇点、`@container` CSS 规则、Studio UI Kit、语言键对齐） |
| `npm run typecheck` | 严格 `tsc --noEmit` 与零显式 `any` |
| `npm run build && npm run check:bundle` | `tsdown` 三产物构建与 `.bundle-budget.json` 原始 / Gzip 体积门禁 |
| `npm run check:host-api` | 对照本机 `DeepSeek Harness` `app.asar` 核验 4 个客户端注入模块、5 个平台模块、3 个槽位、31 项原语与全部 `--dsw-*` CSS 令牌（未安装时自动跳过，传 `--strict` 强制失败） |
| `npm test` | Vitest Node 与 Happy DOM 套件（12 个测试文件，共 230 项测试） |
| `npm pack --dry-run --ignore-scripts` | 验证 npm 发布包精确包含 19 个预期文件 |

### 隔离 DeepSeek Harness Web 调试环境与实时 E2E

使用 `scripts/dev-env.mjs` 可在独立 `.dsh-dev` 目录（隔离 `DSH_HOME`）内调试本地构建，不改动个人桌面端配置：

```bash
# 1. 构建并将当前仓库链接至隔离 .dsh-dev 的 Web Profile
npm run build
node scripts/dev-env.mjs setup

# 2. 启动隔离 DSH Web 宿主（http://127.0.0.1:18995）与本地 Mock LLM（127.0.0.1:18996）
node scripts/dev-env.mjs serve
```

如需自定义端口或工作目录，可设置环境变量 `DSH_DEV_PORT`、`MOCK_LLM_PORT`、`DSH_DEV_CWD` 或 `DSH_BIN`。

运行 23 项无头 Chrome CDP 真实宿主端到端验收：

```bash
npm run qa:e2e
```

`scripts/qa-e2e-bot.mjs` 会自动拉起临时工作区与独立端口上的 DSH Web 实例，检查浅色、深色与窄屏视口下的布局几何、真实文件导出与原生 `settings.section` 实时同步，并将 `e2e-results.json`、`e2e-rects.json` 及截图写入 `reports/live-qa/`（可通过 `--out-dir=<path>` 指定输出目录）。

各项架构决策的详细背景与取舍见 [docs/adr/README.md](./adr/README.md)。
