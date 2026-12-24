import {
  Archive,
  Download,
  Eye,
  EyeOff,
  FolderOpen,
  Globe2,
  Layout,
  MoveRight,
  Pencil,
  Plus,
  Power,
  Trash2,
  Upload,
  Workflow,
} from 'lucide-react'

import { pickFile, saveFile } from '../../lib/platform/dialog'
import { groupMoveTargets } from '../../lib/sidebar/groupMoveTargets'
import { exportTextFile, readTextFile } from '../../lib/tauri'
import type { Project, Terminal } from '../../lib/types'
import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import { type MenuItem } from './ContextMenu'
import type { SidebarMenuDeps } from './sidebarMenus.types'

function visibleProjectTerminals(project: Project): Terminal[] {
  return project.terminals.filter((term) => !term.gsdSyncViewer)
}
export function createProjectMenu(deps: SidebarMenuDeps): (project: Project) => MenuItem[] {
  const {
    t,
    graphifyEnabled,
    orchestratorEnabled,
    browserEnabled,
    groups,
    actions,
    openModal,
    setActiveView,
  } = deps

  // A list to pick from: `window.prompt` is a no-op in the macOS webview, and typing a number was
  // the only way to choose before.
  const moveToGroupItem = (project: Project): MenuItem[] => {
    const targets = groupMoveTargets(groups, project.groupId)
    if (targets.length === 0) return []
    return [
      {
        kind: 'submenu',
        label: t('ui.sidebar.moveToGroup'),
        icon: <MoveRight size={14} />,
        items: targets.map((target) => ({
          kind: 'item' as const,
          label: target.label,
          onClick: () => actions.moveProjectToGroup(project.id, target.id),
        })),
      },
    ]
  }

  const projectMenu = (project: Project): MenuItem[] => [
    ...(project.mode !== 'agentSandbox'
      ? [
          {
            kind: 'item' as const,
            label: t('projectGrid.create'),
            onClick: () => openModal('projectGrid', { projectId: project.id, action: 'create' }),
          },
        ]
      : []),
    {
      kind: 'item',
      label: t('ui.workspace.openIndividually'),
      icon: <FolderOpen size={14} />,
      onClick: () => {
        actions.openProjectWorkspace(project.id)
        setActiveView('workspace')
      },
    },
    {
      kind: 'item',
      label: t('ui.workspace.addToCurrent'),
      icon: <Plus size={14} />,
      onClick: () => {
        actions.addProjectToWorkspace(project.id)
        setActiveView('workspace')
      },
    },
    { kind: 'separator' },
    {
      kind: 'item',
      label: t('ui.sidebar.editNameColor'),
      icon: <Pencil size={14} />,
      onClick: () => openModal('editProject', { projectId: project.id }),
    },
    {
      kind: 'item',
      label: t('ui.sidebar.exportProjectConfig'),
      icon: <Download size={14} />,
      onClick: () =>
        void (async () => {
          const target = await saveFile({
            title: t('ui.sidebar.exportProjectConfigTitle'),
            defaultPath: `${project.name.replace(/[^A-Za-z0-9_-]/g, '-')}.alethe-project.json`,
            filters: [{ name: t('ui.sidebar.projectConfigFilter'), extensions: ['json'] }],
          })
          if (!target) return
          const { pushToast } = useUiStore.getState()
          try {
            await exportTextFile(target, JSON.stringify(project, null, 2))
            pushToast({ title: t('ui.sidebar.exportProjectConfigDone'), body: '' })
          } catch (error) {
            pushToast({ title: t('ui.sidebar.exportProjectConfigFailed'), body: String(error) })
          }
        })(),
    },
    {
      kind: 'item',
      label: t('ui.sidebar.importProjectConfig'),
      icon: <Upload size={14} />,
      onClick: () =>
        void (async () => {
          const source = await pickFile({
            title: t('ui.sidebar.importProjectConfigTitle'),
            filters: [{ name: t('ui.sidebar.projectConfigFilter'), extensions: ['json'] }],
          })
          if (!source) return
          try {
            const raw = await readTextFile(source)
            const data = JSON.parse(raw) as Partial<Project>
            if (!data || typeof data.name !== 'string' || !Array.isArray(data.terminals)) {
              throw new Error('invalid_project_config')
            }
            useProjectsStore.getState().importProjectFromFile(data as Project, project.groupId)
            useUiStore
              .getState()
              .pushToast({ title: t('ui.sidebar.importProjectConfigDone'), body: '' })
          } catch (error) {
            console.error('[sidebarMenus] failed importing project config:', error)
            useUiStore.getState().pushToast({
              title: t('ui.sidebar.importProjectConfigFailed'),
              body: String(error),
            })
          }
        })(),
    },
    {
      kind: 'item',
      label: t('ui.sidebar.quickRename'),
      icon: <Pencil size={14} />,
      onClick: () => {
        const name = window.prompt(t('ui.sidebar.newNamePrompt'), project.name)?.trim()
        if (name) actions.renameProject(project.id, name)
      },
    },
    {
      kind: 'item',
      label: t('ui.sidebar.newTerminalHere'),
      icon: <Plus size={14} />,
      onClick: () => openModal('newTerminal', { projectId: project.id }),
    },
    ...(browserEnabled
      ? [
          {
            kind: 'item' as const,
            label: t('menu.addBrowser'),
            icon: <Globe2 size={14} />,
            onClick: () => openModal('addBrowser', { projectId: project.id }),
          },
        ]
      : []),
    ...(orchestratorEnabled
      ? [
          {
            kind: 'item' as const,
            label: t('menu.addOrchestrator'),
            icon: <Workflow size={14} />,
            onClick: () => {
              actions.createOrchestratorPane(
                project.id,
                project.defaultCwd ?? project.terminals[0]?.cwd ?? '',
              )
              setActiveView('workspace')
            },
          },
        ]
      : []),
    {
      kind: 'item',
      label: t('ui.sidebar.designLayout'),
      icon: <Layout size={14} />,
      onClick: () => openModal('layoutDesigner', { kind: 'project', id: project.id }),
    },
    ...(graphifyEnabled
      ? [
          {
            kind: 'item' as const,
            label: t('graphify.startInProject'),
            onClick: () => {
              const repoPath = project.terminals[0]?.cwd
              if (repoPath) {
                actions.createGraphifyPane(project.id, repoPath)
                setActiveView('workspace')
              } else {
                useUiStore.getState().pushToast({
                  title: t('graphify.startInProject'),
                  body: t('graphify.needsTerminal'),
                })
              }
            },
          },
        ]
      : []),
    ...(project.groupId
      ? [
          {
            kind: 'item' as const,
            label: t('ui.sidebar.removeFromGroup'),
            icon: <MoveRight size={14} />,
            onClick: () => actions.moveProjectToGroup(project.id, null),
          },
        ]
      : []),
    ...moveToGroupItem(project),
    {
      kind: 'item',
      label: t('ui.sidebar.archiveProject'),
      icon: <Archive size={14} />,
      onClick: () => actions.archiveProject(project.id),
    },
    {
      kind: 'item',
      label: project.hidden ? t('ui.sidebar.unhideProject') : t('ui.sidebar.hideProject'),
      icon: project.hidden ? <Eye size={14} /> : <EyeOff size={14} />,
      onClick: () => actions.setProjectHidden(project.id, !project.hidden),
    },
    {
      kind: 'item',
      label:
        visibleProjectTerminals(project).length > 0 &&
        visibleProjectTerminals(project).every((term) => term.disabled)
          ? t('ui.sidebar.reactivateProject')
          : t('ui.sidebar.disableProject'),
      icon: <Power size={14} />,
      onClick: () => {
        const terms = visibleProjectTerminals(project)
        const allDisabled = terms.length > 0 && terms.every((term) => term.disabled)
        actions.setProjectDisabled(project.id, !allDisabled)
      },
    },
    { kind: 'separator' },
    {
      kind: 'item',
      label: t('ui.sidebar.deleteProject'),
      icon: <Trash2 size={14} />,
      danger: true,
      onClick: () => {
        if (
          window.confirm(
            t('ui.sidebar.confirmDeleteProject', {
              name: project.name,
              count: project.terminals.length,
            }),
          )
        ) {
          actions.deleteProject(project.id)
        }
      },
    },
  ]

  return projectMenu
}
