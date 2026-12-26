import { flushProjectsState, useProjectsStore } from '../../stores/projectsStore'
import { agentLabel } from '../agents/agentProviders'
import { ptyExists, type RemoteV2CreateSessionEvent, type RemoteV2OpenSessionEvent } from '../tauri'
import { getProjectDefaultCwd } from '../terminals/terminalFactory'

/** How long a pane gets to mount and start its terminal before an exited one is restarted. */
export const REMOTE_V2_RESTART_DELAY_MS = 1500
const RESTART_REQUEST_EVENT = 'alethe:terminal-restart-request'

/**
 * Creates the agent tab a paired phone asked for and returns the tab id, which is the session
 * id the phone follows. The task is typed as the agent's first message. A separate branch, or a
 * project that always isolates agents, gets a worktree of its own.
 */
export async function createRemoteV2Session(event: RemoteV2CreateSessionEvent): Promise<string> {
  const store = useProjectsStore.getState()
  const project = store.projects.find((candidate) => candidate.id === event.projectId)
  if (!project) throw new Error('The project is no longer in the workspace')
  if (!store.preferences.enabledAgents[event.agent]) {
    throw new Error(`${agentLabel(event.agent)} is turned off on this computer`)
  }
  const cwd = getProjectDefaultCwd(project, store.projects)
  const terminal = await store.createAgentTerminal(project.id, {
    name: agentLabel(event.agent),
    cwd,
    firstTab: {
      type: event.agent,
      cwd,
      extraArgs: event.extraArgs.length > 0 ? event.extraArgs : undefined,
      initialInput: event.task.trim() || undefined,
    },
    isolate: event.separateBranch || Boolean(project.autoWorktree),
  })
  // The PTY spawns once its pane mounts, so the desktop shows it.
  useProjectsStore.getState().openTerminalWorkspace(project.id, terminal.id)
  // The phone's session list is read from projects.json; skip the save debounce.
  await flushProjectsState()
  const tab = terminal.tabs[0]
  if (!tab) throw new Error('The new terminal has no tab')
  return tab.id
}

/**
 * Shows a tab whose terminal is closed so it starts again, resuming its conversation. A pane
 * that was already showing the exited process is restarted the way its Restart button does.
 * Returns false when the tab is gone.
 */
export function openRemoteV2Session(
  event: RemoteV2OpenSessionEvent,
  schedule: (run: () => void, delayMs: number) => void = (run, delayMs) =>
    void window.setTimeout(run, delayMs),
): boolean {
  const store = useProjectsStore.getState()
  const project = store.projects.find((candidate) => candidate.id === event.projectId)
  const terminal = project?.terminals.find((candidate) => candidate.id === event.terminalId)
  const tab = terminal?.tabs.find((candidate) => candidate.id === event.tabId)
  if (!project || !terminal || !tab) return false
  store.setActiveTab(project.id, terminal.id, tab.id)
  store.openTerminalWorkspace(project.id, terminal.id)
  schedule(() => {
    const ptyId = useProjectsStore
      .getState()
      .projects.find((candidate) => candidate.id === project.id)
      ?.terminals.find((candidate) => candidate.id === terminal.id)
      ?.tabs.find((candidate) => candidate.id === tab.id)?.ptyId
    if (!ptyId) return
    void ptyExists(ptyId).then((alive) => {
      if (alive) return
      window.dispatchEvent(
        new CustomEvent(RESTART_REQUEST_EVENT, { detail: { terminalId: terminal.id } }),
      )
    })
  }, REMOTE_V2_RESTART_DELAY_MS)
  return true
}
