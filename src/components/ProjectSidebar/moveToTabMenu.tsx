import { ArrowRightFromLine, SquarePlus } from 'lucide-react'

import type { TFunction } from '../../lib/i18n'
import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import type { MenuItem } from './ContextMenu'

function showWorkspace(): void {
  useUiStore.getState().setActiveView('workspace')
}

/**
 * "Move to tab" (the other open workspace tabs, by the name their tab shows) and "Move to new tab"
 * for one pane. The pane leaves the open tab and the workspace follows it.
 */
export function moveToTabMenuItems(
  t: TFunction,
  projectId: string,
  paneId: string,
  iconSize: number,
): MenuItem[] {
  const { workspace } = useProjectsStore.getState()
  const others = workspace.tabs.filter((tab) => tab.id !== workspace.activeTabId)
  const items: MenuItem[] = []
  if (others.length > 0)
    items.push({
      kind: 'submenu',
      label: t('ui.workspace.moveToTab'),
      icon: <ArrowRightFromLine size={iconSize} />,
      items: others.map((tab) => ({
        kind: 'item' as const,
        label: tab.label,
        onClick: () => {
          useProjectsStore.getState().movePaneToTab(projectId, paneId, tab.id)
          showWorkspace()
        },
      })),
    })
  items.push({
    kind: 'item',
    label: t('ui.workspace.moveToNewTab'),
    icon: <SquarePlus size={iconSize} />,
    onClick: () => {
      useProjectsStore.getState().movePaneToNewTab(projectId, paneId)
      showWorkspace()
    },
  })
  return items
}
