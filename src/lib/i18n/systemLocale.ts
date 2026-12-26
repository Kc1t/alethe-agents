import type { Locale } from './dictionaries'

const LOCALE_BY_LANGUAGE: Partial<Record<string, Locale>> = { en: 'en', pt: 'pt-BR', zh: 'zh-CN' }
const LOCALE_BY_REGION: Partial<Record<string, Locale>> = { BR: 'pt-BR', PT: 'pt-BR', CN: 'zh-CN' }

const BRAZIL =
  /^(Brazil\/|America\/(Sao_Paulo|Bahia|Fortaleza|Recife|Maceio|Araguaina|Belem|Santarem|Manaus|Boa_Vista|Cuiaba|Campo_Grande|Porto_Velho|Rio_Branco|Eirunepe|Noronha)$)/
const CHINA = /^(PRC|Asia\/(Shanghai|Urumqi|Chongqing|Harbin))$/

function localeOfPlace(languages: readonly string[], timeZone: string): Locale | null {
  for (const language of languages) {
    const region = /[-_]([A-Za-z]{2})$/.exec(language)?.[1].toUpperCase()
    const locale = region ? LOCALE_BY_REGION[region] : undefined
    if (locale) return locale
  }
  if (BRAZIL.test(timeZone)) return 'pt-BR'
  return CHINA.test(timeZone) ? 'zh-CN' : null
}

/**
 * The language closest to this computer, or null when nothing here points to one the app speaks.
 * Many people keep the system in English and live elsewhere, so English gives way to the place.
 */
export function matchLocale(languages: readonly string[], timeZone = ''): Locale | null {
  let spoken: Locale | null = null
  for (const language of languages) {
    spoken ??= LOCALE_BY_LANGUAGE[language.toLowerCase().split(/[-_]/)[0]] ?? null
  }
  if (spoken && spoken !== 'en') return spoken
  return localeOfPlace(languages.slice(0, 1), timeZone) ?? spoken
}

export function systemLocale(): Locale | null {
  const languages = navigator.languages?.length ? navigator.languages : [navigator.language]
  return matchLocale(languages, Intl.DateTimeFormat().resolvedOptions().timeZone)
}
