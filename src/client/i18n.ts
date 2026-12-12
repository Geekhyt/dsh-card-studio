import { type CardStudioMessages, MESSAGES, type UiLocale } from '../shared/i18n.ts'
import { useCardLocale } from './locale.ts'

export { setLocalePreference, useCardLocale } from './locale.ts'

export function useCardMessages(): CardStudioMessages {
  return MESSAGES[useCardLocale()]
}

function pickLocaleText(locale: UiLocale, zh: string, tw: string | undefined, en: string): string {
  return locale === 'en' ? en : locale === 'zh-TW' ? tw || zh : zh
}

export function useLocalePicker() {
  const locale = useCardLocale()
  const pick = (zh: string, tw: string | undefined, en: string) =>
    pickLocaleText(locale, zh, tw, en)
  return {
    locale,
    pick,
    pickLabel: (item: {
      readonly labelZh: string
      readonly labelTw?: string
      readonly labelEn: string
    }) => pick(item.labelZh, item.labelTw, item.labelEn),
    pickTheme: (t: {
      readonly name: {
        readonly 'zh-CN': string
        readonly 'zh-TW'?: string
        readonly en: string
      }
    }) => pick(t.name['zh-CN'], t.name['zh-TW'], t.name.en),
  }
}
