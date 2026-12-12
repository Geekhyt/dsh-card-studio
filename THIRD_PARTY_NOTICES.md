# Third-Party Notices

`dsh-card-studio` distributes self-contained Host and Client bundles (`lib/index.js`, `lib/client.js`, and `lib/client.studio.js`) with zero bundled third-party runtime npm packages.

Host and browser integration relies only on Node.js built-ins and modules supplied at runtime by DeepSeek Harness (`@deepseek-ai/cordis`, `react`, `react-dom`, and `@deepseek-ai/dsh-*`). Core utilities in `src/shared/` (ISO/IEC 18004 QR matrix generation, PKZIP STORE archiving with CRC-32, Chinese lunar date formatting via `Intl.DateTimeFormat`, Markdown parsing, HTML sanitization, and auto-pagination) are first-party implementations with no vendored code.

## Runtime Open-Source Webfonts (SIL OFL 1.1)

When rendering cards online or embedding active glyphs into exported images, `src/client/dom-hooks.ts` and `src/client/studio/exporter.ts` load the following 10 open-source font families on demand under the **SIL Open Font License 1.1** (`OFL-1.1`). Users can also import local TTF, OTF, or WOFF2 font files for offline rendering.

| Font family | Distribution source | License | Role in `dsh-card-studio` |
| :--- | :--- | :--- | :--- |
| **LXGW WenKai** (霞鹜文楷) | `lxgw-wenkai-webfont@1.7.0` (jsDelivr) | SIL OFL 1.1 | WenKai pairing (`wenkai`) |
| **Smiley Sans Oblique** (得意黑) | `@chinese-fonts/dyh@3.0.0` (jsDelivr) | SIL OFL 1.1 | Smiley Sans pairing (`deyi`) and role override |
| **Zhuque Fangsong** (朱雀仿宋) | `@chinese-fonts/zqfs@3.0.0` (jsDelivr) | SIL OFL 1.1 | Fangsong pairing (`fangsong`) and role override |
| **Chill Round** (寒蝉全圆体) | `@chinese-fonts/hcqyt@2.0.0` (jsDelivr) | SIL OFL 1.1 | Rounded pairing (`xinzhisong`) and role override |
| **Yozai** (悠哉字体) | `@chinese-fonts/yozai@3.0.0` (jsDelivr) | SIL OFL 1.1 | Handwritten pairing (`kaishu`) and role override |
| **Noto Serif SC** | Google Fonts | SIL OFL 1.1 | Song serif pairing (`songya`) and serif fallback |
| **Noto Sans SC** | Google Fonts | SIL OFL 1.1 | Sans pairing (`heijian`) and sans fallback |
| **LXGW Marker Gothic** (霞鹜漫黑) | Google Fonts | SIL OFL 1.1 | Marker gothic pairing (`xiaowei`) and role override |
| **Inter** | Google Fonts | SIL OFL 1.1 | Latin sans companion and role override |
| **Newsreader** | Google Fonts | SIL OFL 1.1 | Latin serif companion and role override |

The copyright notices and SIL Open Font License 1.1 terms for each font remain with their respective authors and foundries.

## Build and Development Toolchain (Not Bundled at Runtime)

The following open-source packages are used only during local development, linting, typechecking, bundling, and automated testing (`devDependencies`):

| Package(s) | License | Role |
| :--- | :--- | :--- |
| `@biomejs/biome` | MIT OR Apache-2.0 | Code formatting and linting |
| `@deepseek-ai/cordis` | MIT | Plugin framework types and test runtime |
| `@types/node`, `@types/react`, `@types/react-dom` | MIT | TypeScript declarations |
| `happy-dom` | MIT | DOM test environment for Vitest |
| `lightningcss` | MPL-2.0 | Build-time CSS Modules transformation and minification |
| `react`, `react-dom` | MIT | Local unit and DOM testing against React 18 |
| `tsdown` | MIT | Bundle builder for Host and Client chunks |
| `typescript` | Apache-2.0 | Static typechecking and AST invariant checks |
| `vitest` | MIT | Unit and DOM test runner |
