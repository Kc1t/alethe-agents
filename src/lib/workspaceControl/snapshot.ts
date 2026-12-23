import { useProjectsStore } from '../../stores/projectsStore'
import { type PtyRuntime, useTerminalsStore } from '../../stores/terminalsStore'
import { useUiStore } from '../../stores/uiStore'
import { allAgentTypes } from '../agents/agentProviders'
import { isArchivedGridTerminal, openProjectGrids } from '../layout/projectGrids'
import { ptyLastIoAt } from '../pty/ptyIoClock'
import { computeVisibleFocusedPtyIds } from '../pty/ptyVisibility'
import { peekSession, savedConversationIdFor } from '../sessions/sessionResume'
import { getClaudeSessionTitle, getCodexSessionTitle, ptyExists } from '../tauri'
import { isBackgroundLaunch, startedWithMessage } from '../terminals/agentLaunches'
import { getProjectDefaultCwd } from '../terminals/terminalFactory'
import { isShellAgentType, type Project, type SubTab, type Terminal } from '../types'
import { isAskingThePerson } from './screens'
import type {
  ControlledTerminal,
  ControlledWorkspace,
  TerminalActivity,
  TerminalState,
} from './types'

const BOOT_SECONDS = 10
const QUIET_AFTER_TURN_SECONDS = 4
const PRINTING_SCREEN_AGE_MS = 5_000
// Prompts are typed into agents that take no first message, once they are ready for one.
const TYPED_PROMPT_SECONDS = 130

const titles = new Map<string, string>()

/** Terminals that run something. Files, diffs, boards and Alethe's own helpers are left out. */
export function isControlledPane(terminal: Terminal): boolean {
  return (
    (terminal.kind ?? 'terminal') === 'terminal' &&
    !terminal.gsdSyncViewer &&
    !terminal.ephemeralConflictAgent
  )
}

export function folderOf(project: Project, terminal: Terminal, tab: SubTab): string {
  return tab.cwd.trim() || terminal.cwd.trim() || getProjectDefaultCwd(project)
}

export function conversationOf(tab: SubTab, cwd: string): string | undefined {
  return savedConversationIdFor(peekSession(tab.id), tab.type, cwd) ?? tab.sessionId
}

/** The name the person sees: the one they gave it, or the conversation's own title. */
export async function titleOf(terminal: Terminal, tab: SubTab, cwd: string): Promise<string> {
  if (tab.name !== tab.type) return tab.name
  if (terminal.customName) return terminal.name
  const session = conversationOf(tab, cwd)
  if (!session || (tab.type !== 'claude' && tab.type !== 'codex')) return terminal.name
  const known = titles.get(session)
  if (known) return known
  const asked =
    tab.type === 'claude' ? getClaudeSessionTitle(cwd, session) : getCodexSessionTitle(session)
  const title = await asked.catch(() => null)
  if (title) titles.set(session, title)
  return title ?? terminal.name
}

function stateOf(runtime: PtyRuntime | undefined): TerminalState {
  if (!runtime) return 'stopped'
  if (runtime.parked) return 'suspended'
  if (runtime.status === 'offline') return 'failed'
  return runtime.alive ? 'running' : 'exited'
}

const secondsSince = (time: number) => Math.max(0, Math.round((Date.now() - time) / 1000))

async function activityOf(
  ptyId: string,
  tab: SubTab,
  runtime: PtyRuntime,
  hasPendingMessage: boolean,
  ages: { age: number; quiet: number },
): Promise<TerminalActivity> {
  const isBusy = runtime.status === 'working'
  // Claude blinks a dot while a question waits, so output alone does not mean it works.
  const isPrinting = isBusy && ages.quiet < QUIET_AFTER_TURN_SECONDS
  const maximumAge = isPrinting ? PRINTING_SCREEN_AGE_MS : 0
  if (await isAskingThePerson(ptyId, maximumAge).catch(() => false)) return 'needs_input'
  if (isBusy) return 'working'
  if (tab.initialInput && ages.age < TYPED_PROMPT_SECONDS) return 'starting'
  const isBooting = ages.age < BOOT_SECONDS || ages.quiet < QUIET_AFTER_TURN_SECONDS
  if (hasPendingMessage && isBooting) return 'starting'
  return tab.completionUnread ? 'done' : 'idle'
}

/** The process may have outlived a reload of this window, which then knows nothing about it. */
export async function runtimeOf(ptyId: string | null | undefined): Promise<PtyRuntime | undefined> {
  if (!ptyId) return undefined
  const runtime = useTerminalsStore.getState().byPtyId[ptyId]
  if (runtime || !(await ptyExists(ptyId).catch(() => false))) return runtime
  useTerminalsStore.getState().registerPty(ptyId)
  return useTerminalsStore.getState().byPtyId[ptyId]
}

function isInFront(terminal: Terminal, tab: SubTab): boolean {
  const ui = useUiStore.getState()
  return (
    ui.activeView === 'workspace' &&
    ui.activeTerminal?.terminalId === terminal.id &&
    terminal.activeTabId === tab.id &&
    document.hasFocus()
  )
}

async function controlledTab(
  project: Project,
  terminal: Terminal,
  tab: SubTab,
): Promise<ControlledTerminal> {
  const cwd = folderOf(project, terminal, tab)
  const sessionId = conversationOf(tab, cwd)
  const { ptyId } = tab
  const [title, runtime] = await Promise.all([titleOf(terminal, tab, cwd), runtimeOf(ptyId)])
  const result: ControlledTerminal = {
    id: tab.id,
    title,
    agent: tab.type,
    state: stateOf(runtime),
    isShell: isShellAgentType(tab.type),
    isVisible: false,
    isInUse: false,
    hasPendingMessage: false,
    cwd,
    ...(ptyId ? { plannerId: ptyId } : {}),
    ...(terminal.gridId ? { gridId: terminal.gridId } : {}),
    ...(sessionId ? { sessionId } : {}),
  }
  if (result.state !== 'running' && isBackgroundLaunch(tab.id)) {
    return { ...result, state: 'running', activity: 'starting', hasPendingMessage: true }
  }
  if (!ptyId || !runtime || result.state !== 'running') return result

  const ages = {
    age: secondsSince(runtime.spawnedAt),
    quiet: secondsSince(ptyLastIoAt(ptyId) ?? runtime.lastTransitionAt),
  }
  const hasWorked = runtime.lastTransitionAt !== runtime.spawnedAt
  result.hasPendingMessage =
    !hasWorked && (startedWithMessage(tab.id) || Boolean(tab.initialInput?.trim()))
  result.isVisible =
    document.visibilityState === 'visible' && computeVisibleFocusedPtyIds().onScreen.has(ptyId)
  result.isInUse = isInFront(terminal, tab)
  result.ageSeconds = ages.age
  result.quietSeconds = ages.quiet
  if (!result.isShell) {
    result.activity = await activityOf(ptyId, tab, runtime, result.hasPendingMessage, ages)
  }
  return result
}

function describedFields(source: { description?: string; describedAt?: number }) {
  if (!source.description) return {}
  return {
    description: source.description,
    ...(source.describedAt === undefined
      ? {}
      : { describedAt: new Date(source.describedAt).toISOString().replace(/\.\d+Z$/, 'Z') }),
  }
}

/** Everything the workspace tools know about this computer's projects and terminals. */
export async function workspaceSnapshot(): Promise<ControlledWorkspace> {
  const { projects, preferences } = useProjectsStore.getState()
  const open = projects.filter((project) => !project.archived && project.mode !== 'agentSandbox')
  return {
    agents: allAgentTypes().filter(
      (agent) => isShellAgentType(agent) || preferences.enabledAgents[agent],
    ),
    projects: await Promise.all(
      open.map(async (project) => ({
        id: project.id,
        name: project.name,
        folder: getProjectDefaultCwd(project, projects),
        ...describedFields(project),
        grids: openProjectGrids(project).map((grid) => ({
          id: grid.id,
          name: grid.name,
          ...describedFields(grid),
        })),
        terminals: await Promise.all(
          project.terminals
            .filter((terminal) => isControlledPane(terminal))
            .filter((terminal) => !isArchivedGridTerminal(project, terminal))
            .flatMap((terminal) =>
              terminal.tabs.map((tab) => controlledTab(project, terminal, tab)),
            ),
        ),
      })),
    ),
  }
}
