import { Bot, FolderOpen, Network, Plug, RefreshCw, Search, Sparkles } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'

import { useFeedJobs } from '../../hooks/useFeedJobs'
import { type MessageKey, useT } from '../../lib/i18n'
import { openInFileExplorer, openInVscode, type OrchestratorJob } from '../../lib/tauri'
import { chatPlannerId, paneConversation, useChatStore } from '../../stores/chatStore'
import { conversationById } from '../../stores/chatStore.records'
import { retainOrchestratorFeed } from '../../stores/orchestratorFeedStore'
import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import { VSCodeIcon } from '../icons/AgentIcons'
import { agentName } from './chatOptions'
import styles from './ChatToolsPanel.module.css'
import { shortPath } from './format'

const MCP_STATUS = {
  connected: { className: styles.mcpOk, label: 'chatMode.tools.mcpConnected' },
  failed: { className: styles.mcpFailed, label: 'chatMode.tools.mcpFailed' },
  'needs-auth': { className: styles.mcpAuth, label: 'chatMode.tools.mcpNeedsAuth' },
  pending: { className: styles.mcpPending, label: 'chatMode.tools.mcpPending' },
} as const satisfies Record<string, { className: string; label: MessageKey }>

function mcpStatus(status: string) {
  return MCP_STATUS[status as keyof typeof MCP_STATUS] ?? MCP_STATUS.pending
}

function workerStatusClass(status: string): string {
  if (status === 'running' || status === 'queued') return styles.workerBusy
  if (status === 'done' || status === 'released') return styles.mcpOk
  if (status === 'failed') return styles.mcpFailed
  return styles.mcpPending
}

function useFocusedChat() {
  return useChatStore(
    useShallow((s) => {
      const id = paneConversation(s, s.focusedPane)
      const conv = conversationById(s.conversations, id)
      const draftCwd = s.draftTarget && !('scratch' in s.draftTarget) ? s.draftTarget.cwd : ''
      const cwd = conv?.cwd ?? draftCwd
      return {
        id: conv?.id ?? null,
        agent: conv?.agent ?? s.draftAgent,
        title: conv?.title ?? null,
        cwd,
        catalog: s.catalogs[cwd],
        loadCatalog: s.loadCatalog,
        insertIntoComposer: s.insertIntoComposer,
        codexSkills: s.codexSkills,
        openCodeCommands: s.openCodeCommands[cwd],
        loadCodexSkills: s.loadCodexSkills,
      }
    }),
  )
}

export function ChatToolsPanel() {
  const t = useT()
  const chat = useFocusedChat()
  const [query, setQuery] = useState('')
  const mcpEnabled = useProjectsStore((s) => s.preferences.enabledFeatures.mcp)
  const agentsPanelEnabled = useProjectsStore((s) => s.preferences.enabledFeatures.agentsPanel)
  const showMcp = useUiStore((s) => s.showMcpSidebar)
  const showAgents = useUiStore((s) => s.showAgentsSidebar)
  const orchestratorEnabled = useProjectsStore((s) => s.preferences.enabledFeatures.orchestrator)
  const openModal = useUiStore((s) => s.openModal_)
  const plannerId = chat.id ? chatPlannerId(chat.id) : null
  const workerFilter = useMemo(
    () => (plannerId ? (job: OrchestratorJob) => job.plannerId === plannerId : null),
    [plannerId],
  )
  const workers = useFeedJobs(workerFilter)
  const { agent, cwd, loadCatalog, loadCodexSkills } = chat

  useEffect(() => retainOrchestratorFeed(), [])

  useEffect(() => {
    if (agent === 'claude') void loadCatalog(cwd)
    else if (agent === 'codex') void loadCodexSkills()
  }, [agent, cwd, loadCatalog, loadCodexSkills])

  const catalog = typeof chat.catalog === 'object' ? chat.catalog : null
  const needle = query.trim().toLowerCase()
  const prefix = agent === 'codex' ? '$' : '/'
  const entries =
    agent === 'codex'
      ? (chat.codexSkills ?? [])
      : ((agent === 'opencode' ? chat.openCodeCommands : catalog?.commands) ?? []).map(
          (command) => ({
            name: command.name,
            description: command.description,
          }),
        )
  const commands = entries.filter(
    (command) =>
      !needle ||
      command.name.toLowerCase().includes(needle) ||
      command.description.toLowerCase().includes(needle),
  )
  const servers = catalog?.mcpServers ?? []
  const subagents = catalog?.agents ?? []
  const open = (opener: (path: string) => Promise<void>) => {
    if (cwd) void opener(cwd).catch((error) => console.warn('[chat] open failed', error))
  }

  const renderCommands = () => (
    <section className={styles.section}>
      <h3 className={styles.sectionHead}>
        <Sparkles size={12} />
        {t('chatMode.tools.commands')}
        <span className={styles.count}>{entries.length}</span>
      </h3>
      <label className={styles.search}>
        <Search size={12} />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t('chatMode.tools.search')}
          aria-label={t('chatMode.tools.search')}
        />
      </label>
      <div className={styles.list}>
        {commands.map((command) => (
          <button
            key={command.name}
            type="button"
            className={styles.command}
            onClick={() => chat.insertIntoComposer(`${prefix}${command.name} `)}
            title={command.description}
          >
            <span className={styles.commandName}>
              {prefix}
              {command.name}
            </span>
            <span className={styles.commandDesc}>{command.description}</span>
          </button>
        ))}
      </div>
    </section>
  )

  return (
    <section className={styles.panel} aria-label={t('chatMode.tools.title')}>
      <header className={styles.head}>
        <div className={styles.headText}>
          <span className={styles.headTitle}>{chat.title ?? t('chatMode.new')}</span>
          <span className={styles.headMeta}>
            {agentName(t, agent)}
            {cwd ? ` · ${shortPath(cwd)}` : ''}
          </span>
        </div>
        {cwd ? (
          <>
            <button
              type="button"
              className={styles.iconBtn}
              onClick={() => open(openInVscode)}
              title={t('chatMode.slash.code')}
              aria-label={t('chatMode.slash.code')}
            >
              <VSCodeIcon size={14} />
            </button>
            <button
              type="button"
              className={styles.iconBtn}
              onClick={() => open(openInFileExplorer)}
              title={t('chatMode.slash.folder')}
              aria-label={t('chatMode.slash.folder')}
            >
              <FolderOpen size={14} />
            </button>
          </>
        ) : null}
        {agent === 'claude' ? (
          <button
            type="button"
            className={styles.iconBtn}
            disabled={chat.catalog === 'loading'}
            onClick={() => void loadCatalog(cwd, true)}
            title={t('chatMode.tools.refresh')}
            aria-label={t('chatMode.tools.refresh')}
          >
            <RefreshCw size={14} className={chat.catalog === 'loading' ? styles.spin : undefined} />
          </button>
        ) : null}
      </header>

      <div className={styles.body}>
        {agent !== 'claude' ? (
          <>
            {renderCommands()}
            <p className={styles.note}>
              {agent === 'codex' ? t('chatMode.tools.codexNote') : t('chatMode.tools.opencodeNote')}
            </p>
          </>
        ) : chat.catalog === 'failed' ? (
          <p className={styles.note}>{t('chatMode.tools.failed')}</p>
        ) : !catalog ? (
          <p className={styles.note}>{t('chatMode.tools.loading')}</p>
        ) : (
          <>
            {renderCommands()}

            <section className={styles.section}>
              <h3 className={styles.sectionHead}>
                <Plug size={12} />
                {t('chatMode.tools.mcp')}
                <span className={styles.count}>{servers.length}</span>
                {mcpEnabled ? (
                  <button type="button" className={styles.headLink} onClick={showMcp}>
                    {t('chatMode.tools.manage')}
                  </button>
                ) : null}
              </h3>
              {servers.length === 0 ? (
                <p className={styles.note}>{t('chatMode.tools.noMcp')}</p>
              ) : (
                servers.map((server) => (
                  <div key={server.name} className={styles.row} title={server.error ?? undefined}>
                    <span className={`${styles.statusDot} ${mcpStatus(server.status).className}`} />
                    <span className={styles.rowName}>{server.name}</span>
                    <span className={styles.rowMeta}>{t(mcpStatus(server.status).label)}</span>
                  </div>
                ))
              )}
            </section>

            {subagents.length > 0 ? (
              <section className={styles.section}>
                <h3 className={styles.sectionHead}>
                  <Bot size={12} />
                  {t('chatMode.tools.subagents')}
                  <span className={styles.count}>{subagents.length}</span>
                </h3>
                {subagents.map((item) => (
                  <div key={item.name} className={styles.row} title={item.description}>
                    <span className={styles.rowName}>{item.name}</span>
                    <span className={styles.rowDesc}>{item.description}</span>
                  </div>
                ))}
              </section>
            ) : null}
          </>
        )}

        <section className={styles.section}>
          <h3 className={styles.sectionHead}>
            <Network size={12} />
            {t('chatMode.tools.orchestration')}
            {workers.length > 0 ? <span className={styles.count}>{workers.length}</span> : null}
            {agentsPanelEnabled ? (
              <button type="button" className={styles.headLink} onClick={showAgents}>
                {t('chatMode.tools.openWorkers')}
              </button>
            ) : null}
          </h3>
          {!orchestratorEnabled ? (
            <>
              <p className={styles.note}>{t('chatMode.tools.orchestrationOff')}</p>
              <button
                type="button"
                className={styles.headLink}
                onClick={() =>
                  openModal('preferences', {
                    category: 'features',
                    target: 'feature-orchestrator',
                  })
                }
              >
                {t('chatMode.tools.turnOn')}
              </button>
            </>
          ) : workers.length === 0 ? (
            <p className={styles.note}>{t('chatMode.tools.orchestrationHint')}</p>
          ) : (
            workers.map((job) => (
              <button
                key={job.id}
                type="button"
                className={styles.worker}
                onClick={agentsPanelEnabled ? showAgents : undefined}
                title={job.spec}
              >
                <span className={`${styles.statusDot} ${workerStatusClass(job.status)}`} />
                <span className={styles.rowName}>{job.runLabel ?? job.spec.split(/\r?\n/)[0]}</span>
                <span className={styles.rowMeta}>{job.agent}</span>
              </button>
            ))
          )}
        </section>
      </div>
    </section>
  )
}
