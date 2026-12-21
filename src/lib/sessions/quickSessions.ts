import { paneConversation, useChatStore } from '../../stores/chatStore'
import {
  getProjectDefaultCwd,
  selectActiveProject,
  useProjectsStore,
} from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import { agentLabel } from '../agents/agentProviders'
import { getLocale, translate } from '../i18n'
import { activeProjectGrid, DEFAULT_GRID_ID } from '../layout/projectGrids'
import type { ChatAgent, Project } from '../types'
import { focusPane } from '../workspace/paneActions'

export function visibleGridId(project: Project): string | undefined {
  const id = activeProjectGrid(project).id
  return id === DEFAULT_GRID_ID ? undefined : id
}

/** Opens a new chat pane in a project and returns its id, or null when the project is gone. */
export function openChatPane(
  projectId: string,
  options: { agent?: ChatAgent; model?: string; cwd?: string; gridId?: string } = {},
): string | null {
  const projects = useProjectsStore.getState()
  const project = projects.projects.find((item) => item.id === projectId)
  if (!project) return null
  const chat = useChatStore.getState()
  const cwd = options.cwd || getProjectDefaultCwd(project, projects.projects)
  const conversationId = chat.createConversation({
    agent: options.agent ?? chat.draftAgent,
    model: options.model,
    cwd,
    projectId,
  })
  const pane = projects.createChatPane(projectId, {
    conversationId,
    name: translate(getLocale(), 'chatMode.new'),
    cwd,
    gridId: options.gridId ?? visibleGridId(project),
  })
  useUiStore.getState().setActiveView('workspace')
  return pane.id
}

export function duplicateTerminal(projectId: string, terminalId: string): boolean {
  const projects = useProjectsStore.getState()
  const project = projects.projects.find((item) => item.id === projectId)
  const terminal = project?.terminals.find((item) => item.id === terminalId)
  if (!project || !terminal) return false
  if (terminal.kind === 'chat') {
    const conv = useChatStore
      .getState()
      .conversations.find((item) => item.id === terminal.chatConversationId)
    openChatPane(projectId, {
      agent: conv?.agent,
      model: conv?.model,
      cwd: conv?.cwd ?? terminal.cwd,
      gridId: terminal.gridId,
    })
    return true
  }
  if (terminal.kind && terminal.kind !== 'terminal') return false
  const tab = terminal.tabs.find((item) => item.id === terminal.activeTabId) ?? terminal.tabs[0]
  if (!tab) return false
  void projects
    .createAgentTerminal(projectId, {
      name: terminal.customName ? terminal.name : agentLabel(tab.type),
      gridId: terminal.gridId,
      cwd: tab.cwd || terminal.cwd,
      firstTab: {
        type: tab.type,
        cwd: tab.cwd || terminal.cwd,
        extraArgs: tab.extraArgs?.slice(),
        runAsAdmin: tab.runAsAdmin,
        runtimeProfile: tab.runtimeProfile,
      },
    })
    .catch((error) => {
      useUiStore.getState().pushToast({
        title: translate(getLocale(), 'term.repeatCreationFailed'),
        body: String(error),
      })
    })
  return true
}

/** Where a quick shell opens: a project and a folder in it. */
export type QuickShellTarget = { projectId: string | null; cwd: string }

/**
 * Opens a plain shell in a new pane next to the others and focuses it. With a target it opens in
 * that folder of that project; a target with no project (a scratch chat), or none at all, opens
 * in the active project's folder, since moving a project's default folder elsewhere would stick.
 */
export function openQuickShell(target?: QuickShellTarget): boolean {
  const projects = useProjectsStore.getState()
  const own = projects.projects.find((item) => item.id === target?.projectId)
  const project = own ?? selectActiveProject(projects)
  if (!project) {
    const locale = getLocale()
    useUiStore.getState().pushToast({
      title: translate(locale, 'chatMode.quickShell'),
      body: translate(locale, 'chatMode.quickShellNoProject'),
    })
    return false
  }
  const cwd = (own && target?.cwd) || getProjectDefaultCwd(project, projects.projects)
  const terminal = projects.createTerminal(project.id, {
    name: agentLabel('shell'),
    cwd,
    gridId: visibleGridId(project),
    firstTab: { type: 'shell', cwd },
  })
  projects.openProjectWorkspace(project.id)
  useUiStore.getState().setActiveView('workspace')
  focusPane({ projectId: project.id, terminalId: terminal.id })
  return true
}

/** The quick shell shortcut: the focused chat's folder in the chat view, else the active project. */
export function openQuickShellHere(): boolean {
  if (useUiStore.getState().activeView !== 'chat') return openQuickShell()
  const chats = useChatStore.getState()
  const id = paneConversation(chats, chats.focusedPane)
  const conv = chats.conversations.find((item) => item.id === id)
  return openQuickShell(conv ? { projectId: conv.projectId, cwd: conv.cwd } : undefined)
}
