import './bootstrap'
import './styles/reset.css'
import './styles/theme.css'
import './styles/visual-clean.css'
import './styles/accessibility.css'

import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow'
import React from 'react'
import ReactDOM from 'react-dom/client'

import App from './App'
import { ErrorBoundary } from './components/ErrorBoundary'
import { VoiceHud } from './components/VoiceHud'
import { loadTerminalFonts } from './components/XTermView/terminalFont'
import { watchActiveLocale } from './lib/i18n'
import { orchestrationWindowPane } from './lib/orchestrationWindow'
import { initPluginHost } from './lib/plugins'
import { chooseStartViewOnHydration } from './lib/startup/startView'
import { recordFrontendError } from './lib/tauri'
import { watchPluginThemeStyles } from './lib/themeTokens'
import { watchVoiceEngineInstall } from './lib/voice/engineInstall'
import { isVoiceHudWindow } from './lib/voice/hudWindow'
import { setProjectsReadOnly } from './stores/projectsStore'
import { OrchestrationWindowRoot } from './windowRoots'

// Capture uncaught errors that React boundaries cannot handle, such as PTY callbacks.
let lastErrorAt = 0
let lastErrorKey = ''
function captureGlobalError(message: string, stack: string | null, kind: string) {
  const now = Date.now()
  const key = `${kind}:${message}`
  if (key === lastErrorKey && now - lastErrorAt < 2000) return
  lastErrorKey = key
  lastErrorAt = now
  void recordFrontendError(message, stack, kind)
}

window.addEventListener('error', (event) => {
  if (import.meta.env.DEV) console.error('[Alethe][window.error]', event.error ?? event.message)
  captureGlobalError(
    event.message || String(event.error ?? 'unknown error'),
    (event.error as Error | undefined)?.stack ?? null,
    'window.error',
  )
})

window.addEventListener('unhandledrejection', (event) => {
  if (import.meta.env.DEV) console.error('[Alethe][unhandledrejection]', event.reason)
  const reason = event.reason as { message?: string; stack?: string } | undefined
  captureGlobalError(
    reason?.message ?? String(event.reason),
    reason?.stack ?? null,
    'unhandledrejection',
  )
})

watchPluginThemeStyles()
watchActiveLocale()

function currentWindowLabel(): string | null {
  try {
    return getCurrentWebviewWindow().label
  } catch {
    // Outside Tauri (the plain Vite dev server) there is no window label.
    return null
  }
}

const windowLabel = currentWindowLabel()
// ADR-011: the HUD renders published state without a plugin host or workspace writes.
const voiceHud = isVoiceHudWindow(windowLabel)
const boardPane = windowLabel ? orchestrationWindowPane(windowLabel) : null
if (voiceHud || boardPane) {
  // The main window owns projects.json; this one only reads it.
  setProjectsReadOnly(true)
} else {
  // The main window hosts plugins once; reactive registries update the shell as they activate.
  void initPluginHost()
  // Fetch the terminal font while the workspace hydrates, so the first terminal does not wait on it.
  void loadTerminalFonts()
  chooseStartViewOnHydration()
  watchVoiceEngineInstall()
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {voiceHud ? (
      <VoiceHud />
    ) : (
      // The last net: without it React unmounts everything and the window is left black.
      <ErrorBoundary label="app" root>
        {boardPane ? <OrchestrationWindowRoot terminalId={boardPane} /> : <App />}
      </ErrorBoundary>
    )}
  </React.StrictMode>,
)
