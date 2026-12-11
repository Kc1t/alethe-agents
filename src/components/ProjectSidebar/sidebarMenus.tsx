import {
  Archive,
  Download,
  Eye,
  EyeOff,
  FileText,
  FolderOpen,
  Globe2,
  Layout,
  MessagesSquare,
  Minus,
  MoveRight,
  PanelTopOpen,
  Pencil,
  Plus,
  Power,
  Smartphone,
  SmartphoneNfc,
  Trash2,
  Upload,
  Workflow,
} from 'lucide-react'

import { relaunchAgentPty } from '../../lib/agentRelaunch'
import { graphifyRepoOf } from '../../lib/claudeMcpConfigs'
import { pickFile, saveFile } from '../../lib/dialog'
import { groupMoveTargets } from '../../lib/groupMoveTargets'
import { useT } from '../../lib/i18n'
import {
  getPtyCwd,
  openInFileExplorer,
  openInVscode,
  readTextFile,
  writeTextFile,
} from '../../lib/tauri'
import type { Group, Project, Terminal } from '../../lib/types'
import { openSessionInChat, useChatStore } from '../../stores/chatStore'
import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import { type MenuItem } from './ContextMenu'
import { collectDescendants } from './groupTree'

type ProjectsState = ReturnType<typeof useProjectsStore.getState>
type UiState = ReturnType<typeof useUiStore.getState>

type MenuActions = Pick<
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

function visibleProjectTerminals(project: Project): Terminal[] {
  return project.terminals.filter((term) => !term.gsdSyncViewer)
}

export function createSidebarMenus(deps: SidebarMenuDeps) {
  const {
    t,
    graphifyEnabled,
    orchestratorEnabled,
    browserEnabled,
    groups,
    openPaneSets,
    actions,
    openModal,
    setActiveView,
    setActiveTerminal,
    setFocusedTerminal,
    requestPaneFocus,
    openMarkdownSidebar,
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
          await writeTextFile(target, JSON.stringify(project, null, 2))
          useUiStore
            .getState()
            .pushToast({ title: t('ui.sidebar.exportProjectConfigDone'), body: '' })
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

  const activeTerminalTab = (term: Terminal) =>
    term.tabs.find((tab) => tab.id === term.activeTabId) ?? term.tabs[0]

  const resolveTerminalCwd = async (term: Terminal): Promise<string | null> => {
    const activeTab = activeTerminalTab(term)
    const saved = activeTab?.cwd?.trim() || term.cwd?.trim()
    if (saved) return saved
    if (!activeTab?.ptyId) return null
    return getPtyCwd(activeTab.ptyId).catch(() => null)
  }

  const openTerminalPath = async (
    term: Terminal,
    action: (path: string) => Promise<void>,
    label: string,
  ) => {
    const path = await resolveTerminalCwd(term)
    if (!path) {
      window.alert(t('ui.terminal.noCwdAvailable', { label }))
      return
    }
    try {
      await action(path)
    } catch (err) {
      window.alert(t('ui.terminal.openFailed', { label, error: String(err) }))
    }
  }

  const restartTerminal = async (term: Terminal) => {
    const activeTab = activeTerminalTab(term)
    if (!activeTab?.ptyId || term.disabled) return
    try {
      const project = useProjectsStore
        .getState()
        .projects.find((entry) => entry.terminals.some((item) => item.id === term.id))
      await relaunchAgentPty({
        ptyId: activeTab.ptyId,
        agent: activeTab.type,
        runtimeProfile: activeTab.runtimeProfile,
        extraArgs: activeTab.extraArgs,
        sessionId: activeTab.sessionId,
        cwd: activeTab.cwd,
        graphifyRepo: graphifyRepoOf(project, term.cwd),
        runAsAdmin: activeTab.runAsAdmin,
      })
      window.dispatchEvent(
        new CustomEvent('alethe:terminal-resize-request', { detail: { ptyId: activeTab.ptyId } }),
      )
    } catch (err) {
      window.alert(
        t('ui.terminal.openFailed', { label: t('ui.terminal.restart'), error: String(err) }),
      )
    }
  }

  const confirmAndDeleteTerminal = (projectId: string, term: Terminal) => {
    if (window.confirm(t('ui.sidebar.confirmDeleteTerminal', { name: term.name }))) {
      void actions.deleteTerminalWithWorktreeCleanup(projectId, term.id)
    }
  }

  const terminalMenu = (projectId: string, term: Terminal): MenuItem[] => {
    const project = useProjectsStore.getState().projects.find((item) => item.id === projectId)
    const inSplit = openPaneSets[projectId]?.has(term.id) ?? false
    const activeTab = activeTerminalTab(term)
    const isTerminalPane = !term.kind || term.kind === 'terminal'
    const effectiveLaneVisible = term.tabs.length > 1 ? true : term.laneVisible === true
    return [
      ...(project?.mode !== 'agentSandbox' && (project?.grids?.length ?? 0) > 0
        ? [
            {
              kind: 'item' as const,
              label: t('projectGrid.move'),
              onClick: () =>
                openModal('projectGrid', { projectId, terminalId: term.id, action: 'move' }),
            },
          ]
        : []),
      {
        kind: 'item',
        label: t('terminalInspector.reveal'),
        icon: <PanelTopOpen size={14} />,
        onClick: () => {
          setActiveTerminal(projectId, term.id)
          actions.focusWorkspaceTerminal(projectId, term.id)
          requestPaneFocus(term.id)
          setActiveView('workspace')
        },
      },
      ...(isTerminalPane &&
      activeTab?.sessionId &&
      (activeTab.type === 'claude' || activeTab.type === 'codex')
        ? [
            {
              kind: 'item' as const,
              label: t('chatMode.continueInChat'),
              icon: <MessagesSquare size={14} />,
              onClick: () =>
                openSessionInChat({
                  agent: activeTab.type === 'codex' ? 'codex' : 'claude',
                  cwd: activeTab.cwd || term.cwd,
                  projectId,
                  sessionId: activeTab.sessionId as string,
                  title: term.name,
                  gridId: term.gridId,
                }),
            },
          ]
        : []),
      ...(activeTab?.ptyId && isTerminalPane && !term.disabled
        ? [
            {
              kind: 'item' as const,
              label: t('ui.terminal.restart'),
              icon: <Power size={14} />,
              onClick: () => void restartTerminal(term),
            },
          ]
        : []),
      ...(isTerminalPane
        ? [
            {
              kind: 'item' as const,
              label: t('ui.terminal.openInExplorer'),
              icon: <FolderOpen size={14} />,
              onClick: () => void openTerminalPath(term, openInFileExplorer, 'Explorer'),
            },
            {
              kind: 'item' as const,
              label: t('ui.terminal.openInVscode'),
              icon: <FolderOpen size={14} />,
              onClick: () => void openTerminalPath(term, openInVscode, 'VS Code'),
            },
            {
              kind: 'item' as const,
              label: t('ui.terminal.focusMode'),
              icon: <PanelTopOpen size={14} />,
              onClick: () => {
                setActiveTerminal(projectId, term.id)
                actions.focusWorkspaceTerminal(projectId, term.id)
                setFocusedTerminal(term.id)
                setActiveView('workspace')
              },
            },
          ]
        : []),
      ...(isTerminalPane && activeTab && term.tabs.length <= 1
        ? [
            {
              kind: 'item' as const,
              label: effectiveLaneVisible
                ? t('ui.terminal.hideTabsLane')
                : t('ui.terminal.showTabsLane'),
              onClick: () =>
                actions.setLaneVisible(projectId, term.id, effectiveLaneVisible ? false : true),
            },
          ]
        : []),
      { kind: 'separator' },
      {
        kind: 'item',
        label: t('ui.workspace.openIndividually'),
        onClick: () => {
          actions.openTerminalWorkspace(projectId, term.id)
          setActiveView('workspace')
        },
      },
      {
        kind: 'item',
        label: t('ui.workspace.addToCurrent'),
        onClick: () => {
          actions.addTerminalToWorkspace(projectId, term.id)
          setActiveView('workspace')
        },
      },
      { kind: 'separator' },
      {
        kind: 'item',
        label: t('ui.sidebar.rename'),
        icon: <Pencil size={14} />,
        onClick: () => {
          const chat = term.kind === 'chat' ? term.chatConversationId : undefined
          const chats = useChatStore.getState()
          const current = chat
            ? (chats.conversations.find((conv) => conv.id === chat)?.title ?? term.name)
            : term.name
          const name = window.prompt(t('ui.sidebar.newNamePrompt'), current)?.trim()
          if (!name) return
          // The sidebar row shows the conversation title, so a chat renames the conversation too
          if (chat) chats.rename(chat, name)
          actions.renameTerminal(projectId, term.id, name)
        },
      },
      {
        kind: 'item',
        label: inSplit ? t('ui.sidebar.hideFromSplit') : t('ui.sidebar.showInSplit'),
        icon: <Layout size={14} />,
        onClick: () => actions.togglePane(projectId, term.id),
      },
      ...(isTerminalPane && inSplit
        ? [
            {
              kind: 'item' as const,
              label: t('ui.sidebar.minimizeTerminal'),
              icon: <Minus size={14} />,
              onClick: () => actions.minimizePane(projectId, term.id),
            },
          ]
        : []),
      ...(term.kind === 'markdown' && term.filePath
        ? [
            {
              kind: 'item' as const,
              label: t('rightSidebar.openMarkdown'),
              icon: <FileText size={14} />,
              onClick: () => {
                openMarkdownSidebar(term.filePath!, term.name)
                actions.setPreferences({ rightSidebarVisible: true })
              },
            },
          ]
        : []),
      ...(isTerminalPane
        ? [
            {
              kind: 'item' as const,
              label: term.remoteShared
                ? t('ui.terminal.hideFromRemote')
                : t('ui.terminal.shareWithRemote'),
              icon: term.remoteShared ? <SmartphoneNfc size={14} /> : <Smartphone size={14} />,
              onClick: () =>
                actions.setTerminalRemoteShared(projectId, term.id, !term.remoteShared),
            },
          ]
        : []),
      {
        kind: 'item',
        label: term.disabled ? t('ui.sidebar.reactivate') : t('ui.sidebar.disable'),
        icon: <Power size={14} />,
        onClick: () => actions.setTerminalDisabled(projectId, term.id, !term.disabled),
      },
      {
        kind: 'item',
        label: t('ui.sidebar.killTerminal'),
        icon: <Power size={14} />,
        onClick: () => actions.killTerminal(projectId, term.id),
      },
      { kind: 'separator' },
      {
        kind: 'item',
        label: t('ui.sidebar.deleteTerminal'),
        icon: <Trash2 size={14} />,
        danger: true,
        onClick: () => confirmAndDeleteTerminal(projectId, term),
      },
    ]
  }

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
