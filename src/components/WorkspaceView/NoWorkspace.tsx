import type { ReactElement } from 'react'

import { useT } from '../../lib/i18n'
import type { Group, Project } from '../../lib/types'
import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import styles from './NoWorkspace.module.css'
import { StartProject } from './StartProject'
import { type WorkspaceEmptyAction, WorkspaceEmptyState } from './WorkspaceEmptyState'
import { collectGroupProjectIds } from './workspaceView.helpers'

function EmptyGroup({ group }: { group: Group }): ReactElement {
  const t = useT()
  const openGroupWorkspace = useProjectsStore((s) => s.openGroupWorkspace)
  const projects = useProjectsStore((s) => s.projects)
  const groups = useProjectsStore((s) => s.groups)
  const openModal = useUiStore((s) => s.openModal_)
  const inGroup = collectGroupProjectIds(group.id, groups)
  const hasPanes = projects.some((one) => inGroup.has(one.id) && one.terminals.length > 0)
  const create: WorkspaceEmptyAction = {
    label: t('ws.emptyNewProject'),
    shortcut: 'Ctrl+Alt+P',
    onClick: () => openModal('newProject', { groupId: group.id }),
  }
  const find: WorkspaceEmptyAction = {
    label: t('ws.emptyFindJump'),
    shortcut: 'Ctrl+P',
    onClick: () => openModal('findJump'),
  }
  const open: WorkspaceEmptyAction = {
    label: t('ws.emptyOpenGroup'),
    onClick: () => openGroupWorkspace(group.id, 'only'),
  }
  return (
    <WorkspaceEmptyState
      title={t('ws.emptyGroupTitle')}
      description={t(hasPanes ? 'ws.emptyGroupClosed' : 'ws.emptyGroupDesc')}
      actions={hasPanes ? [open, create, find] : [create, find]}
    />
  )
}

function EmptyProject({
  project,
  onAddTerminal,
}: {
  project: Project
  onAddTerminal: () => void
}): ReactElement {
  const t = useT()
  const openContainerWithAllPanes = useProjectsStore((s) => s.openContainerWithAllPanes)
  const openModal = useUiStore((s) => s.openModal_)
  const add: WorkspaceEmptyAction = {
    label: t('ws.emptyNewTerminal'),
    shortcut: 'Ctrl+T',
    onClick: onAddTerminal,
  }
  const content: WorkspaceEmptyAction = {
    label: t('ws.emptyAddContent'),
    shortcut: 'Ctrl+Shift+A',
    onClick: () => openModal('addContent', { projectId: project.id }),
  }
  const open: WorkspaceEmptyAction = {
    label: t('ws.emptyOpenPanes'),
    onClick: () => openContainerWithAllPanes(project.id),
  }
  const closed = project.terminals.length > 0
  return (
    <WorkspaceEmptyState
      title={t(closed ? 'ws.emptyContainerTitle' : 'ws.emptyTerminalTitle')}
      description={t(closed ? 'ws.emptyContainerDesc' : 'ws.emptyTerminalDesc')}
      actions={closed ? [open, add, content] : [add, content]}
    />
  )
}

type Props = {
  project: Project | null
  group: Group | null
  onAddTerminal: () => void
}

/** What the workspace shows with nothing open: in a group, in a project, or without either. */
export function NoWorkspace({ project, group, onAddTerminal }: Props): ReactElement {
  return (
    <div className={styles.emptyShell}>
      {group ? (
        <EmptyGroup group={group} />
      ) : project ? (
        <EmptyProject project={project} onAddTerminal={onAddTerminal} />
      ) : (
        <StartProject onUseForm={onAddTerminal} />
      )}
    </div>
  )
}
