import { Plug, Power, PowerOff, RefreshCw, RotateCw, X } from 'lucide-react'

import { type MessageKey, useT } from '../../lib/i18n'
import type { ChatAgent } from '../../lib/types'
import { useChatStore } from '../../stores/chatStore'
import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import styles from './ChatMcpCard.module.css'
import { useLiveMcp } from './useLiveMcp'

const MCP_STATUS = {
  connected: { className: styles.connected, label: 'chatMode.tools.mcpConnected' },
  failed: { className: styles.failed, label: 'chatMode.tools.mcpFailed' },
  'needs-auth': { className: styles.needsAuth, label: 'chatMode.tools.mcpNeedsAuth' },
  pending: { className: styles.pending, label: 'chatMode.tools.mcpPending' },
  disabled: { className: styles.disabled, label: 'chatMode.tools.mcpDisabled' },
} as const satisfies Record<string, { className: string; label: MessageKey }>

type McpStatus = (typeof MCP_STATUS)[keyof typeof MCP_STATUS]

function statusOf(status: string): McpStatus {
  const entry = Object.entries(MCP_STATUS).find(([key]) => key === status)
  return entry ? entry[1] : MCP_STATUS.pending
}

type ChatMcpCardProps = {
  agent: ChatAgent
  cwd: string
  conversationId: string | null
  onClose: () => void
}

export function ChatMcpCard({ agent, cwd, conversationId, onClose }: ChatMcpCardProps) {
  const t = useT()
  const catalog = useChatStore((s) => s.catalogs[cwd])
  const loadCatalog = useChatStore((s) => s.loadCatalog)
  const mcpEnabled = useProjectsStore((s) => s.preferences.enabledFeatures.mcp)
  const openModal = useUiStore((s) => s.openModal_)
  const loaded = agent === 'claude' && typeof catalog === 'object' ? catalog : null
  const live = useLiveMcp(agent === 'claude' ? conversationId : null)
  const servers = live.servers ?? loaded?.mcpServers ?? []
  const subagents = loaded?.agents ?? []

  const renderBody = () => {
    if (agent === 'antigravity')
      return <p className={styles.note}>{t('chatMode.mcp.antigravityNote')}</p>
    if (agent === 'codex') return <p className={styles.note}>{t('chatMode.mcp.codexNote')}</p>
    if (catalog === 'failed' && !live.servers)
      return <p className={styles.note}>{t('chatMode.tools.failed')}</p>
    if (!loaded && !live.servers)
      return <p className={styles.note}>{t('chatMode.tools.loading')}</p>
    return (
      <>
        {servers.length === 0 ? <p className={styles.note}>{t('chatMode.tools.noMcp')}</p> : null}
        {live.servers ? null : <p className={styles.note}>{t('chatMode.mcp.liveHint')}</p>}
        {live.error ? <p className={styles.actionError}>{live.error}</p> : null}
        <ul className={styles.list}>
          {servers.map((server) => {
            const status = statusOf(server.status)
            return (
              <li key={server.name} className={styles.row}>
                <span className={`${styles.dot} ${status.className}`} />
                <span className={styles.name}>{server.name}</span>
                {server.scope ? <span className={styles.scope}>{server.scope}</span> : null}
                <span className={styles.status}>{t(status.label)}</span>
                {live.servers ? (
                  <span className={styles.rowActions}>
                    {server.status !== 'disabled' ? (
                      <button
                        type="button"
                        className={styles.iconBtn}
                        disabled={live.working !== null}
                        onClick={() => live.reconnect(server.name)}
                        title={t('chatMode.mcp.reconnect', { name: server.name })}
                        aria-label={t('chatMode.mcp.reconnect', { name: server.name })}
                      >
                        <RotateCw
                          size={11}
                          className={live.working === server.name ? styles.spin : undefined}
                        />
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className={styles.iconBtn}
                      disabled={live.working !== null}
                      onClick={() => live.toggle(server.name, server.status === 'disabled')}
                      title={t(
                        server.status === 'disabled'
                          ? 'chatMode.mcp.enable'
                          : 'chatMode.mcp.disable',
                        { name: server.name },
                      )}
                      aria-label={t(
                        server.status === 'disabled'
                          ? 'chatMode.mcp.enable'
                          : 'chatMode.mcp.disable',
                        { name: server.name },
                      )}
                    >
                      {server.status === 'disabled' ? <Power size={11} /> : <PowerOff size={11} />}
                    </button>
                  </span>
                ) : null}
                {server.error ? <span className={styles.error}>{server.error}</span> : null}
              </li>
            )
          })}
        </ul>
        {subagents.length > 0 ? (
          <>
            <div className={styles.subhead}>
              {t('chatMode.tools.subagents')}
              <span className={styles.count}>{subagents.length}</span>
            </div>
            <ul className={styles.list}>
              {subagents.map((item) => (
                <li key={item.name} className={styles.row} title={item.description}>
                  <span className={styles.agentName}>{item.name}</span>
                  {item.description ? (
                    <span className={styles.desc}>{item.description}</span>
                  ) : null}
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </>
    )
  }

  return (
    <section className={styles.card} aria-label={t('chatMode.tools.mcp')}>
      <div className={styles.head}>
        <Plug size={13} />
        <span className={styles.title}>{t('chatMode.tools.mcp')}</span>
        {loaded || live.servers ? <span className={styles.count}>{servers.length}</span> : null}
        <span className={styles.spacer} />
        {mcpEnabled ? (
          <button type="button" className={styles.link} onClick={() => openModal('mcpManager')}>
            {t('chatMode.tools.manage')}
          </button>
        ) : null}
        {agent === 'claude' ? (
          <button
            type="button"
            className={styles.iconBtn}
            disabled={catalog === 'loading'}
            onClick={() => {
              live.refresh()
              void loadCatalog(cwd, true)
            }}
            title={t('chatMode.tools.refresh')}
            aria-label={t('chatMode.tools.refresh')}
          >
            <RefreshCw size={12} className={catalog === 'loading' ? styles.spin : undefined} />
          </button>
        ) : null}
        <button
          type="button"
          className={styles.iconBtn}
          onClick={onClose}
          title={t('common.close')}
          aria-label={t('common.close')}
        >
          <X size={12} />
        </button>
      </div>
      <div className={styles.body}>{renderBody()}</div>
    </section>
  )
}
