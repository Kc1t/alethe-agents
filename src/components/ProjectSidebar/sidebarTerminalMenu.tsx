import {
  FileText,
  FolderOpen,
  Layout,
  Minus,
  PanelTopOpen,
  Pencil,
  Power,
  Smartphone,
  SmartphoneNfc,
  Trash2,
} from 'lucide-react'

import { relaunchAgentPty } from '../../lib/agents/agentRelaunch'
import { graphifyRepoOf } from '../../lib/mcp/claudeMcpConfigs'
import { getPtyCwd, openInFileExplorer, openInVscode } from '../../lib/tauri'
import type { Terminal } from '../../lib/types'
import { useChatStore } from '../../stores/chatStore'
import { useProjectsStore } from '../../stores/projectsStore'
import { sessionChatMenuItems } from '../ChatView/sessionChatMenu'
import { type MenuItem } from './ContextMenu'
import { moveToTabMenuItems } from './moveToTabMenu'
import type { SidebarMenuDeps } from './sidebarMenus.types'
import { pickedChatsMenu } from './sidebarPickMenu'

export function createTerminalMenu(
  deps: SidebarMenuDeps,
): (projectId: string, term: Terminal) => MenuItem[] {
  const {
    t,
    openPaneSets,
    actions,
    openModal,
    setActiveView,
    setActiveTerminal,
    setFocusedTerminal,
    requestPaneFocus,
    openMarkdownSidebar,
  } = deps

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
    const pickedMenu = pickedChatsMenu(deps, projectId, term.id)
    if (pickedMenu) return pickedMenu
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
      ...sessionChatMenuItems(t, projectId, term, 14),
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
      ...moveToTabMenuItems(t, projectId, term.id, 14),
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

  return terminalMenu
}
