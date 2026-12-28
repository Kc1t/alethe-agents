import type { Project, Terminal, TerminalCreationPreset } from '../../../lib/types'
import { useProjectsStore } from '../../../stores/projectsStore'

const RECENT_FOLDER_LIMIT = 4
const PANE_NAME_LIMIT = 32

/**
 * Opens a pane that resumes a saved chat. It skips auto-isolation on purpose: agents file their
 * chats by folder, so a fresh worktree would not find the chat.
 */
export function createResumedTerminal(
  projectId: string,
  creation: TerminalCreationPreset & { gridId?: string },
  chat: { id: string; title: string },
): Terminal {
  const { createTerminal, setSubTabSessionId } = useProjectsStore.getState()
  const terminal = createTerminal(projectId, {
    ...creation,
    name: chat.title.slice(0, PANE_NAME_LIMIT) || creation.name,
  })
  setSubTabSessionId(projectId, terminal.id, terminal.activeTabId, chat.id)
  return terminal
}

export function recentTerminalFolders(projects: readonly Project[]): string[] {
  const folders = new Map<string, { path: string; lastUsedAt: number }>()
  for (const candidate of projects) {
    for (const terminal of candidate.terminals) {
      const paths = [terminal.cwd, ...terminal.tabs.map((tab) => tab.cwd)]
      for (const path of paths) {
        const trimmed = path?.trim()
        if (!trimmed) continue
        const key = trimmed.replace(/[\\/]+$/, '').toLowerCase()
        const lastUsedAt = terminal.lastUsedAt ?? 0
        const previous = folders.get(key)
        if (!previous || lastUsedAt > previous.lastUsedAt) {
          folders.set(key, { path: trimmed, lastUsedAt })
        }
      }
    }
  }
  return [...folders.values()]
    .sort((a, b) => b.lastUsedAt - a.lastUsedAt)
    .slice(0, RECENT_FOLDER_LIMIT)
    .map((folder) => folder.path)
}
