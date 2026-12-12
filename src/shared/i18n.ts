import {
  buildStringTable,
  normalizeLocale,
  SHELL_STRING_TABLE,
  type UiLocale,
} from './shell-meta.ts'

export { normalizeLocale, type UiLocale }

export interface CardStudioMessages {
  readonly appName: string
  readonly panelLabel: string
  readonly exportPages: (n: number) => string
  readonly backHome: string
  readonly backEditor: string
  readonly newCard: string
  readonly recentCards: string
  readonly recentCardsEmpty: string
  readonly noMatchingCards: string
  readonly clearSearch: string
  readonly settingsTitle: string
  readonly searchPlaceholder: string
  readonly duplicateCard: string
  readonly deleteCard: string
  readonly cancel: string
  readonly confirm: string
  readonly autoSaved: string
  readonly saving: string
  readonly readOnlyBanner: string
  readonly saveErrorBanner: string
  readonly actionFailed: string
  readonly fmtHeading: string
  readonly fmtBold: string
  readonly fmtItalic: string
  readonly fmtHighlight: string
  readonly fmtList: string
  readonly fmtQuote: string
  readonly fmtPageBreak: string
  readonly fmtHeadingTip: string
  readonly fmtBoldTip: string
  readonly fmtItalicTip: string
  readonly fmtHighlightTip: string
  readonly fmtListTip: string
  readonly fmtQuoteTip: string
  readonly fmtPageBreakTip: string
  readonly fmtPageBreakMarker: string
  readonly tsOffLabel: string
  readonly tsTimeDateLabel: string
  readonly tsDateLabel: string
  readonly tsLocaleDateLabel: string
  readonly tsLunarLabel: string
  readonly tsLockLabel: string
  readonly tsCustomPlaceholder: string
  readonly undo: string
  readonly redo: string
  readonly contentPlaceholder: string
  readonly titlePlaceholder: string
  readonly tabLayout: string
  readonly tabBg: string
  readonly tabText: string
  readonly tabElements: string
  readonly bgStyleSectionTitle: string
  readonly surfaceSpacingSectionTitle: string
  readonly typographySectionTitle: string
  readonly alignLabel: string
  readonly directionLabel: string
  readonly highlightColorLabel: string
  readonly highlightCustomLabel: string
  readonly elElementsSectionTitle: string
  readonly footnoteSectionTitle: string
  readonly footnoteSaveDefault: string
  readonly footnoteSavedToast: string
  readonly footnoteAvatarLabel: string
  readonly footnoteAvatarPhoto: string
  readonly footnoteAvatarText: string
  readonly footnoteAvatarEmoji: string
  readonly footnoteAvatarNone: string
  readonly footnoteShapeLabel: string
  readonly footnoteShapeCircle: string
  readonly footnoteShapeRounded: string
  readonly footnoteShapeSquare: string
  readonly footnoteUploadAvatar: string
  readonly footnoteAuthorPlaceholder: string
  readonly footnoteHandlePlaceholder: string
  readonly footnoteTextLabel: string
  readonly footnoteTextPlaceholder: string
  readonly footnoteQrLabel: string
  readonly footnoteQrLabelPlaceholder: string
  readonly multiPageGridCount: (n: number) => string
  readonly singlePageViewBtn: string
  readonly prevPage: string
  readonly nextPage: string
  readonly pageNth: (n: number) => string
  readonly totalPagesBadge: (n: number) => string
  readonly addPage: string
  readonly addPageTip: string
  readonly duplicatePage: string
  readonly deletePage: string
  readonly pageDeletedToast: (n: number) => string
  readonly pageDuplicatedToast: (n: number) => string
  readonly pageSplitToast: (n: number) => string
  readonly addPageTitleBtn: string
  readonly pageTitlePlaceholder: string
  readonly pageImagesLabel: (n: number) => string
  readonly homePageCount: (n: number) => string
  readonly zoomFitLabel: string
  readonly zoomOutLabel: string
  readonly zoomInLabel: string
  readonly panelCollapse: string
  readonly panelExpand: string
  readonly panelDockLeft: string
  readonly panelDockRight: string
  readonly sizeLabel: string
  readonly sizeCoreGroup: string
  readonly sizeSocialGroup: string
  readonly sizeCustomLabel: string
  readonly customWidthLabel: string
  readonly customHeightLabel: string
  readonly customSwap: string
  readonly customRatioLock: string
  readonly customRatioLocked: string
  readonly customSaveBtn: string
  readonly customSuggestionsLabel: string
  readonly customSavedLabel: string
  readonly customRangeHint: string
  readonly templateLabel: string
  readonly surfaceLabel: string
  readonly surfaceFrosted: string
  readonly surfaceSolid: string
  readonly surfaceNone: string
  readonly paddingLabel: string
  readonly radiusLabel: string
  readonly densityCompact: string
  readonly densityMedium: string
  readonly densitySpacious: string
  readonly overflowSplitBtn: string
  readonly overflowClipHint: string
  readonly overflowClipHintSplit: string
  readonly bgGrad: string
  readonly bgSolid: string
  readonly bgPaper: string
  readonly bgImage: string
  readonly clearBgImage: string
  readonly seriesTianguang: string
  readonly seriesNihong: string
  readonly seriesMose: string
  readonly seriesGuose: string
  readonly seriesZhigan: string
  readonly seriesCustom: string
  readonly customHexLabel: string
  readonly recentColorsLabel: string
  readonly customGradLabel: string
  readonly gradAddMidStop: string
  readonly gradDelMidStop: string
  readonly gradReverse: string
  readonly gradAngleLabel: string
  readonly gradSaveBtn: string
  readonly gradSavedBadge: string
  readonly imageBgUpload: string
  readonly imageBlur: string
  readonly imageDim: string
  readonly fontPairLabel: string
  readonly manageFonts: string
  readonly roleOverrideToggle: string
  readonly roleFontTitle: string
  readonly roleFontBody: string
  readonly roleFontFollow: string
  readonly localFontBadge: string
  readonly fontSizeLabel: string
  readonly letterSpacingLabel: string
  readonly lineHeightLabel: string
  readonly paragraphSpacingLabel: string
  readonly alignLeft: string
  readonly alignCenter: string
  readonly alignRight: string
  readonly alignJustify: string
  readonly dirHorizontal: string
  readonly dirVertical: string
  readonly resetTextBtn: string
  readonly sliderDblClickReset: string
  readonly elTitle: string
  readonly elSignature: string
  readonly elTimestamp: string
  readonly elPageNumber: string
  readonly elQrCode: string
  readonly elImages: string
  readonly elImagesAdd: string
  readonly imgSkippedToast: string
  readonly imgInvalidNotice: string
  readonly imgDropTop: string
  readonly imgDropBottom: string
  readonly imgPosLabel: string
  readonly imgPosTop: string
  readonly imgPosBottom: string
  readonly imgAspectLabel: string
  readonly imgAspectAuto: string
  readonly imgFitLabel: string
  readonly imgFitCover: string
  readonly imgFitContain: string
  readonly imgColsLabel: string
  readonly imgColsAuto: string
  readonly imgScaleLabel: string
  readonly imgGapLabel: string
  readonly imgRadiusLabel: string
  readonly imgMoveTop: string
  readonly imgMoveBottom: string
  readonly imgResetSize: string
  readonly imgPanHint: string
  readonly fontLicenseNote: string
  readonly exportTitle: (n: number) => string
  readonly exportScopeLabel: string
  readonly exportScopeAll: (n: number) => string
  readonly exportScopeCurrent: (p: number) => string
  readonly exportFormatLabel: string
  readonly exportScaleLabel: string
  readonly exportScaleUnit: (s: number) => string
  readonly exportExactPxBadge: (w: number, h: number) => string
  readonly exportOutputPx: (w: number, h: string, fmt: string) => string
  readonly exportDownload: string
  readonly exportDownloadZip: string
  readonly exportCopy: string
  readonly exportCopiedShort: string
  readonly exportWorkspace: string
  readonly exportProgress: string
  readonly exportRetry: string
  readonly exportRetry1x: string
  readonly exportDoneDownload: string
  readonly exportDoneCopy: string
  readonly exportDoneCopyMulti: (page: number) => string
  readonly exportCopyBlocked: string
  readonly exportDoneWorkspace: (path: string) => string
  readonly exportCopyPath: string
  readonly exportPathCopied: string
  readonly exportPathCopyFailed: string
  readonly qrScanDefault: string
  readonly qrTooLong: string
  readonly settingsLanguage: string
  readonly settingsLanguageAuto: string
  readonly settingsDefaults: string
  readonly settingsBrandTitle: string
  readonly settingsBrandName: string
  readonly settingsBrandDelete: string
  readonly settingsBrandAuthor: string
  readonly settingsBrandHandle: string
  readonly settingsBrandSeal: string
  readonly settingsBrandAccent: string
  readonly settingsBrandAdd: string
  readonly settingsBrandDefaultName: (n: number) => string
  readonly settingsStorageTitle: string
  readonly settingsStorageWorkspace: string
  readonly settingsStorageGlobal: string
  readonly settingsStorageMigratePrompt: string
  readonly settingsStorageMigrateBtn: string
  readonly settingsStorageSwitchOnlyBtn: string
  readonly settingsCustomThemesTitle: string
  readonly settingsFontsTitle: string
  readonly settingsFontImport: string
  readonly settingsFontImported: (family: string) => string
  readonly settingsFontClear: string
  readonly errUnsupportedFontFormat: string
  readonly errInvalidFontSize: string
  readonly errInvalidFontData: string
  readonly errReadOnlyWorkspace: string
  readonly loadingStudio: string
  readonly loadFailed: string
  readonly retry: string
  readonly qaQ: string
  readonly qaA: string
  readonly autoHeight: string
  readonly untitledCard: string
  readonly customFontFallback: string
  readonly qrCodeAriaLabel: string
  readonly inspectorTabsLabel: string
  readonly defaultBrandName: string
  readonly defaultBrandAuthor: string
  readonly defaultBrandHandle: string
  readonly defaultBrandAvatarText: string
}

type PluralFormatters = Pick<CardStudioMessages, 'exportPages' | 'exportTitle'>

const S2T_PHRASES =
  '剪贴板=剪貼簿|自定义=自訂|默认=預設|当前=目前|只读=唯讀|支持=支援|本地=本機|正文=內文|文件=檔案|保存=儲存|存储=儲存|重置=重設|添加=新增|居中=置中|脚注=腳註|撤销=復原|搜索=搜尋|恢复=恢復|粘贴=貼上|内置=內建|字号=字級|字节=位元組|渐变=漸層|全局=全域|界面=介面|文本=文字|配图=插圖|引用块=引用區塊|格式不匹配=格式不符|匹配=符合|关键词=關鍵字|标注=標註|光标=游標|磁盘=磁碟|内存=記憶體|改动=修改|窗口=視窗|缩略图=縮圖|分别=分別|保留在=保留於|处把后=處將後|可调顺序=可調整順序|松开=放開|宽松=寬鬆|导出=匯出|导入=匯入'
    .split('|')
    .map((pair) => pair.split('=') as [string, string])

const S2T_PAIRS =
  '页頁开開设設与與标標题題复複制製为為删刪动動仅僅内內体體换換单單输輸选選码碼图圖圆圓宽寬显顯载載区區预預锁鎖铺鋪确確导導边邊随隨国國称稱点點满滿传傳间間时時纯純侧側号號账帳项項头頭试試写寫数數画畫击擊参參适適编編辑輯没沒张張败敗请請录錄状狀扫掃语語应應纸紙维維迁遷还還荧螢笔筆于於记記么麼风風对對齐齊书書颜顏来來场場浓濃纹紋并並属屬无無读讀双雙关關调調顺順拽曳构構农農历曆隐隱缩縮紧緊凑湊压壓两兩横橫范範围圍达達费費笺箋备備问問长長过過将將断斷竖豎线線处處权權说說红紅众眾电電亲親鹜鶩绿綠蓝藍报報转轉简簡轻輕灵靈温溫润潤蝉蟬学學郑鄭韵韻雾霧盐鹽樱櫻麦麥烟煙极極柠檸鸟鳥砚硯铁鐵黄黃晒曬态態会會话話损損坏壞续續径徑'

export function toTraditional(text: string): string {
  let src = text
  for (const [cn, tw] of S2T_PHRASES) {
    src = src.replaceAll(cn, tw)
  }
  let out = ''
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i]!
    const idx = S2T_PAIRS.indexOf(ch)
    out += idx >= 0 && idx % 2 === 0 ? S2T_PAIRS[idx + 1]! : ch
  }
  return out
}

const STRING_ROWS = `
backHome|返回首页||Back to Home
backEditor|返回编辑||Back to Editor
newCard|新建卡片||New Card
recentCards|我的卡片||My Cards
recentCardsEmpty|还没有卡片。点右上角「新建卡片」，开始你的第一张方寸卡片吧。||No cards yet. Click "New Card" above to create your first card.
noMatchingCards|没有找到匹配的卡片，试试调整搜索关键词。||No matching cards found. Try another search keyword.
clearSearch|清空搜索|清除搜尋|Clear search
settingsTitle|设置与默认脚注||Settings & Brand
searchPlaceholder|搜索卡片标题或正文…||Search card titles or body…
duplicateCard|复制为新卡||Duplicate
deleteCard|删除||Delete
cancel|取消||Cancel
confirm|确定||Confirm
autoSaved|已自动保存||Auto-saved
saving|保存中…||Saving…
readOnlyBanner|当前为只读模式，卡片仅保留在本次会话内，不会写入磁盘||Read-only mode: cards stay in memory for this session only.
saveErrorBanner|自动保存失败，已保留内存中最新改动，请重试||Auto-save failed. Latest edits are kept in memory.
actionFailed|操作失败，请重试||Action failed. Please try again.
fmtHeading|小标题||Heading
fmtBold|加粗||Bold
fmtItalic|斜体||Italic
fmtHighlight|高亮||Highlight
fmtList|列表||List
fmtQuote|引用||Quote
fmtPageBreak|拆到下一页||Split
fmtHeadingTip|切换为大号加粗小标题||Toggle bold section heading
fmtBoldTip|加粗重点文字||Bold emphasis
fmtItalicTip|斜体标注说明||Italic note
fmtHighlightTip|荧光笔底色高亮||Highlighter mark
fmtListTip|项目符号列表||Bullet list
fmtQuoteTip|左侧竖线引用块||Left-bar quote block
fmtPageBreakTip|在光标处把后续内容拆到下一页||Split content to next page at cursor
fmtPageBreakMarker|分页符||Page Break
tsOffLabel|关||Off
tsTimeDateLabel|含时间||Full
tsDateLabel|短日期||Short
tsLocaleDateLabel|年月日||Long
tsLunarLabel|农历||Lunar
tsLockLabel|固定日期||Lock date
tsCustomPlaceholder|如：2025.03.12 · 写于上海||e.g. Mar 12, 2025
undo|撤销||Undo
redo|重做||Redo
contentPlaceholder|记录些什么…||Write something…
titlePlaceholder|输入标题（可选）||Title (optional)
tabLayout|版式||Layout
tabBg|背景||Backdrop
tabText|文字||Type
tabElements|脚注||Footnote
bgStyleSectionTitle|背景风格||Backdrop Style
surfaceSpacingSectionTitle|底板与内容||Panel & Content
typographySectionTitle|排版参数||Typography
alignLabel|对齐方式||Alignment
directionLabel|书写方向||Writing Direction
highlightColorLabel|高亮颜色||Highlight Color
highlightCustomLabel|自定义高亮色||Custom Highlight
elElementsSectionTitle|日期与页码||Date & Pages
footnoteSectionTitle|落款署名||Signature
footnoteSaveDefault|设为默认||Set Default
footnoteSavedToast|已设为默认||Saved
footnoteAvatarLabel|头像来源与形状||Avatar & Shape
footnoteAvatarPhoto|图片||Photo
footnoteAvatarText|印章||Glyph
footnoteAvatarEmoji|表情||Emoji
footnoteAvatarNone|隐藏||Hide
footnoteShapeLabel|头像形状||Avatar shape
footnoteShapeCircle|圆||Round
footnoteShapeRounded|圆角||Soft
footnoteShapeSquare|方||Square
footnoteUploadAvatar|上传头像||Upload Photo
footnoteAuthorPlaceholder|输入名字 / 署名||Author / Name
footnoteHandlePlaceholder|副标题或账号（可选）||Subtitle or account (optional)
footnoteTextLabel|自定义脚注文案||Custom Footnote Line
footnoteTextPlaceholder|自定义一行脚注、出处或版权说明（可留空）||Optional footnote, source, or credit line
footnoteQrLabel|扫码提示语||QR Caption
footnoteQrLabelPlaceholder|自定义扫码提示（如：扫码关注 / 查看原文）||Custom QR caption (e.g. Scan for source)
singlePageViewBtn|返回单页||Single Page
prevPage|上一页||Previous page
nextPage|下一页||Next page
addPage|加一页||Add page
addPageTip|新增一页空白卡片||Add a new blank page
duplicatePage|复制当前页||Duplicate page
deletePage|删除当前页||Delete page
addPageTitleBtn|添加本页标题||Add page title
pageTitlePlaceholder|输入本页标题（可选）||Page title (optional)
zoomFitLabel|适应||Fit
zoomOutLabel|缩小||Zoom out
zoomInLabel|放大||Zoom in
panelCollapse|收起面板|收合面板|Hide Panel
panelExpand|展开面板||Show Panel
panelDockLeft|面板移至左侧||Dock Left
panelDockRight|面板移至右侧||Dock Right
sizeLabel|尺寸||Canvas Size
sizeCoreGroup|常用尺寸||Core Sizes
sizeSocialGroup|平台与自定义||Social & Custom
sizeCustomLabel|自定义||Custom
customWidthLabel|宽度||Width
customHeightLabel|高度||Height
customSwap|宽高互换||Swap W/H
customRatioLock|锁比例||Lock Ratio
customRatioLocked|已锁定||Locked
customSaveBtn|存为常用||Save
customSuggestionsLabel|常用场景||Common Scenes
customSavedLabel|已存尺寸||Saved Sizes
customRangeHint|240–4096 px||240–4096 px
templateLabel|版式||Template
surfaceLabel|内容底板||Card Panel
surfaceFrosted|磨砂||Frosted
surfaceSolid|纯色||Solid
surfaceNone|透明||Clear
paddingLabel|内边距||Padding
radiusLabel|圆角||Corner Radius
densityCompact|紧凑||Compact
densityMedium|适中||Balanced
densitySpacious|宽松|寬鬆|Spacious
overflowSplitBtn|内容超出本页 · 自动拆成多页||Overflow · Split into pages
overflowClipHint|内容超出画布 · 可调小字号或切长图||Clipped · reduce size or use Auto
overflowClipHintSplit|内容超出画布 · 可调小字号或拆到下一页||Clipped · reduce size or split page
bgGrad|渐变||Gradient
bgSolid|单色||Solid
bgPaper|纸感||Paper
bgImage|背景图||Photo BG
clearBgImage|清除背景图||Clear photo
seriesTianguang|天光 · 柔和||Daylight · Soft
seriesNihong|霓虹 · 浓烈||Neon · Bold
seriesMose|墨色 · 深色与中性||Ink · Dark & Neutral
seriesGuose|国色 · 单色||Traditional Solids
seriesZhigan|纸感 · 纹理||Paper Textures
seriesCustom|我的背景||My Backdrops
customHexLabel|自定义色值||Custom HEX
recentColorsLabel|最近使用||Recent Colors
customGradLabel|自定义渐变||Custom Gradient
gradAddMidStop|添加中点色||Add midpoint
gradDelMidStop|移除中点色||Remove midpoint
gradReverse|反转方向||Reverse
gradAngleLabel|角度||Angle
gradSaveBtn|收藏||Save
gradSavedBadge|已收藏||Saved
imageBgUpload|上传背景图||Upload Backdrop Photo
imageBlur|模糊||Blur
imageDim|压暗||Dim
fontPairLabel|字体搭配||Font Pairing
manageFonts|管理字体||Fonts
roleOverrideToggle|分别设置标题与正文字体|分別設定標題與內文字體|Custom title & body fonts
roleFontTitle|标题字体||Title Font
roleFontBody|正文字体||Body Font
roleFontFollow|跟随搭配||Follow Pairing
localFontBadge|本地||Local
fontSizeLabel|字号||Size
letterSpacingLabel|字距||Tracking
lineHeightLabel|行高||Leading
paragraphSpacingLabel|段距||Para Gap
alignLeft|左||Left
alignCenter|中||Center
alignRight|右||Right
alignJustify|两端||Justify
dirHorizontal|横排||Horiz
dirVertical|竖排|直排|Vert
resetTextBtn|重置文字参数||Reset Typography
sliderDblClickReset|双击恢复默认||Double-click to reset
elTitle|显示标题||Show Title
elSignature|显示落款||Show Signature
elTimestamp|日期格式||Date Format
elPageNumber|显示页码||Show Page Number
elQrCode|底部二维码||Footer QR Code
elImages|正文插图||Body Photos
elImagesAdd|添加或拖入插图||Add or Drop Photos
imgSkippedToast|部分图片不支持或已达 9 张上限||Unsupported image or 9-image limit
imgInvalidNotice|图片格式不支持或读取失败||Unsupported or unreadable image
imgDropTop|松开添加到正文上方||Drop above body text
imgDropBottom|松开添加到正文下方||Drop below body text
imgPosLabel|插图位置||Position
imgPosTop|正文上方||Above Body
imgPosBottom|正文下方||Below Body
imgAspectLabel|画面比例||Aspect Ratio
imgAspectAuto|自由||Auto
imgFitLabel|填充方式||Fit Mode
imgFitCover|铺满||Fill
imgFitContain|完整||Fit
imgColsLabel|排列列数|排列欄數|Columns
imgColsAuto|自动||Auto
imgScaleLabel|插图宽度||Image Width
imgGapLabel|图片间距||Photo Gap
imgRadiusLabel|图片圆角||Photo Radius
imgMoveTop|移到上方||Move Top
imgMoveBottom|移到下方||Move Bottom
imgResetSize|重置高度||Reset Height
imgPanHint|拖动构图 · 双击居中||Drag to frame · Double-click to center
fontLicenseNote|全部内置字体均为 SIL OFL 1.1 免费可商用||All built-in fonts are SIL OFL 1.1 free for commercial use
exportScopeLabel|范围||Pages
exportFormatLabel|格式||Format
exportScaleLabel|倍率||Scale
exportDownload|下载图片||Download
exportDownloadZip|打包下载 ZIP||Download ZIP
exportCopy|复制图片||Copy Image
exportCopiedShort|已复制||Copied
exportWorkspace|存入工作区||Save to Workspace
exportProgress|正在渲染高清图片…||Rendering crisp image…
exportRetry|重试导出||Retry
exportRetry1x|改用 1 倍率导出||Retry at 1×
exportDoneDownload|已开始下载图片||Download started
exportDoneCopy|已复制高清图片到剪贴板||Copied crisp image to clipboard
exportCopyBlocked|无法写入剪贴板，请点一下窗口重试或改用「导出」||Clipboard unavailable. Click the window to retry or use Export.
exportCopyPath|复制路径||Copy Path
exportPathCopied|已复制路径||Path Copied
exportPathCopyFailed|复制路径失败||Copy Path Failed
qrScanDefault|扫码查看||Scan QR code
qrTooLong|超过 213 字节，二维码将被截断||Over 213 bytes; QR will truncate
settingsLanguage|界面语言||Interface Language
settingsLanguageAuto|跟随 DSH||Follow DSH
settingsDefaults|新建卡片默认参数||Default Card Settings
settingsBrandTitle|我的品牌||My Brand
settingsBrandName|预设名称||Profile Name
settingsBrandDelete|删除此预设||Delete Profile
settingsBrandAuthor|署名||Author Name
settingsBrandHandle|副标题 / 账号||Subtitle / Account
settingsBrandSeal|印章字||Seal Glyph
settingsBrandAccent|印章底色||Seal Color
settingsBrandAdd|新建品牌预设||Add Brand Profile
settingsStorageTitle|存储位置||Storage Location
settingsStorageWorkspace|当前工作区||Current Workspace
settingsStorageGlobal|全局默认目录||Global Default
settingsStorageMigratePrompt|切换存储位置时是否迁移已有卡片？||Migrate existing cards to the new storage location?
settingsStorageMigrateBtn|迁移并切换||Migrate & Switch
settingsStorageSwitchOnlyBtn|仅切换||Switch Only
settingsCustomThemesTitle|已保存的自定义主题||Saved Custom Themes
settingsFontsTitle|本地字体管理||Local Font Manager
settingsFontImport|导入字体 (TTF / OTF / WOFF2)||Import Font (TTF / OTF / WOFF2)
settingsFontClear|清空已导入字体||Delete All Fonts
errUnsupportedFontFormat|仅支持 TTF、OTF 或 WOFF2 格式字体||Only TTF, OTF, or WOFF2 fonts are supported
errInvalidFontSize|字体文件需在 1 B 到 24 MB 之间||Font file must be between 1 B and 24 MB
errInvalidFontData|字体文件内容损坏或格式不匹配||Font file is corrupted or invalid
errReadOnlyWorkspace|当前为只读工作区，无法修改本地字体||Workspace is read-only; fonts cannot be modified
qaQ|问||Q
qaA|答||A
autoHeight|自适应||auto
untitledCard|未命名卡片||Untitled Card
customFontFallback|自定义字体||Custom Font
qrCodeAriaLabel|二维码||QR Code
inspectorTabsLabel|属性面板||Inspector Tabs
defaultBrandName|默认名片||Default Profile
defaultBrandAuthor|你的署名||Your Name
defaultBrandHandle|@你的账号||@yourhandle
defaultBrandAvatarText|方||C
`.trim()

const FORMATTER_ROWS = `
multiPageGridCount|平铺 $0 页||All $0 Pages
pageNth|第 $0 页||Page $0
totalPagesBadge|共 $0 页||$0 pages
pageDeletedToast|已删除第 $0 页 · 可撤销||Deleted page $0 · Undo available
pageDuplicatedToast|已复制为第 $0 页||Duplicated as page $0
pageSplitToast|已拆分为 $0 页||Split into $0 pages
pageImagesLabel|第 $0 页配图||Page $0 Images
homePageCount|$0 页||$0p
exportScopeAll|全部 $0 页||All $0
exportScopeCurrent|仅第 $0 页||Page $0
exportScaleUnit|$0 倍||$0×
exportExactPxBadge|精确像素 $0×$1||Exact $0×$1 px
exportOutputPx|输出 $0 × $1 像素 · $2||Output $0 × $1 px · $2
exportDoneCopyMulti|已复制第 $0 页到剪贴板||Copied page $0 to clipboard
exportDoneWorkspace|已存入工作区：$0||Saved to workspace: $0
settingsBrandDefaultName|名片 $0||Profile $0
settingsFontImported|已导入字体：$0||Imported font: $0
`.trim()

const CN_FORMATTERS: PluralFormatters = {
  exportPages: (n) => (n > 1 ? `导出 ${n} 页` : '导出'),
  exportTitle: (n) => `导出 ${n} 页`,
}

const TW_FORMATTERS: PluralFormatters = {
  exportPages: (n) => (n > 1 ? `匯出 ${n} 頁` : '匯出'),
  exportTitle: (n) => `匯出 ${n} 頁`,
}

const EN_FORMATTERS: PluralFormatters = {
  exportPages: (n) => (n > 1 ? `Export ${n} Pages` : 'Export'),
  exportTitle: (n) => `Export ${n} Page${n > 1 ? 's' : ''}`,
}

function buildLocaleMessages(index: 0 | 1 | 2, formatters: PluralFormatters): CardStudioMessages {
  const shell = buildStringTable(SHELL_STRING_TABLE, index)
  const out: Record<string, unknown> = { ...shell, appName: shell.panelLabel, ...formatters }
  const pickCell = (row: string) => {
    const [key, cn, tw, en] = row.split('|')
    return [key!, index === 2 ? en! : index === 1 ? tw || toTraditional(cn!) : cn!] as const
  }
  for (const row of STRING_ROWS.split('\n')) {
    const [key, val] = pickCell(row)
    out[key] = val
  }
  for (const row of FORMATTER_ROWS.split('\n')) {
    const [key, tpl] = pickCell(row)
    out[key] = (...args: unknown[]) =>
      tpl.replace(/\$(\d)/g, (_, d: string) => String(args[Number(d)]))
  }
  return out as unknown as CardStudioMessages
}

export const MESSAGES: Readonly<Record<UiLocale, CardStudioMessages>> = {
  'zh-CN': /* @__PURE__ */ buildLocaleMessages(0, CN_FORMATTERS),
  'zh-TW': /* @__PURE__ */ buildLocaleMessages(1, TW_FORMATTERS),
  en: /* @__PURE__ */ buildLocaleMessages(2, EN_FORMATTERS),
}
