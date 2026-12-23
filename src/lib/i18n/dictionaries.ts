import { en } from './messages/en'

export type Locale = 'en' | 'pt-BR' | 'zh-CN'

export type Dictionary = Readonly<Record<string, string>>

type LazyLocale = Exclude<Locale, 'en'>

/**
 * English is the source of truth and the fallback for every key, so it ships with the app. The
 * other catalogues are large (pt-BR alone is bigger than English) and only one of them is ever
 * shown, so each loads as its own chunk when it becomes the active locale.
 */
const LOADERS: Record<LazyLocale, () => Promise<Dictionary>> = {
  'pt-BR': () => import('./messages/pt-BR').then((module) => module.ptBR),
  'zh-CN': () => import('./messages/zh-CN').then((module) => module.zhCN),
}

const loaded: Partial<Record<Locale, Dictionary>> = { en }
const pending = new Map<Locale, Promise<boolean>>()

/** The catalogue for `locale`, or undefined while it has not loaded yet. */
export function dictionaryFor(locale: Locale): Dictionary | undefined {
  return loaded[locale]
}

/**
 * Loads the catalogue for `locale`. Resolves true when this call made it available and false when
 * it already was, or could not be loaded (lookups then fall back to English). Never rejects.
 */
export function loadLocale(locale: Locale): Promise<boolean> {
  if (locale === 'en' || loaded[locale]) return Promise.resolve(false)
  const inFlight = pending.get(locale)
  if (inFlight) return inFlight.then(() => false)
  const loader: (() => Promise<Dictionary>) | undefined = LOADERS[locale]
  if (!loader) return Promise.resolve(false)
  const request = loader()
    .then((dictionary) => {
      loaded[locale] = dictionary
      return true
    })
    .catch(() => false)
    .finally(() => pending.delete(locale))
  pending.set(locale, request)
  return request
}
