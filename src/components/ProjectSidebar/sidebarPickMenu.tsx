import { LayoutGrid, Plus, X } from 'lucide-react'

import { useProjectsStore } from '../../stores/projectsStore'
import { isSamePane, useSidebarPickStore } from '../../stores/sidebarPickStore'
import { type MenuItem } from './ContextMenu'
import type { SidebarMenuDeps } from './sidebarMenus.types'

/** The menu for a right-click on a chat picked with others; null when it is not one of them. */
export function pickedChatsMenu(
  { t, setActiveView }: Pick<SidebarMenuDeps, 't' | 'setActiveView'>,
  projectId: string,
  terminalId: string,
): MenuItem[] | null {
  const { picked, clear } = useSidebarPickStore.getState()
  if (picked.length < 2 || !picked.some((item) => isSamePane(item, { projectId, terminalId }))) {
    return null
  }
  const count = picked.length
  return [
    {
      kind: 'item',
      label: t('ui.sidebar.openPickedTogether', { count }),
      icon: <LayoutGrid size={14} />,
      onClick: () => {
        useProjectsStore.getState().openTerminalsTogether(picked)
        clear()
        setActiveView('workspace')
      },
    },
    {
      kind: 'item',
      label: t('ui.sidebar.addPickedToCurrent', { count }),
      icon: <Plus size={14} />,
      onClick: () => {
        const { addTerminalToWorkspace } = useProjectsStore.getState()
        for (const pane of picked) addTerminalToWorkspace(pane.projectId, pane.terminalId)
        clear()
        setActiveView('workspace')
      },
    },
    { kind: 'separator' },
    {
      kind: 'item',
      label: t('ui.sidebar.clearPicked'),
      icon: <X size={14} />,
      onClick: clear,
    },
  ]
}
