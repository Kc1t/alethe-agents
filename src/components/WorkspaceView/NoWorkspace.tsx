import { FolderOpen, FolderPlus } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'

import { useT } from '../../lib/i18n'
import { pickDirectory } from '../../lib/platform/dialog'
import type { AgentType, Group, Project } from '../../lib/types'
import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import { AgentIcon } from '../icons/AgentIcons'
import styles from './NoWorkspace.module.css'
import { type WorkspaceEmptyAction, WorkspaceEmptyState } from './WorkspaceEmptyState'
import { collectGroupProjectIds } from './workspaceView.helpers'

export function NoWorkspace({
  project,
  group,
  onAddTerminal,
}: {
  project: Project | null
  group: Group | null
  onAddTerminal: (defaultCwd?: string) => void
}) {
  const t = useT()
  const openContainerWithAllPanes = useProjectsStore((s) => s.openContainerWithAllPanes)
  const openGroupWorkspace = useProjectsStore((s) => s.openGroupWorkspace)
  const createProject = useProjectsStore((s) => s.createProject)
  const createTerminal = useProjectsStore((s) => s.createTerminal)
  const openTerminalWorkspace = useProjectsStore((s) => s.openTerminalWorkspace)
  const setGraphifyEnabled = useProjectsStore((s) => s.setGraphifyEnabled)
  const [folder, setFolder] = useState('')
  const [graphifyEnabled, setGraphifyEnabledState] = useState(false)
  const enabledAgents = useProjectsStore((s) => s.preferences.enabledAgents)
  const terminalTheme = useProjectsStore(
    (s) => s.preferences.terminalTheme ?? s.preferences.uiTheme,
  )
  const allProjects = useProjectsStore((s) => s.projects)
  const allGroups = useProjectsStore((s) => s.groups)
  const openModal = useUiStore((s) => s.openModal_)
  const quickAgents = useMemo(
    () =>
      (
        ['claude', 'codex', 'cursor', 'antigravity', 'opencode', 'shell', 'wsl'] as AgentType[]
      ).filter((agent) => enabledAgents[agent]),
    [enabledAgents],
  )
  const [quickAgent, setQuickAgent] = useState<AgentType>('claude')

  useEffect(() => {
    if (!project) return
    const projectFolder = project.defaultCwd || project.terminals[0]?.cwd || ''
    if (projectFolder) setFolder(projectFolder)
  }, [project])

  useEffect(() => {
    if (!quickAgents.includes(quickAgent)) setQuickAgent(quickAgents[0] ?? 'shell')
  }, [quickAgent, quickAgents])

  const browseFolder = async () => {
    const selected = await pickDirectory({ defaultPath: folder || undefined })
    if (selected) setFolder(selected)
  }

  const openFolderAsProject = () => {
    const cwd = folder.trim()
    if (!cwd) return
    const normalized = cwd.replace(/[\\/]+$/, '')
    const name = normalized.split(/[\\/]/).filter(Boolean).pop() || normalized
    const existingProjectFolder = project?.defaultCwd || project?.terminals[0]?.cwd
    if (
      project &&
      existingProjectFolder?.replace(/[\\/]+$/, '').toLowerCase() === normalized.toLowerCase()
    ) {
      const terminal = createTerminal(project.id, {
        name: quickAgent[0].toUpperCase() + quickAgent.slice(1),
        cwd,
        firstTab: { type: quickAgent, cwd, runtimeProfile: 'lean' },
      })
      openTerminalWorkspace(project.id, terminal.id)
      return
    }
    const createdProject = createProject({ name, defaultCwd: cwd })
    if (graphifyEnabled) setGraphifyEnabled(createdProject.id, true)
    const terminal = createTerminal(createdProject.id, {
      name: quickAgent[0].toUpperCase() + quickAgent.slice(1),
      cwd,
      firstTab: { type: quickAgent, cwd, runtimeProfile: 'lean' },
    })
    openTerminalWorkspace(createdProject.id, terminal.id)
  }
  if (group) {
    const projectIds = collectGroupProjectIds(group.id, allGroups)
    const hasPanes = allProjects.some(
      (candidate) => projectIds.has(candidate.id) && candidate.terminals.length > 0,
    )
    const actions: WorkspaceEmptyAction[] = [
      ...(hasPanes
        ? [
            {
              label: t('ws.emptyOpenGroup'),
              onClick: () => openGroupWorkspace(group.id, 'only'),
            },
          ]
        : []),
      {
        label: t('ws.emptyNewProject'),
        shortcut: 'Ctrl+Alt+P',
        onClick: () => openModal('newProject', { groupId: group.id }),
      },
      {
        label: t('ws.emptyFindJump'),
        shortcut: 'Ctrl+P',
        onClick: () => openModal('findJump'),
      },
    ]
    return (
      <div className={styles.emptyShell}>
        <WorkspaceEmptyState actions={actions} />
      </div>
    )
  }
  if (!project) {
    return (
      <div className={styles.emptyShell}>
        <div className={styles.emptyProjectCard}>
          <div className={styles.emptyProjectIntro}>
            <div className={styles.emptyProjectIcon}>
              <FolderPlus size={22} />
            </div>
            <strong>{t('ws.emptyProjectTitle')}</strong>
            <span>{t('ws.emptyProjectDesc')}</span>
          </div>
          <div className={styles.emptyFolderLabel}>{t('ws.emptyAgentLabel')}</div>
          <div className={styles.emptyAgentGrid}>
            {quickAgents.map((agent) => (
              <button
                key={agent}
                type="button"
                className={`${styles.emptyAgentButton} ${quickAgent === agent ? styles.emptyAgentButtonActive : ''}`}
                onClick={() => setQuickAgent(agent)}
              >
                <AgentIcon type={agent} size={15} theme={terminalTheme} />
                <span>{agent[0].toUpperCase() + agent.slice(1)}</span>
              </button>
            ))}
          </div>
          <div className={styles.emptyFolderLabel}>{t('ws.emptyFolderLabel')}</div>
          <div className={styles.emptyFolderRow}>
            <button
              type="button"
              className={styles.emptyFolderButton}
              onClick={() => void browseFolder()}
            >
              <FolderOpen size={14} />
              <span title={folder || undefined}>{folder || t('ws.emptyFolderPlaceholder')}</span>
            </button>
            <button
              type="button"
              className={styles.emptyFolderAction}
              disabled={!folder.trim()}
              onClick={openFolderAsProject}
            >
              {t('ws.emptyFolderAction')}
            </button>
          </div>
          <label className={styles.emptyGraphifyToggle}>
            <input
              type="checkbox"
              checked={graphifyEnabled}
              onChange={(event) => setGraphifyEnabledState(event.target.checked)}
            />
            <span>{t('project.graphifyEnabled')}</span>
          </label>
          <button
            type="button"
            className={styles.emptySecondaryAction}
            onClick={() => onAddTerminal(folder.trim() || undefined)}
          >
            {t('ws.emptyModalAction')}
          </button>
        </div>
      </div>
    )
  }
  const projectActions: WorkspaceEmptyAction[] = [
    ...(project.terminals.length > 0
      ? [
          {
            label: t('ws.emptyOpenPanes'),
            onClick: () => openContainerWithAllPanes(project.id),
          },
        ]
      : []),
    {
      label: t('ws.emptyNewTerminal'),
      shortcut: 'Ctrl+T',
      onClick: () => onAddTerminal(),
    },
    {
      label: t('ws.emptyAddContent'),
      shortcut: 'Ctrl+Shift+A',
      onClick: () => openModal('addContent', { projectId: project.id }),
    },
  ]
  return (
    <div className={styles.emptyShell}>
      <WorkspaceEmptyState actions={projectActions} />
    </div>
  )
}
