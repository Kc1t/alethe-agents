import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  label: 'main',
  render: vi.fn(),
  initPluginHost: vi.fn(async () => undefined),
  setProjectsReadOnly: vi.fn(),
  loadTerminalFonts: vi.fn(async () => undefined),
  chooseStartViewOnHydration: vi.fn(),
}))

vi.mock('./bootstrap', () => ({}))
vi.mock('./styles/reset.css', () => ({}))
vi.mock('./styles/theme.css', () => ({}))
vi.mock('./styles/visual-clean.css', () => ({}))
vi.mock('@tauri-apps/api/webviewWindow', () => ({
  getCurrentWebviewWindow: () => ({ label: mocks.label }),
}))
vi.mock('react-dom/client', () => ({ default: { createRoot: () => ({ render: mocks.render }) } }))
vi.mock('./App', () => ({ default: function App() {} }))
vi.mock('./components/VoiceHud', () => ({ VoiceHud: function VoiceHud() {} }))
vi.mock('./OrchestrationWindow', () => ({
  OrchestrationWindow: function OrchestrationWindow() {},
}))
vi.mock('./lib/i18n', () => ({ watchActiveLocale: vi.fn() }))
vi.mock('./lib/plugins', () => ({ initPluginHost: mocks.initPluginHost }))
vi.mock('./lib/tauri', () => ({ recordFrontendError: vi.fn() }))
vi.mock('./lib/themeTokens', () => ({ watchPluginThemeStyles: vi.fn() }))
vi.mock('./stores/projectsStore', () => ({ setProjectsReadOnly: mocks.setProjectsReadOnly }))
vi.mock('./components/XTermView/terminalFont', () => ({
  loadTerminalFonts: mocks.loadTerminalFonts,
}))
vi.mock('./lib/startup/startView', () => ({
  chooseStartViewOnHydration: mocks.chooseStartViewOnHydration,
}))

async function boot(label: string): Promise<string> {
  mocks.label = label
  vi.resetModules()
  await import('./main')
  type Node = { type: { name: string }; props: { children: Node } }
  const root = (mocks.render.mock.calls[0][0] as Node).props.children
  // The app shell sits inside the last error boundary, so a crash still leaves a way out.
  return root.type.name === 'ErrorBoundary' ? root.props.children.type.name : root.type.name
}

describe('window entry', () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="root"></div>'
    vi.clearAllMocks()
  })

  it('renders only the HUD in the voice HUD window, read-only and without plugins', async () => {
    expect(await boot('voice-hud')).toBe('VoiceHud')
    expect(mocks.setProjectsReadOnly).toHaveBeenCalledWith(true)
    expect(mocks.initPluginHost).not.toHaveBeenCalled()
    expect(mocks.loadTerminalFonts).not.toHaveBeenCalled()
  })

  it('runs the app shell and hosts plugins in the main window', async () => {
    expect(await boot('main')).toBe('App')
    expect(mocks.setProjectsReadOnly).not.toHaveBeenCalled()
    expect(mocks.initPluginHost).toHaveBeenCalledTimes(1)
    expect(mocks.loadTerminalFonts).toHaveBeenCalledTimes(1)
    expect(mocks.chooseStartViewOnHydration).toHaveBeenCalledTimes(1)
  })
})
