import type { ExperimentalAgentPermissionMode } from '../lib/types'

/** `blocked`: an approval request was declined because nobody could answer it. */
export type SandboxNodeStatus = 'starting' | 'idle' | 'working' | 'done' | 'error' | 'blocked'

export type SandboxNode = {
  id: string
  label: string
  role: string
  command: 'shell' | 'claude' | 'codex' | 'opencode'
  extraArgs?: string[]
  initialInput?: string
  cwd?: string
  ptyId: string | null
  appServerId?: string
  jobId?: string
  threadId?: string
  turnId?: string
  transport?: 'pty' | 'app-server'
  /** Permission mode the worker was started with; later turns keep it. */
  permissionMode?: ExperimentalAgentPermissionMode
  parentId?: string
  status: SandboxNodeStatus
  x: number
  y: number
  width: number
  height: number
  color: string
  lastMessage: string | null
  output?: string
  managed?: boolean
}

export type SandboxGroup = {
  id: string
  label: string
  nodeIds: string[]
}

export type SandboxMessage = {
  id: string
  from: string
  to: string
  text: string
  createdAt: number
  state: 'sending' | 'delivered'
}

export type AgentSandboxState = {
  active: boolean
  cwd: string | null
  nodes: SandboxNode[]
  messages: SandboxMessage[]
  groups: SandboxGroup[]
  runningDemo: boolean
  startDemo: (cwd: string) => Promise<void>
  stop: () => void
  moveNode: (id: string, x: number, y: number) => void
  resizeNode: (id: string, width: number, height: number) => void
  clearInitialInput: (id: string) => void
  sendMessage: (from: string, to: string, text: string) => Promise<void>
  syncProjectTerminals: (
    terminals: Array<{
      id: string
      label: string
      command: SandboxNode['command']
      ptyId: string | null
      cwd: string
    }>,
  ) => void
  groupNodes: (nodeIds: string[]) => void
  ungroupNodes: (groupId: string) => void
}

export type SpawnPayload = {
  agent?: string
  task?: string
  cwd?: string
  mode?: 'exec' | 'interactive'
  sandbox_id?: string
  parent_id?: string
  job_id?: string
}
