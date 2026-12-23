/** Opens a file inside Alethe: markdown in the right-sidebar reader, other text in a file pane. */
import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import { projectPath } from '../projects/projectSync'
import { openInVscode } from '../tauri'
import { type FileOpenProject, type FileOpenRoute, routeFileOpen } from './fileOpenRoute'

/** Where the request came from: the chat's workspace pane, or a standalone chat's project. */
export type FileOpenHost = {
  /** The chat's own workspace pane, when the chat is one; the file pane opens beside it. */
  paneId: string | null
  /** The conversation's project, used when the chat is not a workspace pane. */
  projectId: string | null
}

export function openPathInVscode(path: string): void {
  void openInVscode(path).catch((error: unknown) =>
    console.warn('[files] open in VS Code failed', error),
  )
}

/** Resolves where `path` should open, given the chat that asked for it. */
export function resolveFileOpen(path: string, host: FileOpenHost): FileOpenRoute {
  const { projects } = useProjectsStore.getState()
  const owner = host.paneId
    ? projects.find((project) => project.terminals.some((pane) => pane.id === host.paneId))
    : undefined
  const candidates: FileOpenProject[] = projects.map((project) => ({
    id: project.id,
    path: projectPath(project),
    terminals: project.terminals,
  }))
  return routeFileOpen({
    path,
    hostProjectId: owner?.id ?? host.projectId,
    projects: candidates,
  })
}

/**
 * Opens an absolute `path` in Alethe and falls back to VS Code for binary files and for paths no
 * project can host. A chat that is a workspace pane gets the file pane in its own grid, in the tab
 * on screen. A standalone chat (the Chat view) gets it in the project's own workspace tab, and the
 * app switches to the workspace so the file is visible; markdown stays beside the chat either way.
 */
export function openFileInApp(path: string, host: FileOpenHost): void {
  const route = resolveFileOpen(path, host)
  if (route.kind === 'vscode') {
    openPathInVscode(route.path)
    return
  }
  if (route.kind === 'markdownSidebar') {
    useUiStore.getState().openMarkdownSidebar(route.path)
    useProjectsStore.getState().setPreferences({ rightSidebarVisible: true })
    return
  }
  const store = useProjectsStore.getState()
  const ui = useUiStore.getState()
  const chatPane = host.paneId
    ? store.projects
        .find((project) => project.id === route.projectId)
        ?.terminals.find((pane) => pane.id === host.paneId)
    : undefined
  const besideChat = chatPane !== undefined
  let paneId = route.reusePaneId
  if (paneId) {
    if (besideChat) store.openPane(route.projectId, paneId)
    else store.openPaneInProjectTab(route.projectId, paneId)
  } else {
    paneId = store.createFilePane(route.projectId, {
      filePath: route.path,
      gridId: chatPane?.gridId,
      inProjectTab: !besideChat,
    }).id
    if (besideChat) useProjectsStore.getState().openPane(route.projectId, paneId)
  }
  if (!besideChat) ui.setActiveView('workspace')
  ui.setActiveTerminal(route.projectId, paneId)
  ui.requestPaneFocus(paneId)
}
