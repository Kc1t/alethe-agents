import { useEffect, useState } from 'react'

import { DEFAULT_LOCALE } from '../../../lib/i18n'
import { loadLocale } from '../../../lib/i18n/dictionaries'
import { systemLocale } from '../../../lib/i18n/systemLocale'
import { useProjectsStore } from '../../../stores/projectsStore'
import { withTimeout } from './withTimeout'

const LOAD_TIMEOUT_MS = 4000

async function adoptSystemLanguage(): Promise<void> {
  const { preferences, setLanguage } = useProjectsStore.getState()
  const locale = systemLocale()
  if (preferences.language !== DEFAULT_LOCALE || !locale || locale === DEFAULT_LOCALE) return
  await loadLocale(locale)
  setLanguage(locale)
}

/**
 * Gives someone who never chose a language the one of their system. True once it is in place, so
 * the first screen does not show in English for a moment.
 */
export function useSystemLanguage(): boolean {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    let cancelled = false
    void withTimeout(adoptSystemLanguage(), LOAD_TIMEOUT_MS, undefined).then(() => {
      if (!cancelled) setReady(true)
    })
    return () => {
      cancelled = true
    }
  }, [])
  return ready
}
