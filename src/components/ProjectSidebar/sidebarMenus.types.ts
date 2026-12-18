import type { useT } from '../../lib/i18n'
import type { Group } from '../../lib/types'
import type { useProjectsStore } from '../../stores/projectsStore'
import type { useUiStore } from '../../stores/uiStore'

type ProjectsState = ReturnType<typeof useProjectsStore.getState>
type UiState = ReturnType<typeof useUiStore.getState>

export type MenuActions = Pick<
  ProjectsState,
  | 'openProjectWorkspace'
  | 'addProjectToWorkspace'
  | 'renameProject'
  | 'archiveProject'
  | 'moveProjectToGroup'
  | 'setProjectDisabled'
  | 'setProjectHidden'
  | 'deleteProject'
  | 'createGraphifyPane'
  | 'createOrchestratorPane'
  | 'openGroupWorkspace'
  | 'renameGroup'
  | 'moveGroupToParent'
  | 'toggleGroupCollapsed'
  | 'archiveGroup'
  | 'resumeGroup'
  | 'deleteGroup'
  | 'focusWorkspaceTerminal'
  | 'openTerminalWorkspace'
  | 'addTerminalToWorkspace'
  | 'renameTerminal'
  | 'togglePane'
  | 'minimizePane'
  | 'setTerminalDisabled'
  | 'killTerminal'
  | 'setLaneVisible'
  | 'setTerminalRemoteShared'
  | 'deleteTerminal'
  | 'deleteTerminalWithWorktreeCleanup'
  | 'setPreferences'
>

export type SidebarMenuDeps = {
  t: ReturnType<typeof useT>
  graphifyEnabled: boolean
  orchestratorEnabled: boolean
  browserEnabled: boolean
  groups: Group[]
  openPaneSets: Record<string, Set<string>>
  actions: MenuActions
  openModal: UiState['openModal_']
  setActiveView: UiState['setActiveView']
  setActiveTerminal: UiState['setActiveTerminal']
  setFocusedTerminal: UiState['setFocusedTerminal']
  requestPaneFocus: UiState['requestPaneFocus']
  openMarkdownSidebar: UiState['openMarkdownSidebar']
}
