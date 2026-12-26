import { afterEach, beforeEach, vi } from 'vitest'

import type { InstalledPlugin, PluginManifest } from '../tauri'
import type { PluginModule, ThemeContribution } from './types'

export const bundled: { manifest: PluginManifest; load: () => Promise<PluginModule> }[] = []

vi.mock('../../plugins', () => ({
  get BUNDLED_PLUGINS() {
    return bundled
  },
}))

export const invokeMock = vi.fn<
  (command: string, args?: Record<string, unknown>) => Promise<string>
>(async () => 'ok')

export const registeredMessages: Record<string, string> = {}
vi.mock('../i18n', () => ({
  getLocale: () => 'en',
  registerMessages: (_locale: string, messages: Record<string, string>) => {
    Object.assign(registeredMessages, messages)
    return () => {
      for (const key of Object.keys(messages)) delete registeredMessages[key]
    }
  },
  translateDynamic: (_locale: string, key: string) => registeredMessages[key] ?? key,
}))

export const disabledIds: string[] = []
export const localPlugins: InstalledPlugin[] = []
export const setEnabledMock = vi.fn<(id: string, enabled: boolean) => Promise<void>>(async () => {})
export const unlistenMock = vi.fn()
export const listenMock = vi.fn(
  async (_event: string, _handler: (payload: unknown) => void) => unlistenMock,
)
vi.mock('../tauri', () => ({
  pluginsDisabled: async () => disabledIds,
  pluginsList: async () => localPlugins,
  pluginSetEnabled: (id: string, enabled: boolean) => setEnabledMock(id, enabled),
  pluginInvoke: (command: string, args?: Record<string, unknown>) => invokeMock(command, args),
  pluginListen: (event: string, handler: (payload: unknown) => void) => listenMock(event, handler),
}))

export const appearanceListeners = new Set<() => void>()
let preferences = { uiTheme: 'dark', visualStyle: 'normal', motionPreference: 'animated' }
vi.mock('../../stores/projectsStore', () => ({
  useProjectsStore: {
    getState: () => ({ preferences }),
    subscribe: (listener: () => void) => {
      appearanceListeners.add(listener)
      return () => appearanceListeners.delete(listener)
    },
  },
}))
export const { keybindingsSuspended } = await import('../keyboard/keybindingSuspension')

export const pushToastMock = vi.fn()
vi.mock('../../stores/uiStore', () => ({
  useUiStore: { getState: () => ({ pushToast: pushToastMock }) },
}))
vi.mock('./terminals', () => ({
  liveSessionIdOf: () => 'session-1',
  locateSession: () => ({
    ptyId: 'pty-1',
    tab: { type: 'claude', sessionId: 'conversation', cwd: '/repo' },
    terminal: { cwd: '/repo' },
  }),
  createPluginTerminals: (require: (capability: string) => void) => ({
    sessions: () => {
      require('terminal.read')
      return []
    },
  }),
}))
vi.mock('./presentation', () => ({ pluginAgents: {}, pluginComponents: {} }))
vi.mock('./workspace', () => ({
  createPluginWorkspace: (require: (capability: string) => void) => ({
    snapshot: () => {
      require('workspace.read')
      return {
        projects: [],
        terminals: [],
        agents: [],
        focusedProjectId: null,
        focusedTerminalId: null,
      }
    },
  }),
}))

export const {
  activateForView,
  ensureActivated,
  getPluginEntries,
  initPluginHost,
  reportPluginCrash,
  resetPluginHostForTests,
  runCommand,
  setPluginEnabled,
} = await import('./host')
export const {
  commandContributions,
  overlayContributions,
  paneContributions,
  settingsContributions,
  sidebarTabContributions,
  themeContributions,
} = await import('./registry')
export const { agentProviderContributions } = await import('../agents/agentProviders')

export function Dummy() {
  return null
}

export function manifest(overrides: Partial<PluginManifest> = {}): PluginManifest {
  return {
    id: 'test.plugin',
    name: 'Test Plugin',
    version: '1.0.0',
    kind: 'ui',
    apiVersion: 1,
    description: '',
    capabilities: [],
    spec: {},
    ...overrides,
  }
}

/** A manifest that declares one view and one command, with the capabilities for both. */
export function declaringManifest(overrides: Partial<PluginManifest> = {}): PluginManifest {
  return manifest({
    capabilities: ['ui.sidebarTab', 'ui.command'],
    activation: ['onView:test.view', 'onCommand:test.cmd'],
    contributes: {
      views: [{ id: 'test.view', container: 'rightSidebar', title: 'Test View', icon: 'puzzle' }],
      commands: [{ id: 'test.cmd', title: 'Test Command' }],
    },
    ...overrides,
  })
}

export const theme: ThemeContribution = {
  id: 'test-theme',
  label: 'Test',
  swatch: ['#000000', '#ffffff', '#ffffff'],
  tokens: { '--bg': '#000000' },
}

export function entryFor(id: string) {
  return getPluginEntries().find((e) => e.manifest.id === id)
}

beforeEach(() => {
  preferences = { uiTheme: 'dark', visualStyle: 'normal', motionPreference: 'animated' }
  appearanceListeners.clear()
  bundled.length = 0
  disabledIds.length = 0
  localPlugins.length = 0
  pushToastMock.mockClear()
  invokeMock.mockClear()
  listenMock.mockClear()
  unlistenMock.mockClear()
  setEnabledMock.mockClear()
  for (const key of Object.keys(registeredMessages)) delete registeredMessages[key]
})

afterEach(async () => {
  await resetPluginHostForTests()
})

/** Lets a test swap the appearance preferences the mocked projects store reports. */
export function setPreferences(value: typeof preferences): void {
  preferences = value
}
