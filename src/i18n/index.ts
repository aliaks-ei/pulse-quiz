import { ref } from "vue"
import { createI18n } from "vue-i18n"

import { localeMessages } from "@/i18n/messages/index"
import {
  defaultAppLocale,
  persistAppLocale,
  resolveInitialAppLocale,
  type AppLocale,
} from "@/i18n/locale"
import { pickLocalized } from "@/lib/localized"
import type { I18nMap } from "@/types/domain"

type MessageSchema = typeof localeMessages.en
const initialLocale = resolveInitialAppLocale()

// Russian, Belarusian and Polish have three plural forms ("1 игрок",
// "2 игрока", "5 игроков"). Messages list them as one | few | many.
function slavicPlural(locale: string) {
  const rules = new Intl.PluralRules(locale)
  return (choice: number, choicesLength: number) => {
    if (choicesLength < 3) return choice === 1 ? 0 : 1
    const category = rules.select(Math.abs(choice))
    if (category === "one") return 0
    if (category === "few") return 1
    return 2
  }
}

export const currentAppLocale = ref<AppLocale>(initialLocale)

export const i18n = createI18n({
  legacy: false,
  locale: initialLocale,
  fallbackLocale: defaultAppLocale,
  globalInjection: true,
  messages: localeMessages as Record<AppLocale, MessageSchema>,
  pluralRules: {
    ru: slavicPlural("ru"),
    be: slavicPlural("be"),
    pl: slavicPlural("pl"),
  },
})

function applyAppLocale(locale: AppLocale) {
  const localeTarget = i18n.global.locale as unknown
  if (
    localeTarget &&
    typeof localeTarget === "object" &&
    "value" in localeTarget
  ) {
    ;(localeTarget as { value: AppLocale }).value = locale
  } else {
    ;(i18n.global as unknown as { locale: AppLocale }).locale = locale
  }
  persistAppLocale(locale)

  if (typeof document !== "undefined") {
    document.documentElement.lang = locale
  }
}

applyAppLocale(initialLocale)

export function getAppLocale() {
  return currentAppLocale.value
}

export function setAppLocale(locale: AppLocale) {
  currentAppLocale.value = locale
  applyAppLocale(locale)
}

export function translate(key: string, params?: Record<string, unknown>) {
  // Reactivity hook: re-run callers when the active locale changes.
  // eslint-disable-next-line @typescript-eslint/no-unused-expressions
  currentAppLocale.value
  return i18n.global.t(key, params ?? {})
}

export function localizedText(
  primary: string,
  i18nMap: I18nMap,
  primaryLocale: AppLocale,
): string {
  return pickLocalized(primary, i18nMap, currentAppLocale.value, primaryLocale)
    .text
}

export function formatLocaleDate(
  value: string | number | Date,
  options: Intl.DateTimeFormatOptions,
) {
  // Reactivity hook: re-run callers when the active locale changes.
  // eslint-disable-next-line @typescript-eslint/no-unused-expressions
  currentAppLocale.value
  return new Intl.DateTimeFormat(getAppLocale(), options).format(
    new Date(value),
  )
}
