import { Archive, Eye, EyeOff, Plus } from 'lucide-react'

import type { Group } from '../../lib/types'
import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import { type MenuItem } from './ContextMenu'
import { collectDescendants } from './groupTree'
import type { SidebarMenuDeps } from './sidebarMenus.types'
import { createProjectMenu } from './sidebarProjectMenu'
import { createTerminalMenu } from './sidebarTerminalMenu'

export type { SidebarMenuDeps } from './sidebarMenus.types'

export function createSidebarMenus(deps: SidebarMenuDeps) {
  const { t, actions, openModal, setActiveView } = deps
  const projectMenu = createProjectMenu(deps)

  const groupMenu = (group: Group): MenuItem[] => [
    {
      kind: 'item',
      label: t('ui.workspace.openIndividually'),
      onClick: () => {
        actions.openGroupWorkspace(group.id, 'only')
        setActiveView('workspace')
      },
    },
    {
      kind: 'item',
      label: t('ui.workspace.addToCurrent'),
      onClick: () => {
        actions.openGroupWorkspace(group.id, 'append')
        setActiveView('workspace')
      },
    },
    { kind: 'separator' },
    {
      kind: 'item',
      label: t('ui.sidebar.editNameColor'),
      onClick: () => openModal('editGroup', { groupId: group.id }),
    },
    {
      kind: 'item',
      label: t('ui.sidebar.quickRename'),
      onClick: () => {
        const name = window.prompt(t('ui.sidebar.newNamePrompt'), group.name)?.trim()
        if (name) actions.renameGroup(group.id, name)
      },
    },
    {
      kind: 'item',
      label: t('ui.sidebar.newProjectHere'),
      onClick: () => openModal('newProject', { groupId: group.id, openTerminal: false }),
    },
    {
      kind: 'item',
      label: t('ui.sidebar.createSubgroupHere'),
      onClick: () => openModal('newGroup', { parentGroupId: group.id }),
    },
    {
      kind: 'item',
      label: t('ui.sidebar.designLayout'),
      onClick: () => openModal('layoutDesigner', { kind: 'group', id: group.id }),
    },
    {
      kind: 'item',
      label: group.parentGroupId ? t('ui.sidebar.makeRootGroup') : t('ui.sidebar.moveToOtherGroup'),
      onClick: () => {
        if (group.parentGroupId) {
          actions.moveGroupToParent(group.id, null)
        } else {
          // pick parent — exclude self and descendants
          const allGroups = useProjectsStore.getState().groups
          const descendants = collectDescendants(group.id, allGroups)
          const candidates = allGroups.filter((g) => g.id !== group.id && !descendants.has(g.id))
          if (candidates.length === 0) {
            window.alert(t('ui.sidebar.noEligibleParentGroups'))
            return
          }
          const list = candidates.map((g, i) => `${i + 1}. ${g.name}`).join('\n')
          const pick = window.prompt(
            t('ui.sidebar.moveGroupAsSubgroupOf', { name: group.name, list }),
            '1',
          )
          const idx = pick ? Number(pick) - 1 : -1
          if (idx >= 0 && idx < candidates.length) {
            actions.moveGroupToParent(group.id, candidates[idx].id)
          }
        }
      },
    },
    {
      kind: 'item',
      label: group.collapsed ? t('ui.sidebar.expand') : t('ui.sidebar.collapse'),
      onClick: () => actions.toggleGroupCollapsed(group.id),
    },
    {
      kind: 'item',
      label: t('ui.sidebar.archiveGroup'),
      icon: <Archive size={14} />,
      onClick: () => actions.archiveGroup(group.id),
    },
    {
      kind: 'item',
      label: group.suspended ? t('ui.sidebar.reactivateGroup') : t('ui.sidebar.suspendGroup'),
      onClick: () => {
        if (group.suspended) {
          actions.resumeGroup(group.id)
        } else {
          openModal('suspendGroup', { groupId: group.id })
        }
      },
    },
    { kind: 'separator' },
    {
      kind: 'item',
      label: t('ui.sidebar.deleteGroupKeepProjects'),
      onClick: () => actions.deleteGroup(group.id, 'unassign'),
    },
    {
      kind: 'item',
      label: t('ui.sidebar.deleteGroupAndProjects'),
      danger: true,
      onClick: () => {
        if (
          window.confirm(
            t('ui.sidebar.confirmDeleteGroupCascade', {
              name: group.name,
              count: group.projectIds.length,
            }),
          )
        ) {
          actions.deleteGroup(group.id, 'cascade')
        }
      },
    },
  ]
  const terminalMenu = createTerminalMenu(deps)

  const backgroundMenu = (): MenuItem[] => {
    const hiddenCount = useProjectsStore.getState().projects.filter((p) => p.hidden).length
    const revealed = useUiStore.getState().revealHiddenProjects
    return [
      {
        kind: 'item',
        label: t('ui.sidebar.newProject'),
        icon: <Plus size={14} />,
        onClick: () => openModal('newProject'),
      },
      {
        kind: 'item',
        label: t('ui.sidebar.newGroup'),
        icon: <Plus size={14} />,
        onClick: () => openModal('newGroup'),
      },
      ...(hiddenCount > 0 || revealed
        ? [
            { kind: 'separator' as const },
            {
              kind: 'item' as const,
              label: revealed
                ? t('ui.sidebar.hideHiddenProjects')
                : t('ui.sidebar.revealHiddenProjects', { count: hiddenCount }),
              icon: revealed ? <EyeOff size={14} /> : <Eye size={14} />,
              onClick: () => useUiStore.getState().setRevealHiddenProjects(!revealed),
            },
          ]
        : []),
    ]
  }

  return { projectMenu, groupMenu, terminalMenu, backgroundMenu }
}
