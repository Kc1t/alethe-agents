import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import type { ChangeItem } from './gitChanges'
import { absoluteRepoPath } from './gitControl.helpers'

export type ChangeOpeners = {
  openFile: (item: ChangeItem) => void
  openDiff: (item: ChangeItem, staged: boolean) => void
}

export function useChangeOpeners(projectId: string, repoRoot: string): ChangeOpeners {
  const createDiffPane = useProjectsStore((s) => s.createDiffPane)
  const createFilePane = useProjectsStore((s) => s.createFilePane)
  const openPane = useProjectsStore((s) => s.openPane)
  const requestPaneFocus = useUiStore((s) => s.requestPaneFocus)
  const show = (paneId: string) => {
    openPane(projectId, paneId)
    requestPaneFocus(paneId)
  }
  const openFile = (item: ChangeItem) =>
    show(createFilePane(projectId, { filePath: absoluteRepoPath(repoRoot, item.path) }).id)
  return {
    openFile,
    openDiff: (item, staged) =>
      item.untracked
        ? openFile(item)
        : show(createDiffPane(projectId, { filePath: item.path, repoRoot, staged }).id),
  }
}
