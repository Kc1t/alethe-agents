import type { Mock } from 'vitest'
import { afterEach, beforeEach, vi } from 'vitest'

import { resetCodexSessionTrackingForTests } from '../../lib/sessions/codexSessionTracking'
import { resetSessionClaimsForTests } from '../../lib/sessions/sessionDiscovery'
import type * as tauri from '../../lib/tauri'
import { EMPTY_PROJECTS_FILE } from '../../lib/types'
import type { AgentHookPayload } from '../../stores/agentCanvasStore'
import { useProjectsStore } from '../../stores/projectsStore'
import { useTerminalsStore } from '../../stores/terminalsStore'
import type { useXtermSession } from './useXtermSession'

const hooks = vi.hoisted(() => new Set<(event: { payload: AgentHookPayload }) => void>())
const pane = vi.hoisted(() => ({
  visible: false,
  written: [] as string[],
  writelnText: [] as string[],
  onData: null as ((chunk: string) => void) | null,
  onExit: null as ((payload: tauri.PtyExitPayload) => void) | null,
  keyHandler: null as ((event: KeyboardEvent) => boolean) | null,
  screen: [] as string[],
  ptyWrites: [] as string[],
}))
vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (_name, handler) => {
    hooks.add(handler)
    return () => {
      hooks.delete(handler)
    }
  }),
}))
vi.mock('@tauri-apps/api/webview', () => ({
  getCurrentWebview: () => ({ onDragDropEvent: async () => () => {} }),
}))
const exits = vi.hoisted(() => new Map<string, (payload: tauri.PtyExitPayload) => void>())
const terminals = vi.hoisted(
  () => [] as Array<{ writes: string[]; modes: Record<string, unknown> }>,
)
vi.mock('@xterm/xterm', () => ({
  Terminal: class {
    cols = 80
    rows = 24
    unicode = { activeVersion: '11' }
    options = { fontSize: 14 }
    activeBuffer = { type: 'normal' as 'normal' | 'alternate', baseY: 0, viewportY: 0 }
    modes = {
      mouseTrackingMode: 'none',
      bracketedPasteMode: false,
      sendFocusMode: false,
    }
    writes: string[] = []
    scrollLines = vi.fn()
    scrollToLine = vi.fn()
    scrollToBottom() {}
    linkHandler: { activate: (event: MouseEvent, uri: string) => void } | undefined
    constructor(init?: { linkHandler?: { activate: (event: MouseEvent, uri: string) => void } }) {
      this.linkHandler = init?.linkHandler
      terminals.push(this)
    }
    write(data: string, callback?: () => void) {
      this.writes.push(data)
      pane.written.push(data)
      if (callback) queueMicrotask(callback)
    }
    loadAddon() {}
    open() {}
    focus() {}
    registerLinkProvider() {
      return { dispose() {} }
    }
    onScroll() {
      return { dispose() {} }
    }
    get buffer() {
      const lines = pane.screen
      const active = this.activeBuffer
      return {
        active: Object.assign(active, {
          length: lines.length,
          getLine: (y: number) =>
            y < lines.length ? { translateToString: () => lines[y] ?? '' } : undefined,
        }),
      }
    }
    attachCustomKeyEventHandler(handler: (event: KeyboardEvent) => boolean) {
      pane.keyHandler = handler
    }
    onData() {}
    dispose() {}
    writeln(data: string) {
      this.writes.push(data)
      pane.writelnText.push(data)
    }
    // A full reset (RIS) leaves the alternate screen and turns the modes off.
    reset() {
      this.buffer.active.type = 'normal'
      this.modes = { mouseTrackingMode: 'none', bracketedPasteMode: false, sendFocusMode: false }
    }
    refresh() {}
  },
}))
vi.mock('@xterm/addon-fit', () => ({
  FitAddon: class {
    fit() {}
    proposeDimensions() {
      return undefined
    }
  },
}))
vi.mock('@xterm/addon-search', () => ({ SearchAddon: class {} }))
vi.mock('@xterm/addon-webgl', () => import('../../test/webglAddonStub'))
vi.mock('@xterm/addon-unicode11', () => ({ Unicode11Addon: class {} }))
vi.mock('../../lib/pty/ptyVisibility', () => ({
  usePtyPanelVisible: () => pane.visible,
  usePtyPanelOnScreen: () => pane.visible,
}))
vi.mock('../../lib/tauri', async (importOriginal) => ({
  ...(await importOriginal<typeof tauri>()),
  ptyExists: vi.fn(async () => false),
  attachPty: vi.fn(async () => ''),
  setPtyVisible: vi.fn(async () => true),
  listenPtyData: vi.fn(async (_id: string, handler: (chunk: string) => void) => {
    pane.onData = handler
    return () => {}
  }),
  resumePtyOutput: vi.fn(async () => null),
  listenPtyActivity: vi.fn(async () => () => {}),
  listenPtyExit: vi.fn(async (id: string, handler: (payload: tauri.PtyExitPayload) => void) => {
    pane.onExit = handler
    exits.set(id, handler)
    return () => {
      exits.delete(id)
    }
  }),
  cachedCliLauncher: vi.fn(async () => 'claude'),
  claudeSessionExists: vi.fn(async () => true),
  antigravitySessionExists: vi.fn(async () => true),
  snapshotCodexSessions: vi.fn(async () => []),
  agentHooksSettingsPath: vi.fn(async () => 'hooks.json'),
  spawnPty: vi.fn(async () => ({ id: 'pty-0' })),
  writePty: vi.fn(async (_id: string, data: string) => {
    pane.ptyWrites.push(data)
    pane.screen = data === '\r' ? ['• Working'] : [...pane.screen, `› ${data}`]
  }),
}))

export function emit(sessionId: string, plannerId = 'pty-0') {
  for (const handler of hooks)
    handler({
      payload: {
        hook_event_name: 'SessionStart',
        session_id: sessionId,
        plannerId,
      },
    })
}

const ref = <T>(current: T) => ({ current })
export function params(): Parameters<typeof useXtermSession>[0] {
  return {
    ptyId: 'pty-0',
    command: 'claude',
    cwd: 'D:/repo',
    sessionId: 'bananas',
    runtimeProfile: 'lean',
    terminalTheme: 'dark',
    cliPathOverride: null,
    sessionPersistenceKey: 'tab-0',
    retryKey: 0,
    containerRef: ref(document.createElement('div')),
    terminalRef: ref(null),
    ptyIdRef: ref(null),
    ctrlCStreakRef: ref({ firstAt: 0, count: 0 }),
    linkActionsRef: ref(null),
    spawnedAtRef: ref(0),
    usedResumeRef: ref(false),
    earlyExitRetriedRef: ref(false),
    forceFreshRef: ref(false),
    previousSessionIdsRef: ref<string[] | undefined>(undefined),
    onSpawnedRef: ref(vi.fn()),
    onSessionIdRef: ref(vi.fn()),
    onInitialInputSentRef: ref(vi.fn()),
    onExitRef: ref(vi.fn()),
    onLaunchErrorRef: ref(vi.fn()),
    onAgentCompleteRef: ref(vi.fn()),
    setBootPhase: vi.fn(),
    setCommandNotFound: vi.fn(),
    setLinkActions: vi.fn(),
    setRetryKey: vi.fn(),
    setDropActive: vi.fn(),
    showLinkActionsMenu: vi.fn(),
    recordPromptInput: () => false,
    navigateHistory: vi.fn(),
  }
}

export type MockTerminal = {
  writes: string[]
  buffer: { active: { type: 'normal' | 'alternate' } }
  modes: { mouseTrackingMode: string; bracketedPasteMode: boolean; sendFocusMode: boolean }
  scrollLines: Mock
}

/** The terminal the hook built, with the pieces these tests read and drive. */
export function paneTerminal(input: Parameters<typeof useXtermSession>[0]): MockTerminal {
  return input.terminalRef.current as unknown as MockTerminal
}

beforeEach(() => {
  vi.clearAllMocks()
  pane.visible = false
  pane.written = []
  pane.writelnText = []
  pane.onData = null
  pane.onExit = null
  pane.keyHandler = null
  pane.screen = []
  pane.ptyWrites = []
  exits.clear()
  terminals.length = 0
  hooks.clear()
  localStorage.clear()
  resetSessionClaimsForTests()
  resetCodexSessionTrackingForTests()
  useProjectsStore.setState({ ...structuredClone(EMPTY_PROJECTS_FILE), hydrated: false })
  useTerminalsStore.setState({ byPtyId: {} })
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
})
afterEach(() => vi.unstubAllGlobals())

export { exits, hooks, pane, terminals }
