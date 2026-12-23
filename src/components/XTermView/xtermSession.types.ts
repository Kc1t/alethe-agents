import type { FitAddon } from '@xterm/addon-fit'
import type { Terminal } from '@xterm/xterm'
import type { Dispatch, MutableRefObject, SetStateAction } from 'react'

import type { AgentCompletionLease } from '../../lib/agents/agentCompletionMonitor'
import type { SessionDiscoveryPolling } from '../../lib/sessions/sessionDiscoveryPolling'
import type { AgentRuntimeProfile, AgentType, Theme } from '../../lib/types'
import type { HorizontalScrollGuard } from './terminalHorizontalScroll'
import type { TerminalKeyHandlerDeps } from './terminalKeyHandler'
import type { DetectedTerminalLink } from './terminalLinks'
import type { LinkActionState } from './xtermThemes'

export type BootPhase = 'preparing' | 'queued' | 'spawning' | 'attaching' | 'ready'

export type UseXtermSessionParams = {
  ptyId: string
  command?: AgentType | null
  cwd?: string | null
  extraArgs?: string[]
  runAsAdmin?: boolean
  initialInput?: string
  sessionId?: string
  env?: Record<string, string>
  graphifyRepo?: string | null

  gsdWatcherEnabled?: boolean

  trustSessionId?: boolean

  readOnly?: boolean
  /** The user asked to resume this parked pane; without it a remount keeps the pane parked. */
  resumeParked?: boolean
  runtimeProfile: AgentRuntimeProfile
  useRouter9?: boolean
  terminalTheme: Theme
  cliPathOverride: string | null
  sessionPersistenceKey: string
  retryKey: number
  containerRef: MutableRefObject<HTMLDivElement | null>
  terminalRef: MutableRefObject<Terminal | null>
  ptyIdRef: MutableRefObject<string | null>
  ctrlCStreakRef: TerminalKeyHandlerDeps['ctrlCStreakRef']
  linkActionsRef: MutableRefObject<LinkActionState | null>
  spawnedAtRef: MutableRefObject<number>
  usedResumeRef: MutableRefObject<boolean>
  earlyExitRetriedRef: MutableRefObject<boolean>
  forceFreshRef: MutableRefObject<boolean>
  previousSessionIdsRef: MutableRefObject<string[] | undefined>
  onSpawnedRef: MutableRefObject<((id: string) => void) | undefined>
  onSessionIdRef: MutableRefObject<((id: string | undefined) => void) | undefined>
  onInitialInputSentRef: MutableRefObject<(() => void) | undefined>
  onExitRef: MutableRefObject<((code: number | null) => void) | undefined>
  onLaunchErrorRef: MutableRefObject<((error: unknown) => void) | undefined>
  onAgentCompleteRef: MutableRefObject<(() => void) | undefined>
  setBootPhase: Dispatch<SetStateAction<BootPhase>>
  setMemoryWait?: Dispatch<
    SetStateAction<{ availableMb: number; waitedMs: number; thresholdMb: number } | null>
  >
  setCommandNotFound: Dispatch<SetStateAction<string | null>>
  setLinkActions: Dispatch<SetStateAction<LinkActionState | null>>
  setRetryKey: Dispatch<SetStateAction<number>>
  setDropActive: Dispatch<SetStateAction<boolean>>
  showLinkActionsMenu: (event: MouseEvent, link: DetectedTerminalLink) => void
  recordPromptInput: (data: string) => boolean
  navigateHistory: (direction: 'up' | 'down') => void
}

/** What the visibility effect asks of the mounted terminal. */
export type XtermPanelSync = {
  catchUp: () => Promise<boolean>
  resync: () => Promise<void>
  hidden: () => void
}

/** Mutable values that several parts of one terminal mount read and write. */
export type XtermSessionState = {
  disposed: boolean
  sessionDiscovery: SessionDiscoveryPolling | null
  unlistenData: (() => void) | null
  unlistenActivity: (() => void) | null
  unlistenExit: (() => void) | null
  unlistenDragDrop: (() => void) | null
  unlistenSessionHook: (() => void) | null
  attachedSessionId: string | undefined
  attachedPtyId: string
  resizeTimer: number | null
  pendingWrites: string[]
  pendingWriteLength: number
  pendingWriteDrainResolvers: Array<() => void>
  completionMonitor: AgentCompletionLease | null
  unregisterAgentInput: (() => void) | null
  queuedInput: string
  inputWriteChain: Promise<void>
  initialInputInFlight: boolean
}

/** One mount of the terminal: its params, DOM, xterm instance and shared state. */
export type XtermSessionScope = {
  params: UseXtermSessionParams
  container: HTMLDivElement
  terminal: Terminal
  fitAddon: FitAddon
  horizontalScroll: HorizontalScrollGuard
  state: XtermSessionState
  emitSessionId: ((id: string | undefined) => void) | undefined
  isPanelVisibleRef: MutableRefObject<boolean>
  isPanelOnScreenRef: MutableRefObject<boolean>
}
