import { writePtyChunked, writePtyWithTimeout } from '../../components/XTermView/terminalWrite'
import { useBackgroundTabsStore } from '../../stores/backgroundTabsStore'
import { useProjectsStore } from '../../stores/projectsStore'
import { useTerminalsStore } from '../../stores/terminalsStore'
import { armAgentSubmit } from '../agents/agentCompletionMonitor'
import { deliverOpenCodePrompt, pasteAndSubmit } from '../agents/agentPromptDelivery'
import {
  agentLabel,
  resolveAgentCliCommand,
  resolveUnrestrictedFlag,
} from '../agents/agentProviders'
import { projectGrids } from '../layout/projectGrids'
import { pathSegments } from '../platform/paths'
import { normalizeCwd } from '../platform/platform'
import { wslTargetFor } from '../platform/wsl'
import { noteCodexPaneInput } from '../sessions/codexSessionTracking'
import { isSessionClaimed } from '../sessions/sessionDiscovery'
import {
  cachedCliLauncher,
  codexTrustsFolder,
  findWslCli,
  killPty,
  ptyExists,
  suspendPty,
} from '../tauri'
import {
  type BackgroundLaunch,
  CommandNotFoundError,
  expectLaunch,
  launchOutcome,
} from '../terminals/agentLaunches'
import { getProjectDefaultCwd } from '../terminals/terminalFactory'
import {
  type AgentType,
  isShellAgentType,
  type Project,
  type SubTab,
  type Terminal,
} from '../types'
import { wakeChat } from './chats'
import { announceProject, announceSuspended, announceTerminal } from './notices'
import { isAskingThePerson, screenText, takesBracketedPaste } from './screens'
import { conversationOf, folderOf, isControlledPane, runtimeOf } from './snapshot'
import type { OpenTerminalRequest } from './types'

/** These start on a message given as an argument; the others get it typed once they are ready. */
const TAKES_FIRST_MESSAGE: ReadonlySet<AgentType> = new Set<AgentType>(['claude', 'codex'])
/** In single quotes, because the launch on Windows goes through PowerShell, which drops double ones. */
const CODEX_AUTO_REVIEW = [
  '-c',
  "approval_policy='on-request'",
  '-c',
  "sandbox_mode='workspace-write'",
  '-c',
  "approvals_reviewer='auto_review'",
]
const LAUNCH_WAIT_MS = 20_000
const TYPING_DEADLINE_MS = 20_000
/** OpenCode takes a message a few letters at a time, and a longer one runs out of time. */
const OPENCODE_CHARACTERS = 2_800

type Located = { project: Project; terminal: Terminal; tab: SubTab }

const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms))

function find(tabId: string): Located | undefined {
  for (const project of useProjectsStore.getState().projects) {
    for (const terminal of project.terminals) {
      const tab = terminal.tabs.find((item) => item.id === tabId)
      if (tab && isControlledPane(terminal)) return { project, terminal, tab }
    }
  }
  return undefined
}

function locate(tabId: string): Located {
  const found = find(tabId)
  if (!found) throw new Error(`unknown terminal ${tabId}`)
  return found
}

function projectWith(id: string): Project {
  const project = useProjectsStore.getState().projects.find((item) => item.id === id)
  if (!project) throw new Error(`unknown project ${id}`)
  return project
}

/** Opens the folder as a project without showing it. One already there, archived or not, is reused. */
export function openProject(folder: string, name: string | null): string {
  const store = useProjectsStore.getState()
  const known = store.projects.find((project) => {
    const path = getProjectDefaultCwd(project)
    return path !== '' && normalizeCwd(path) === normalizeCwd(folder)
  })
  if (known) {
    if (known.archived) store.unarchiveProject(known.id)
    return known.id
  }
  const project = store.createProject({
    name: name?.trim() || pathSegments(folder).at(-1) || folder,
    defaultCwd: folder,
  })
  void announceProject(folder)
  return project.id
}

export function openGrid(projectId: string, name: string): string {
  const project = projectWith(projectId)
  const isTaken = projectGrids(project).some(
    (grid) => grid.archived && grid.name.trim().toLowerCase() === name.trim().toLowerCase(),
  )
  if (isTaken) throw new Error('an archived grid already has that name')
  const id = useProjectsStore.getState().createProjectGrid(projectId, name, { background: true })
  if (!id) throw new Error('a grid cannot have that name')
  return id
}

export function describeWork(projectId: string, gridId: string | null, text: string): void {
  projectWith(projectId)
  useProjectsStore.getState().describeProject(projectId, gridId, text)
}

/** Fails before anything is opened, instead of leaving a terminal that cannot start. */
async function requireCli(agent: AgentType, cwd: string): Promise<void> {
  if (isShellAgentType(agent)) return
  const { cliPaths, preferences } = useProjectsStore.getState()
  const command = resolveAgentCliCommand(agent) ?? agent
  const wsl = wslTargetFor(cwd, preferences.enabledFeatures.wsl)
  const found = wsl
    ? await findWslCli(wsl.distro, command)
    : (cliPaths[agent] ?? (await cachedCliLauncher(command)))
  if (!found) throw new CommandNotFoundError(command)
}

/**
 * Waits until the process runs. One that is still waiting for memory, or for its turn to start,
 * starts later with its message, so running out of time is not a failure.
 */
async function started(tabId: string): Promise<void> {
  const failure = await Promise.race([
    launchOutcome(tabId).then(
      () => null,
      (error: Error) => error,
    ),
    sleep(LAUNCH_WAIT_MS).then(() => null),
  ])
  if (failure instanceof CommandNotFoundError) throw failure
  if (failure) throw new Error(`it did not start: ${failure.message}`)
}

/** Nobody watches a Codex opened by an agent, so in a trusted folder it reviews its own approvals. */
async function reviewArgs(agent: AgentType, folder: string): Promise<string[]> {
  const { trustedFolders } = useProjectsStore.getState().preferences.orchestration
  if (agent !== 'codex' || !trustedFolders) return []
  return (await codexTrustsFolder(folder, trustedFolders).catch(() => false))
    ? CODEX_AUTO_REVIEW
    : []
}

export async function openTerminal(request: OpenTerminalRequest): Promise<string> {
  const { agent, message, title, model, gridId } = request
  const project = projectWith(request.projectId)
  const isShell = isShellAgentType(agent)
  if (isShell && message) {
    throw new Error('a shell takes no message: run commands in your own terminal')
  }
  await requireCli(agent, getProjectDefaultCwd(project))

  const { preferences, createAgentTerminal, renameTerminal } = useProjectsStore.getState()
  const unrestricted = preferences.alwaysStartUnrestricted ? resolveUnrestrictedFlag(agent) : null
  const extraArgs = [
    ...(unrestricted ? [unrestricted] : await reviewArgs(agent, getProjectDefaultCwd(project))),
    ...(model ? ['--model', model] : []),
  ]
  const firstMessage = message && TAKES_FIRST_MESSAGE.has(agent) ? message : undefined
  const terminal = await createAgentTerminal(project.id, {
    name: title?.trim() || agentLabel(agent),
    gridId: gridId ?? undefined,
    cwd: '',
    firstTab: {
      type: agent,
      cwd: '',
      extraArgs: extraArgs.length > 0 ? extraArgs : undefined,
      initialInput: message && !firstMessage ? message : undefined,
    },
    background: { firstMessage },
  })
  const tabId = terminal.activeTabId
  const outcome = started(tabId)
  useBackgroundTabsStore.getState().keep({ projectId: project.id, terminalId: terminal.id, tabId })
  if (title?.trim()) renameTerminal(project.id, terminal.id, title.trim())
  await outcome
  void announceTerminal('workspaceControl.opened', locate(tabId))
  return tabId
}

/** Starts a terminal that is not running: its conversation when it has one, with the message. */
async function startAgain({ project, terminal, tab }: Located, message?: string): Promise<void> {
  if (terminal.disabled) throw new Error('the person turned that terminal off')
  const cwd = folderOf(project, terminal, tab)
  const session = conversationOf(tab, cwd)
  if (session && isSessionClaimed(tab.type, cwd, session, tab.id)) {
    throw new Error('its conversation is open in another terminal')
  }
  await requireCli(tab.type, cwd)

  // A process that ended can still hold its id, and would be shown instead of a new one.
  if (tab.ptyId && (await ptyExists(tab.ptyId).catch(() => false))) await killPty(tab.ptyId)
  const launch: BackgroundLaunch = {}
  if (message && TAKES_FIRST_MESSAGE.has(tab.type)) launch.firstMessage = message
  else if (message) {
    useProjectsStore.getState().setSubTabInitialInput(project.id, terminal.id, tab.id, message)
  }
  expectLaunch(tab.id, launch)
  const outcome = started(tab.id)
  useBackgroundTabsStore
    .getState()
    .restart({ projectId: project.id, terminalId: terminal.id, tabId: tab.id })
  await outcome
}

/**
 * Types into an agent that runs, unless doing so could answer a question, interrupt its work or add
 * to what the person is writing there. `onTyped` tells that something did reach the terminal.
 */
async function typeInto(
  ptyId: string,
  agent: AgentType,
  message: string,
  onTyped: () => void = () => undefined,
): Promise<void> {
  // Claude and Codex always take pastes as such; their saved output may no longer say so.
  const isPaste =
    TAKES_FIRST_MESSAGE.has(agent) || (agent !== 'opencode' && (await takesBracketedPaste(ptyId)))
  if (await isAskingThePerson(ptyId)) {
    throw new Error("that agent is waiting for the person's answer: only they can give it")
  }
  if (useTerminalsStore.getState().byPtyId[ptyId]?.status === 'working') {
    throw new Error('that agent started working meanwhile')
  }
  let isFirst = true
  const write = async (data: string) => {
    await writePtyWithTimeout(ptyId, data, isFirst ? 'start' : 'rest')
    isFirst = false
    onTyped()
  }
  if (agent === 'opencode') {
    if (message.length > OPENCODE_CHARACTERS) {
      throw new Error(
        'that is too long to type into OpenCode: write it to a file and send the path of the file',
      )
    }
    const wasTyped = await deliverOpenCodePrompt(message, Date.now() + TYPING_DEADLINE_MS, {
      readScreenText: () => screenText(ptyId),
      write,
      sleep,
      isCancelled: () => useTerminalsStore.getState().byPtyId[ptyId]?.alive !== true,
    })
    if (!wasTyped) throw new Error('the message could not be typed into that terminal')
    armAgentSubmit(ptyId, message)
    return
  }
  useTerminalsStore.getState().recordIo(ptyId)
  await pasteAndSubmit(message, {
    writeChunked: (text) => writePtyChunked(ptyId, text, isPaste, write),
    write,
    sleep,
    beforeEnter: () => {
      armAgentSubmit(ptyId, message)
      if (agent === 'codex') noteCodexPaneInput(ptyId)
    },
    readScreenText: () => screenText(ptyId),
    isAsking: () => isAskingThePerson(ptyId),
  })
}

export async function sendMessage(tabId: string, message: string): Promise<void> {
  const found = locate(tabId)
  const { tab } = found
  if (isShellAgentType(tab.type)) {
    throw new Error('that is a shell, not an agent: run commands in your own terminal')
  }
  const runtime = await runtimeOf(tab.ptyId)
  if (tab.ptyId && runtime?.alive && !runtime.parked) {
    await typeInto(tab.ptyId, tab.type, message)
  } else {
    await startAgain(found, message)
  }
  void announceTerminal('workspaceControl.prompted', found)
}

/**
 * Types a notice for a planner that has nothing to do, and answers whether it did. One that is not
 * running is never started.
 */
export async function wakePlanner(plannerId: string, notice: string): Promise<boolean> {
  const found = find(plannerId)
  if (!found) return wakeChat(plannerId, notice)
  const { ptyId, type } = found.tab
  if (!ptyId || isShellAgentType(type)) return false
  const runtime = await runtimeOf(ptyId)
  if (!runtime?.alive || runtime.parked) return false
  let isTyped = false
  // What was typed in part still counts: typing it all again would leave it there twice.
  await typeInto(ptyId, type, notice, () => {
    isTyped = true
  }).catch((error: unknown) => {
    console.warn('[workspace-control] could not tell a planner:', error)
  })
  return isTyped
}

export async function resumeTerminal(tabId: string): Promise<void> {
  const found = locate(tabId)
  const runtime = await runtimeOf(found.tab.ptyId)
  if (runtime?.alive && !runtime.parked) return
  await startAgain(found)
  void announceTerminal('workspaceControl.resumed', found)
}

/** Suspends the ones still idle, and answers with those whose process did end. */
export async function suspendTerminals(tabIds: string[]): Promise<string[]> {
  const done = await Promise.all(
    tabIds.map(async (tabId) => {
      const { tab } = locate(tabId)
      const runtime = await runtimeOf(tab.ptyId)
      if (!tab.ptyId || !runtime?.alive || runtime.parked || runtime.status === 'working') return []
      if (!(await suspendPty(tab.ptyId).catch(() => false))) return []
      useTerminalsStore.getState().markSuspended(tab.ptyId)
      return [tabId]
    }),
  )
  const suspended = done.flat()
  if (suspended.length > 0) void announceSuspended(suspended.map(locate))
  return suspended
}

export async function readScreen(tabId: string): Promise<string | null> {
  const { tab } = locate(tabId)
  const runtime = await runtimeOf(tab.ptyId)
  if (!tab.ptyId || !runtime) return null
  return (await screenText(tab.ptyId)).trim() || null
}
