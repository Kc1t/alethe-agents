/** What Rust asks this window for. The same shapes live in `orchestrator/workspace_host/bridge.rs`. */
export type WorkspaceRequest =
  | { kind: 'workspace' }
  | { kind: 'openProject'; folder: string; name: string | null }
  | { kind: 'openGrid'; projectId: string; name: string }
  | { kind: 'describe'; projectId: string; gridId: string | null; text: string }
  | {
      kind: 'openTerminal'
      projectId: string
      agent: string
      message: string | null
      title: string | null
      model: string | null
      gridId: string | null
    }
  | { kind: 'send'; terminalId: string; message: string }
  | { kind: 'resume'; terminalId: string }
  | { kind: 'suspend'; terminalIds: string[] }
  | { kind: 'screen'; terminalId: string }
  | { kind: 'chat'; plannerId: string }
  | { kind: 'wake'; plannerId: string; notice: string }

export type OpenTerminalRequest = Extract<WorkspaceRequest, { kind: 'openTerminal' }>

export type TerminalState = 'running' | 'suspended' | 'stopped' | 'exited' | 'failed'
export type TerminalActivity = 'starting' | 'idle' | 'working' | 'needs_input' | 'done'

export type ControlledTerminal = {
  /** The tab's id, which stays the same however often its process starts again. */
  id: string
  /** The process the orchestrator knows as a planner. */
  plannerId?: string
  title: string
  agent: string
  state: TerminalState
  activity?: TerminalActivity
  quietSeconds?: number
  ageSeconds?: number
  isShell: boolean
  /** On the screen right now. */
  isVisible: boolean
  /** The one the person is working in. */
  isInUse: boolean
  /** Started with a message it has not begun to work on. */
  hasPendingMessage: boolean
  gridId?: string
  sessionId?: string
  cwd?: string
}

type Described = { description?: string; describedAt?: string }

export type ControlledGrid = Described & { id: string; name: string }

export type ControlledProject = Described & {
  id: string
  name: string
  folder: string
  grids: ControlledGrid[]
  terminals: ControlledTerminal[]
}

/** An agent in a chat pane, which can put others to work but is not listed as a terminal. */
export type ControlledChat = {
  project: string | null
  /** It runs, its turn is over, it asked nothing and nobody is typing there. */
  isFree: boolean
}

export type ControlledWorkspace = { agents: string[]; projects: ControlledProject[] }
