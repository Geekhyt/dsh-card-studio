# 方寸卡片 · Card Studio (`dsh-card-studio`)

**简体中文** | [English](./README.en.md) | [详细功能说明](./docs/DETAIL.zh.md) | [繁體中文說明](./docs/DETAIL.zh-TW.md) | [开发与架构文档](https://github.com/Geekhyt/dsh-card-studio/blob/main/docs/DEVELOPMENT.zh-CN.md)

[![CI](https://github.com/Geekhyt/dsh-card-studio/actions/workflows/ci.yml/badge.svg)](https://github.com/Geekhyt/dsh-card-studio/actions/workflows/ci.yml) [![npm version](https://img.shields.io/npm/v/dsh-card-studio.svg)](https://www.npmjs.com/package/dsh-card-studio) [![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE) [![DSH: >= 0.2.2](https://img.shields.io/badge/DeepSeek%20Harness-%3E%3D%200.2.2-4f46e5.svg)](./package.json)

**给文字与长短笔记一个干净克制的本地容器，直接导出可分享的高清排版卡片。**

`dsh-card-studio` 是 DeepSeek Harness 的独立本地卡片排版工作室。它只挂载侧栏面板与原生设置分区，不改动对话流，也不注入 Agent 工具。全部内容留在本地磁盘，零遥测、零强制产品水印。

## 快速开始

**方式一：客户端界面安装（推荐）**

打开 DeepSeek Harness 左侧边栏的 **插件** 页面，点击 **添加插件**，输入 `dsh-card-studio` 并启用，左侧边栏即会出现 **方寸卡片** 入口。

**方式二：命令行安装**

```bash
# 安装（桌面端 Profile）
dsh plugin --profile desktop add dsh-card-studio

# 或安装到 Web Profile
dsh plugin --profile web add dsh-card-studio

# 升级到最新版本
dsh plugin --profile desktop add dsh-card-studio@latest

# 卸载插件
dsh plugin --profile desktop remove dsh-card-studio
```

`--profile desktop` 作用于 DeepSeek Harness 桌面端内置的 CLI 环境；独立命令行宿主请改用 `--profile web`，或直接在桌面端 **插件** 页面操作。

从源码本地体验时，先构建再链接本地目录：

```bash
npm ci
npm run build
dsh plugin --profile desktop add link:.
```

## 界面预览

工作室外壳全部采用 DeepSeek Harness 原生亮暗语义令牌（`--dsw-alias-*`）与已校验的 31 项官方 UI 原语导出，自动跟随宿主深色与浅色模式切换。以下 9 组真实截图覆盖全部 7 大版式、4 个检查器面板、自定义渐变、照片背景图、竖排、多页画廊与本地作品库，并按场景展示**无底栏纯画面 / 仅留日期或页码 / 轻落款 / 完整脚注与二维码**等可自由开关的组合。

### 1. 文章卡片：原地所见即所得编辑与 48 款主题

单击卡片文字即可直接编辑，顶部停靠格式化工具栏（小标题、加粗、斜体、高亮、引用、列表、拆到下一页），支持荧光高亮、引用块与多图网格。右侧 296px 参数栏可在左右两侧停靠或按 `⌘\` 折叠。

| 浅色模式（Light） | 深色模式（Dark） |
| :---: | :---: |
| ![文章卡片与编辑器浅色模式](https://raw.githubusercontent.com/Geekhyt/dsh-card-studio/main/assets/screenshots/hero-editor-light.png) | ![文章卡片与编辑器深色模式](https://raw.githubusercontent.com/Geekhyt/dsh-card-studio/main/assets/screenshots/hero-editor-dark.png) |

### 2. 封面海报：自定义 2–3 色标渐变与自适应对比度

支持自由增减色标（2 至 3 色）、一键反转、0°–355° 滑块与 45° / 90° / 135° / 180° 快捷角度，并可收藏至「我的背景」跨卡片复用。图示采用雾岚青杏三色线性渐变（`#E6F0EC -> #C8DFDA -> #E9DFCE`，120°）配霞鹜文楷大标题，透明底板自动切换高对比温润墨字，同时关闭底部脚注栏呈现 100% 纯净海报画面。

| 浅色模式（Light） | 深色模式（Dark） |
| :---: | :---: |
| ![自定义渐变封面卡片浅色模式](https://raw.githubusercontent.com/Geekhyt/dsh-card-studio/main/assets/screenshots/custom-gradient-light.png) | ![自定义渐变封面卡片深色模式](https://raw.githubusercontent.com/Geekhyt/dsh-card-studio/main/assets/screenshots/custom-gradient-dark.png) |

### 3. 照片背景图：自定义本地图片、柔焦压暗与毛玻璃纸面

在「背景 -> 背景图」上传本地照片作为卡片画布背景，独立调节柔焦模糊（`0–28 px`）与压暗（`20%–75%`），配合磨砂底板、宽松圆角以及隐藏头像与日期的轻量落款，在保留原图光影层次的同时确保前景文字清晰可读。

| 浅色模式（Light） | 深色模式（Dark） |
| :---: | :---: |
| ![照片背景图与毛玻璃卡片浅色模式](https://raw.githubusercontent.com/Geekhyt/dsh-card-studio/main/assets/screenshots/photo-backdrop-light.png) | ![照片背景图与毛玻璃卡片深色模式](https://raw.githubusercontent.com/Geekhyt/dsh-card-studio/main/assets/screenshots/photo-backdrop-dark.png) |

### 4. 16:9 宽屏问答：8 组开源字体与排版参数

内置 8 套 SIL OFL 1.1 免费可商用字体搭配（文楷、宋雅、黑简、得意黑、仿宋、全圆、漫黑、悠哉），支持字号、字距、行高、段距、对齐与分角色字体覆盖。图示为墨色砚台主题配朱雀仿宋的 16:9 宽屏问答卡片，关闭署名栏仅在右下角保留极简日期。

| 浅色模式（Light） | 深色模式（Dark） |
| :---: | :---: |
| ![16:9 问答与文字参数栏浅色模式](https://raw.githubusercontent.com/Geekhyt/dsh-card-studio/main/assets/screenshots/qa-typography-light.png) | ![16:9 问答与文字参数栏深色模式](https://raw.githubusercontent.com/Geekhyt/dsh-card-studio/main/assets/screenshots/qa-typography-dark.png) |

### 5. 宣纸手札：传统竖排与农历日期

开启传统竖排（`vertical-rl`）搭配宣纸纹理、悠哉手写体与中文农历日期；右侧「版式」面板可实时切换画布尺寸、7 大版式与底板密度。

| 浅色模式（Light） | 深色模式（Dark） |
| :---: | :---: |
| ![竖排宣纸手札浅色模式](https://raw.githubusercontent.com/Geekhyt/dsh-card-studio/main/assets/screenshots/vertical-layout-light.png) | ![竖排宣纸手札深色模式](https://raw.githubusercontent.com/Geekhyt/dsh-card-studio/main/assets/screenshots/vertical-layout-dark.png) |

### 6. 蓝晒金句：全维度自定义脚注与矢量二维码

在「脚注」面板可独立调整每张卡片的头像（图片 / 印章 / 表情 / 隐藏）、头像形状（圆形 / 圆角 / 方形）、署名与账号、自定义脚注文案、5 种日期格式以及 ISO/IEC 18004 矢量二维码，并支持一键「设为默认」。

| 浅色模式（Light） | 深色模式（Dark） |
| :---: | :---: |
| ![蓝晒金句与脚注定制浅色模式](https://raw.githubusercontent.com/Geekhyt/dsh-card-studio/main/assets/screenshots/quote-footnote-light.png) | ![蓝晒金句与脚注定制深色模式](https://raw.githubusercontent.com/Geekhyt/dsh-card-studio/main/assets/screenshots/quote-footnote-dark.png) |

### 7. 方格清单：编号步骤与可勾选任务卡片

方格本纸感背景搭配寒蝉全圆体与 `4:5` 比例，将有序列表渲染为编号胶囊，将 `- [x]` / `- [ ]` 任务项渲染为勾选框与已完成删除线；关闭底栏后呈纯清单画面，适合发版清单、读书笔记与行动要点。

| 浅色模式（Light） | 深色模式（Dark） |
| :---: | :---: |
| ![方格清单卡片浅色模式](https://raw.githubusercontent.com/Geekhyt/dsh-card-studio/main/assets/screenshots/checklist-paper-light.png) | ![方格清单卡片深色模式](https://raw.githubusercontent.com/Geekhyt/dsh-card-studio/main/assets/screenshots/checklist-paper-dark.png) |

### 8. 多页长图文：横向平铺画廊与拖拽排序

折叠参数栏后切换至多页画廊视图，一屏平铺预览全部分页（本例关闭署名与日期，仅保留清爽 `1/3`、`2/3`、`3/3` 页码）、拖拽调整页面顺序、增删复制单页，并在顶栏一键导出全部页面或自动打包为 ZIP。

| 浅色模式（Light） | 深色模式（Dark） |
| :---: | :---: |
| ![多页画廊视图浅色模式](https://raw.githubusercontent.com/Geekhyt/dsh-card-studio/main/assets/screenshots/gallery-multipage-light.png) | ![多页画廊视图深色模式](https://raw.githubusercontent.com/Geekhyt/dsh-card-studio/main/assets/screenshots/gallery-multipage-dark.png) |

### 9. 极简本地作品库：7 大版式一屏总览

52px 可拖拽顶栏收拢搜索、设置与「新建卡片」主入口，首屏展示自适应多列卡片网格，涵盖全部 7 种版式（便笺、金句、文章、问答、清单、封面、动态），支持一键复制、删除与关键词检索。

| 浅色模式（Light） | 深色模式（Dark） |
| :---: | :---: |
| ![本地作品库浅色模式](https://raw.githubusercontent.com/Geekhyt/dsh-card-studio/main/assets/screenshots/card-library-light.png) | ![本地作品库深色模式](https://raw.githubusercontent.com/Geekhyt/dsh-card-studio/main/assets/screenshots/card-library-dark.png) |

## 核心特性

- **100% 独立本地容器（零对话侵入）**：仅挂载 `sidebar.panellist`、`main` 与 `settings.section`，对接经宿主校验的 31 项 `@deepseek-ai/dsh-client-ui-primitives` 导出，视觉样式专属于卡片画布。
- **48 款主题、自定义渐变、纯色与背景图**：覆盖天光、霓虹、墨色、国色、纸感 5 大内置系列；支持 2–3 色标自定义线性渐变收藏与删除、十六进制纯色与 6 格最近色历史、本地照片背景（支持模糊与压暗）。
- **7 大版式与富内容排版**：便笺、金句、文章、问答、清单、封面、动态；支持标题、引用、列表、待办清单、6 组荧光高亮色与自定义高亮色、多图网格（列数、比例、填充方式、缩放、拖拽排序与裁剪高度调节）、`---page---` 手动与自动分页、多页横向平铺画廊。
- **8 组开源字体搭配与分角色字体覆盖**：全部内置字体采用 SIL OFL 1.1 开源协议（霞鹜文楷、思源宋体、Inter + 思源黑体、得意黑、朱雀仿宋、寒蝉全圆体、霞鹜漫黑、悠哉字体），支持标题与正文分角色独立选择（10 款内置字体）及本地 TTF / OTF / WOFF2 字体导入。
- **全维度自定义脚注（零强制水印）**：实时编辑每张卡片的头像（本地图片 / 单字印章 / Emoji / 隐藏）、头像形状（圆形 / 圆角 / 方形）、署名、副标题与账号、自定义脚注文案、5 种日期时间格式（含时间、短日期、年月日、农历、关闭）及固定自定义日期、ISO/IEC 18004 矢量二维码与扫码提示语，支持一键「设为默认」与多套名片预设。
- **8+1 画布尺寸与 3× 精确导出**：内置 `3:4`、`1:1`、`9:16`、`16:9`、`auto` 长图、`2.35:1`、`4:5`、`5:4` 及自定义像素（`240–4096 px`，支持横竖互换、锁比例与最多 6 个常用尺寸保存）；支持 PNG / JPG / WebP、1× / 2× / 3×、多页 ZIP 打包下载、剪贴板复制与存入工作区 `cards/exports/`。
- **纯本地可靠持久化**：零遥测、零云端上传；原子写入自带 `.bak` 损坏恢复，支持简体中文、繁体中文与英文三语界面。

## 架构与产物体积

`dsh-card-studio` 零打包第三方运行期 npm 依赖，拆分为三个固定预算产物：

| 产物 | 职责 | 实测体积（原始 / Gzip） | 预算上限（原始 / Gzip） |
| :--- | :--- | :--- | :--- |
| `lib/index.js` | Host 插件（本地存储与鉴权 HTTP 路由） | `67.55 kB` / `25.68 kB` | `256 kB` / `75 kB` |
| `lib/client.js` | 冷启动薄壳（侧栏入口、主视图与设置页懒加载桥） | `7.58 kB` / `3.07 kB` | `90 kB` / `28 kB` |
| `lib/client.studio.js` | 懒加载工作台（作品库、原地编辑器、设置与导出引擎） | `256.02 kB` / `90.11 kB` | `300 kB` / `96 kB` |

通过 `npm run build && npm run check:bundle` 可复现上述体积校验。

## 本地开发与验证门禁

需要 Node.js `^22.18.0 || >=24.11.0`。

```bash
npm ci
npm run format
npm run lint
npm run typecheck
npm run build
npm run check:bundle
npm run check:host-api
npm test
```

在隔离的本地 DeepSeek Harness Web 环境中运行 23 项端到端实测：

```bash
node scripts/dev-env.mjs setup
npm run qa:e2e
```

## 文档、安全与许可

- [详细功能说明（简体中文）](./docs/DETAIL.zh.md) | [繁體中文說明](./docs/DETAIL.zh-TW.md) | [Detailed Guide (English)](./docs/DETAIL.md)
- [开发与架构文档（简体中文）](https://github.com/Geekhyt/dsh-card-studio/blob/main/docs/DEVELOPMENT.zh-CN.md) | [Developer and Architecture Guide (English)](https://github.com/Geekhyt/dsh-card-studio/blob/main/docs/DEVELOPMENT.md) | [架构决策记录（ADR）](https://github.com/Geekhyt/dsh-card-studio/tree/main/docs/adr)
- [贡献指南](https://github.com/Geekhyt/dsh-card-studio/blob/main/CONTRIBUTING.md) | [行为准则](https://github.com/Geekhyt/dsh-card-studio/blob/main/CODE_OF_CONDUCT.md) | [安全策略](https://github.com/Geekhyt/dsh-card-studio/blob/main/SECURITY.md) | [更新日志](https://github.com/Geekhyt/dsh-card-studio/blob/main/CHANGELOG.md)
- 基于 [MIT License](./LICENSE) 开源，开源字体与工具链声明见 [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)。
