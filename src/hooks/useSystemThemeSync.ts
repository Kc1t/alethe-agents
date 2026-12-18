import { useEffect, useSyncExternalStore } from 'react'

import { DARK_SCHEME_QUERY, systemPrefersDark, themeForScheme } from '../lib/appearance/themeSync'
import { useProjectsStore } from '../stores/projectsStore'

function subscribeToScheme(onChange: () => void): () => void {
  if (typeof window.matchMedia !== 'function') return () => {}
  const media = window.matchMedia(DARK_SCHEME_QUERY)
  media.addEventListener('change', onChange)
  return () => media.removeEventListener('change', onChange)
}

export function useSystemPrefersDark(): boolean {
  return useSyncExternalStore(subscribeToScheme, systemPrefersDark, systemPrefersDark)
}

// While the theme follows the system, uiTheme mirrors the slot for the current OS mode
export function useSystemThemeSync(hydrated: boolean): void {
  useEffect(() => {
    if (!hydrated) return
    const apply = () => {
      const { preferences, setUiTheme } = useProjectsStore.getState()
      if (!preferences.themeSync.followSystem) return
      const next = themeForScheme(preferences.themeSync, systemPrefersDark())
      if (preferences.uiTheme !== next) setUiTheme(next)
    }
    apply()
    const unsubscribeScheme = subscribeToScheme(apply)
    const unsubscribeStore = useProjectsStore.subscribe((state, previous) => {
      if (state.preferences.themeSync !== previous.preferences.themeSync) apply()
    })
    return () => {
      unsubscribeScheme()
      unsubscribeStore()
    }
  }, [hydrated])
}
