import { useProjectsStore } from '../../stores/projectsStore'
import { type PtyRuntime, useTerminalsStore } from '../../stores/terminalsStore'
import { readScopedStorage, removeScopedStorage, writeScopedStorage } from '../storageNamespace'
import { isShellAgentType, type Project, type SubTab } from '../types'

export const WORKING_AGENTS_STORAGE_KEY = 'crash-resume:working-agents'

/** Tab ids survive a restart; PTY ids do not, so a resume is addressed by tab. */
export type WorkingAgentRef = {
  projectId: string
  terminalId: string
  tabId: string
}

export function findWorkingAgentTab({
  projectId,
  terminalId,
  tabId,
}: WorkingAgentRef): SubTab | undefined {
  return useProjectsStore
    .getState()
    .projects.find((project) => project.id === projectId)
    ?.terminals.find((terminal) => terminal.id === terminalId)
    ?.tabs.find((tab) => tab.id === tabId)
}

export function workingAgentRefs(
  projects: Project[],
  byPtyId: Record<string, PtyRuntime>,
): WorkingAgentRef[] {
  const refs: WorkingAgentRef[] = []
  for (const project of projects) {
    for (const terminal of project.terminals) {
      for (const tab of terminal.tabs) {
        // Without a saved conversation the agent restarts empty, with nothing to continue.
        if (!tab.ptyId || !tab.sessionId || isShellAgentType(tab.type)) continue
        if (byPtyId[tab.ptyId]?.status !== 'working') continue
        refs.push({ projectId: project.id, terminalId: terminal.id, tabId: tab.id })
      }
    }
  }
  return refs
}

function isWorkingAgentRef(value: unknown): value is WorkingAgentRef {
  if (typeof value !== 'object' || value === null) return false
  const ref = value as Record<string, unknown>
  return (
    typeof ref.projectId === 'string' &&
    typeof ref.terminalId === 'string' &&
    typeof ref.tabId === 'string'
  )
}

/** Reads the agents that were working when the previous run stopped, once. */
export function takeWorkingAgentsSnapshot(): WorkingAgentRef[] {
  const raw = readScopedStorage(WORKING_AGENTS_STORAGE_KEY)
  removeScopedStorage(WORKING_AGENTS_STORAGE_KEY)
  if (!raw) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter(isWorkingAgentRef) : []
  } catch {
    return []
  }
}

/** Keeps the stored list in step with which agents are working, until the returned stop runs. */
export function recordWorkingAgents(): () => void {
  let last = ''
  const write = () => {
    const refs = workingAgentRefs(
      useProjectsStore.getState().projects,
      useTerminalsStore.getState().byPtyId,
    )
    const next = JSON.stringify(refs)
    if (next === last) return
    last = next
    try {
      if (refs.length) writeScopedStorage(WORKING_AGENTS_STORAGE_KEY, next)
      else removeScopedStorage(WORKING_AGENTS_STORAGE_KEY)
    } catch {
      // A full quota only costs the resume offer after a crash.
    }
  }
  write()
  // A conversation id can be saved after the agent started working, so watch both stores.
  const stopTerminals = useTerminalsStore.subscribe(write)
  const stopProjects = useProjectsStore.subscribe(write)
  return () => {
    stopTerminals()
    stopProjects()
  }
}
