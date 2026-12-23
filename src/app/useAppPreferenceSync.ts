import { getCurrentWebview } from '@tauri-apps/api/webview'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { useEffect } from 'react'

import { rememberBootAppearance } from '../lib/appearance/bootAppearance'
import { loadThemeIconBytes } from '../lib/appearance/themeIcons'
import { useAppliedTheme } from '../lib/appearance/themes'
import { markThemeSwitch } from '../lib/appearance/themeSwitch'
import { intlLocale } from '../lib/i18n'
import { applyGitControlDefaults, applyLegacyPluginMigrations } from '../lib/plugins'
import { setWslIntegrationEnabled } from '../lib/tauri'
import { setMaxConcurrentSpawns } from '../lib/terminals/spawnQueue'
import { useProjectsStore } from '../stores/projectsStore'

/** Applies the persisted preferences (theme, visual style, window icon, language, spawn limit,
 *  WSL integration, zoom, chat text size) to the document, the window and the backend, and runs the legacy plugin
 *  migrations once the projects store has hydrated. */
export function useAppPreferenceSync(hydrated: boolean): void {
  const uiTheme = useProjectsStore((s) => s.preferences.uiTheme)
  const appliedTheme = useAppliedTheme(uiTheme)
  const visualStyle = useProjectsStore((s) => s.preferences.visualStyle ?? 'normal')
  const appIconTheme = useProjectsStore((s) => s.preferences.appIconTheme)
  const uiZoom = useProjectsStore((s) => s.preferences.uiZoom)
  const chatFontSize = useProjectsStore((s) => s.preferences.chatFontSize)
  const language = useProjectsStore((s) => s.preferences.language)
  const spawnConcurrency = useProjectsStore((s) => s.preferences.spawnConcurrency)
  const wslEnabled = useProjectsStore((s) => s.preferences.enabledFeatures.wsl)

  useEffect(() => {
    // Before hydration the preferences are defaults; keep the boot theme applied.
    if (!hydrated) return
    const root = document.documentElement
    if (root.dataset.theme !== appliedTheme || root.dataset.visualStyle !== visualStyle)
      markThemeSwitch(root)
    document.documentElement.dataset.theme = appliedTheme
    document.documentElement.dataset.visualStyle = visualStyle
    rememberBootAppearance({ theme: appliedTheme, visualStyle })
  }, [appliedTheme, hydrated, visualStyle])

  useEffect(() => {
    if (!hydrated) return
    void applyLegacyPluginMigrations()
      .then(() =>
        applyGitControlDefaults(() => {
          const { preferences, setPreferences } = useProjectsStore.getState()
          setPreferences({ viewPlacements: { ...preferences.viewPlacements, git: 'left' } })
        }),
      )
      .catch((error) => console.error('[plugins] could not apply Source Control defaults', error))
  }, [hydrated])

  useEffect(() => {
    if (!hydrated) return
    void loadThemeIconBytes(appIconTheme)
      .then((bytes) => getCurrentWindow().setIcon(bytes))
      .catch((error) => {
        console.error('[app-icon] failed to apply window icon', error)
      })
  }, [appIconTheme, hydrated])

  useEffect(() => {
    document.documentElement.lang = intlLocale(language)
  }, [language])

  useEffect(() => {
    setMaxConcurrentSpawns(spawnConcurrency)
  }, [spawnConcurrency])
  useEffect(() => {
    if (!hydrated) return
    void setWslIntegrationEnabled(wslEnabled).catch(() => {})
  }, [hydrated, wslEnabled])

  useEffect(() => {
    // Before hydration the chat stylesheets fall back to their own 14px.
    if (!hydrated) return
    document.documentElement.style.setProperty('--chat-font-size', `${chatFontSize}px`)
  }, [chatFontSize, hydrated])

  useEffect(() => {
    if (!hydrated) return
    document.documentElement.dataset.zoom = String(uiZoom)
    void getCurrentWebview()
      .setZoom(uiZoom)
      .catch(() => {
        /* Browser tests may not expose the Tauri permission. */
      })
      .finally(() => {
        window.dispatchEvent(new CustomEvent('alethe:zoom-changed', { detail: { zoom: uiZoom } }))
      })
  }, [hydrated, uiZoom])
}
