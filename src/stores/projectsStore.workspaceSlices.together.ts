/** Opens chats picked from several projects together in one new top-bar tab. */
import { nanoid } from 'nanoid'

import { newContainer } from '../lib/terminals/terminalFactory'
import type { WorkspaceContainer, WorkspacePaneRef, WorkspaceTab } from '../lib/types'
import { compositionLabel } from '../lib/workspace/workspaceNavigation'
import type { ProjectsState } from './projectsStore'
import type { WorkspaceSliceCtx } from './projectsStore.workspaceSlices'

type OpenTogetherSlice = Pick<ProjectsState, 'openTerminalsTogether'>

/** One container per project, in the order the projects were first picked. */
function containersFor(state: ProjectsState, panes: WorkspacePaneRef[]): WorkspaceContainer[] {
  const containers: WorkspaceContainer[] = []
  for (const pane of panes) {
    const project = state.projects.find((item) => item.id === pane.projectId)
    if (!project?.terminals.some((terminal) => terminal.id === pane.terminalId)) continue
    const existing = containers.find((container) => container.projectId === project.id)
    if (existing) {
      if (!existing.paneIds.includes(pane.terminalId)) existing.paneIds.push(pane.terminalId)
    } else {
      containers.push(newContainer(project.id, [pane.terminalId], project.layoutMode))
    }
  }
  return containers
}

export function createOpenTogetherSlice({
  navigationUpdate,
  makeSnapshot,
  applyTabNavigation,
}: WorkspaceSliceCtx): OpenTogetherSlice {
  return {
    openTerminalsTogether: (panes) =>
      navigationUpdate((state) => {
        const containers = containersFor(state, panes)
        const first = containers[0]
        if (!first) return
        // Flat puts the picked chats in one grid, without a frame per project
        const snapshot = makeSnapshot(state, containers, first.projectId, null, first.paneIds[0], {
          workspaceGridLayout: undefined,
          workspaceFlat: true,
          fullscreenContainerId: null,
        })
        const now = Date.now()
        const tab: WorkspaceTab = {
          id: nanoid(),
          kind: 'composition',
          label: compositionLabel(snapshot, state.projects),
          snapshot,
          createdAt: now,
          updatedAt: now,
        }
        return applyTabNavigation(state, tab, { addTab: true })
      }),
  }
}
