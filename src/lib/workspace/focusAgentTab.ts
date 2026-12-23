import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'

export type AgentTabRef = {
  projectId: string
  terminalId: string
  tabId: string
}

/** Brings a tab on screen and focuses its pane, so its terminal mounts and accepts input. */
export function focusAgentTab({ projectId, terminalId, tabId }: AgentTabRef): void {
  const projects = useProjectsStore.getState()
  projects.setActiveProjectOnly(projectId)
  projects.focusWorkspaceTerminal(projectId, terminalId)
  projects.setActiveTab(projectId, terminalId, tabId)
  const ui = useUiStore.getState()
  ui.setActiveView('workspace')
  ui.setActiveTerminal(projectId, terminalId)
  ui.requestPaneFocus(terminalId)
}
