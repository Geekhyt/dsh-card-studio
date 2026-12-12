export const PLUGIN_ID = 'dsh-card-studio'
export const PANEL_ID = 'dsh-card-studio'

export type UiLocale = 'zh-CN' | 'zh-TW' | 'en'

export type LocaleTuple = readonly [zhCN: string, zhTW: string, en: string]

export type ShellMessageKey = 'panelLabel' | 'loadingStudio' | 'loadFailed' | 'retry'

export type ShellMessages = Readonly<Record<ShellMessageKey, string>>

export const SHELL_STRING_TABLE: Readonly<Record<ShellMessageKey, LocaleTuple>> = {
  panelLabel: ['方寸卡片', '方寸卡片', 'Card Studio'],
  loadingStudio: ['正在加载方寸卡片…', '正在載入方寸卡片…', 'Loading Card Studio…'],
  loadFailed: ['方寸卡片加载失败', '方寸卡片載入失敗', 'Failed to load Card Studio'],
  retry: ['重试', '重試', 'Retry'],
}

export function buildStringTable<K extends string>(
  table: Readonly<Record<K, LocaleTuple>>,
  index: 0 | 1 | 2,
): Readonly<Record<K, string>> {
  const out = {} as Record<K, string>
  for (const key of Object.keys(table) as K[]) {
    const tuple = table[key]
    out[key] = index === 1 ? tuple[1] || tuple[0] : tuple[index]
  }
  return out
}

const shellCache: Partial<Record<UiLocale, ShellMessages>> = {}

export function getShellMessages(locale: UiLocale): ShellMessages {
  const cached = shellCache[locale]
  if (cached) return cached
  const index = locale === 'en' ? 2 : locale === 'zh-TW' ? 1 : 0
  const built = buildStringTable(SHELL_STRING_TABLE, index)
  shellCache[locale] = built
  return built
}

export function normalizeLocale(raw: string | undefined | null): UiLocale {
  if (!raw) return 'zh-CN'
  const lower = raw.trim().replace(/_/g, '-').toLowerCase()
  if (lower.startsWith('zh-tw') || lower.startsWith('zh-hk') || lower.startsWith('zh-hant')) {
    return 'zh-TW'
  }
  if (lower.startsWith('zh')) return 'zh-CN'
  return 'en'
}
