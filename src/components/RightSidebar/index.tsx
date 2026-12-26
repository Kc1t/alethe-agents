import {
  Blocks,
  Bot,
  FileText,
  GitPullRequest,
  Maximize2,
  MessagesSquare,
  PanelRightClose,
  Plug,
  Sparkles,
} from 'lucide-react'
import { useEffect } from 'react'

import { useGsdSyncAvailable } from '../../hooks/useGsdSyncSessions'
import { useT } from '../../lib/i18n'
import { sidebarTabLabel } from '../../lib/plugins'
import { useSidebarViews } from '../../lib/sidebar/viewPlacement'
import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import { ChatToolsPanel } from '../ChatView/ChatToolsPanel'
import { ContributedView } from '../ContributedView'
import { ErrorBoundary } from '../ErrorBoundary'
import { McpPanel } from '../McpPanel'
import { PluginsSidebar } from '../PluginsSidebar'
import { PullRequestsSidebar } from '../PullRequestsSidebar'
import { AgentsPanel } from './AgentsPanel'
import { GsdSyncSidebarContent } from './GsdSyncSidebarContent'
import { MarkdownSidebarViewer } from './MarkdownSidebarViewer'
import styles from './RightSidebar.module.css'

export function RightSidebar() {
  const t = useT()
  const mode = useUiStore((state) => state.rightSidebarMode)
  const openMarkdown = useUiStore((state) => state.showMarkdownSidebar)
  const setRightSidebarMode = useUiStore((state) => state.setRightSidebarMode)
  const showGsdSyncSidebar = useUiStore((state) => state.showGsdSyncSidebar)
  const showMcp = useUiStore((state) => state.showMcpSidebar)
  const showPrs = useUiStore((state) => state.showPrsSidebar)
  const showAgents = useUiStore((state) => state.showAgentsSidebar)
  const openModal = useUiStore((state) => state.openModal_)
  const chatViewActive = useUiStore((state) => state.activeView === 'chat')
  const preferences = useProjectsStore((state) => state.preferences)
  const setPreferences = useProjectsStore((state) => state.setPreferences)
  const activeProjectId = useProjectsStore((state) => state.activeProjectId)
  const projects = useProjectsStore((state) => state.projects)
  const activeProject = projects.find((project) => project.id === activeProjectId) ?? projects[0]
  const sidebarTerminal = activeProject
    ? [...activeProject.terminals]
        .filter((terminal) => !terminal.kind)
        .sort((a, b) => (b.lastUsedAt ?? 0) - (a.lastUsedAt ?? 0))[0]
    : null
  const sidebarSubTab =
    sidebarTerminal?.tabs.find((tab) => tab.id === sidebarTerminal.activeTabId) ??
    sidebarTerminal?.tabs[0]

  const contributedTabs = useSidebarViews('right')
  const contributedTab = contributedTabs.find((tab) => tab.id === mode)
  const mcpEnabled = preferences.enabledFeatures.mcp
  const prsEnabled = preferences.enabledFeatures.prs
  const agentsPanelEnabled = preferences.enabledFeatures.agentsPanel
  const gsdSyncAvailable = useGsdSyncAvailable()
  // The panel now survives its features being turned off one by one, so a mode whose
  // feature was disabled has to fall back instead of rendering a hidden feature.
  useEffect(() => {
    const modeStillEnabled =
      mode === 'markdown' ||
      (mode === 'gsdSync' && gsdSyncAvailable) ||
      (mode === 'mcp' && mcpEnabled) ||
      (mode === 'prs' && prsEnabled) ||
      (mode === 'agents' && agentsPanelEnabled) ||
      mode === 'plugins' ||
      (mode === 'chat' && chatViewActive) ||
      contributedTabs.some((tab) => tab.id === mode)
    if (modeStillEnabled) return
    openMarkdown()
  }, [
    contributedTabs,
    gsdSyncAvailable,
    mcpEnabled,
    prsEnabled,
    agentsPanelEnabled,
    chatViewActive,
    mode,
    openMarkdown,
  ])

  return (
    <aside className={styles.sidebar} aria-label={t('rightSidebar.navigation')}>
      <div className={styles.sidebarTabs} role="tablist" aria-label={t('rightSidebar.navigation')}>
        {chatViewActive ? (
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'chat'}
            className={`${styles.sidebarTab} ${mode === 'chat' ? styles.sidebarTabActive : ''}`}
            onClick={() => setRightSidebarMode('chat')}
            title={t('chatMode.tools.title')}
          >
            <MessagesSquare size={14} />
            <span>{t('chatMode.tools.tab')}</span>
          </button>
        ) : null}
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'markdown'}
          className={`${styles.sidebarTab} ${mode === 'markdown' ? styles.sidebarTabActive : ''}`}
          onClick={openMarkdown}
          title={t('rightSidebar.markdownTab')}
        >
          <FileText size={14} />
          <span>{t('rightSidebar.markdownTab')}</span>
        </button>
        {gsdSyncAvailable ? (
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'gsdSync'}
            className={`${styles.sidebarTab} ${mode === 'gsdSync' ? styles.sidebarTabActive : ''}`}
            onClick={showGsdSyncSidebar}
            title={t('rightSidebar.gsdSyncTab')}
          >
            <Sparkles size={14} />
            <span>{t('rightSidebar.gsdSyncTab')}</span>
          </button>
        ) : null}
        {contributedTabs.map((tab) => {
          const TabIcon = tab.icon
          const label = sidebarTabLabel(t, tab)
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={mode === tab.id}
              className={`${styles.sidebarTab} ${mode === tab.id ? styles.sidebarTabActive : ''}`}
              onClick={() => setRightSidebarMode(tab.id)}
              title={label}
            >
              <TabIcon size={14} />
              <span>{label}</span>
            </button>
          )
        })}
        {mcpEnabled ? (
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'mcp'}
            className={`${styles.sidebarTab} ${mode === 'mcp' ? styles.sidebarTabActive : ''}`}
            onClick={showMcp}
            title={t('mcp.tab')}
          >
            <Plug size={14} />
            <span>{t('mcp.tab')}</span>
          </button>
        ) : null}
        {prsEnabled ? (
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'prs'}
            className={`${styles.sidebarTab} ${mode === 'prs' ? styles.sidebarTabActive : ''}`}
            onClick={showPrs}
            title={t('rightSidebar.prsTab')}
          >
            <GitPullRequest size={14} />
            <span>{t('rightSidebar.prsTab')}</span>
          </button>
        ) : null}
        {agentsPanelEnabled ? (
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'agents'}
            className={`${styles.sidebarTab} ${mode === 'agents' ? styles.sidebarTabActive : ''}`}
            onClick={showAgents}
            title={t('rightSidebar.agentsTab')}
          >
            <Bot size={14} />
            <span>{t('rightSidebar.agentsTab')}</span>
          </button>
        ) : null}
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'plugins'}
          className={`${styles.sidebarTab} ${mode === 'plugins' ? styles.sidebarTabActive : ''}`}
          onClick={() => setRightSidebarMode('plugins')}
          title={t('pluginsTab.title')}
        >
          <Blocks size={14} />
          <span>{t('pluginsTab.title')}</span>
        </button>
        <span className={styles.toolbarSpacer} />
        {mode === 'mcp' && mcpEnabled ? (
          <button
            type="button"
            className={styles.toolbarUtility}
            onClick={() => openModal('mcpManager')}
            title={t('mcp.expand')}
            aria-label={t('mcp.expand')}
          >
            <Maximize2 size={14} />
          </button>
        ) : null}
        <span className={styles.toolbarDivider} />
        <button
          type="button"
          className={styles.toolbarUtility}
          onClick={() => setPreferences({ rightSidebarVisible: false })}
          title={t('todo.closeSidebar')}
          aria-label={t('todo.closeSidebar')}
        >
          <PanelRightClose size={14} />
        </button>
      </div>
      <div className={styles.tabContent}>
        {/* Per tab, so the others still open when one fails. */}
        <ErrorBoundary key={mode} label={`right-sidebar:${mode}`}>
          {mode === 'markdown' ? <MarkdownSidebarViewer /> : null}
          {mode === 'chat' && chatViewActive ? <ChatToolsPanel /> : null}
          {mode === 'gsdSync' && gsdSyncAvailable ? <GsdSyncSidebarContent /> : null}
          {mode === 'mcp' && mcpEnabled ? <McpPanel /> : null}
          {mode === 'prs' && prsEnabled ? <PullRequestsSidebar /> : null}
          {mode === 'agents' && agentsPanelEnabled ? <AgentsPanel /> : null}
          {mode === 'plugins' ? <PluginsSidebar /> : null}
          {contributedTab ? (
            <section className={styles.contributedPanel}>
              <ContributedView
                view={contributedTab}
                projectId={activeProject?.id ?? null}
                cwd={sidebarSubTab?.cwd || sidebarTerminal?.cwd || null}
                ptyId={sidebarSubTab?.ptyId ?? null}
                terminalName={sidebarTerminal?.name ?? null}
              />
            </section>
          ) : null}
        </ErrorBoundary>
      </div>
    </aside>
  )
}
