import { AlertTriangle, Copy, Eye, Trash2 } from 'lucide-react'

import { useT } from '../../../lib/i18n'
import { codexRejectsTransport, type McpServerGroup, transportSummary } from '../../../lib/mcp/mcp'
import { type McpHealth } from '../../../lib/tauri'
import type { McpAgent, McpEnvEntry, McpServerRecord } from '../../../lib/types'
import { AGENT_TYPE_LABELS, MCP_AGENTS, MCP_HEALTH_AGENTS } from '../../../lib/types'
import { Button } from '../../ui/Button'
import styles from './McpManagerModal.module.css'
import { revealKey } from './mcpReveal'

type DetailProps = {
  group: McpServerGroup
  pending: string | null
  revealed: Record<string, string>
  enabledFlagFor: (agent: McpAgent) => boolean
  installedAgents: McpAgent[]
  onToggle: (record: McpServerRecord) => void
  onRemove: (records: McpServerRecord[]) => void
  onReveal: (record: McpServerRecord, key: string, header: boolean) => void
  onSync: (from: McpAgent, targets: McpAgent[], name: string) => void
  health: Partial<Record<McpAgent, McpHealth[]>>
  checking: McpAgent | null
  onCheck: (agent: McpAgent) => void
}

export function ServerDetail({
  group,
  pending,
  revealed,
  enabledFlagFor,
  installedAgents,
  onToggle,
  onRemove,
  onReveal,
  onSync,
  health,
  checking,
  onCheck,
}: DetailProps) {
  const t = useT()
  const primary = group.records[0]
  const importedFrom = group.records.find((record) => record.managedByImport)?.managedByImport
  const headers = primary.server.transport.kind === 'stdio' ? {} : primary.server.transport.headers

  return (
    <>
      <div className={styles.detailHead}>
        <div className={styles.detailTitleRow}>
          <span className={styles.detailName}>{group.name}</span>
          {group.managed ? (
            <span className={styles.badge}>{t('mcp.managedByAlethe')}</span>
          ) : (
            <Button
              variant="danger-quiet"
              size="sm"
              type="button"
              disabled={pending !== null}
              onClick={() => onRemove(group.records)}
            >
              <Trash2 size={11} />
              {group.records.length > 1
                ? t('mcp.removeAllAction', { count: group.records.length })
                : t('mcp.removeAction')}
            </Button>
          )}
        </div>
        <span className={styles.detailSummary}>{transportSummary(primary.server.transport)}</span>
      </div>

      {importedFrom ? (
        <div className={styles.warning}>
          <AlertTriangle size={14} />
          <span>{t('mcp.managedByImportHint', { plugin: importedFrom })}</span>
        </div>
      ) : null}

      {group.managed ? <p className={styles.muted}>{t('mcp.managedByAletheHint')}</p> : null}

      <div>
        <div className={styles.sectionTitle}>
          {t('mcp.detailAgents')}
          {group.missingAgents.length > 0 ? (
            <Button
              variant="link"
              type="button"
              disabled={pending !== null}
              onClick={() => onSync(primary.agent, group.missingAgents, group.name)}
            >
              <Copy size={11} />
              {t('mcp.copyToAll', { count: group.missingAgents.length })}
            </Button>
          ) : null}
        </div>
        <div className={styles.agentCards}>
          {MCP_AGENTS.flatMap((agent) => {
            const records = group.records.filter((item) => item.agent === agent)
            if (records.length === 0) {
              return [
                <div key={agent} className={`${styles.agentCard} ${styles.agentCardAbsent}`}>
                  <span className={styles.agentName}>{AGENT_TYPE_LABELS[agent]}</span>
                  <span className={styles.agentPath}>
                    {!installedAgents.includes(agent)
                      ? t('mcp.notInstalled')
                      : !group.managed && codexRejectsTransport(agent, primary.server.transport)
                        ? t('mcp.sseCodexUnsupported')
                        : t('mcp.notConfigured')}
                  </span>
                  {group.missingAgents.includes(agent) ? (
                    <span className={styles.agentActions}>
                      <Button
                        size="sm"
                        type="button"
                        disabled={pending !== null}
                        onClick={() => onSync(primary.agent, [agent], group.name)}
                      >
                        <Copy size={11} />
                        {t('mcp.copyHere')}
                      </Button>
                    </span>
                  ) : null}
                </div>,
              ]
            }
            const probed = health[agent]
            const reported = probed?.find((item) => item.name === group.name)
            return records.map((record) => (
              <div key={`${agent}:${record.sourceKind}`} className={styles.agentCard}>
                <span className={styles.agentName}>{AGENT_TYPE_LABELS[agent]}</span>
                {record.sourceKind !== 'user' ? (
                  <span className={styles.badge}>{t(`mcp.source.${record.sourceKind}`)}</span>
                ) : null}
                {probed ? (
                  <span
                    className={`${styles.badge} ${
                      reported?.status === 'connected'
                        ? styles.badgeOk
                        : reported && reported.status !== 'unknown'
                          ? styles.badgeWarn
                          : ''
                    }`}
                  >
                    {t(`mcp.health.${reported?.status ?? 'absent'}`)}
                  </span>
                ) : null}
                <span className={styles.agentPath} title={record.sourcePath}>
                  {record.sourcePath}
                </span>
                <span className={styles.agentActions}>
                  {MCP_HEALTH_AGENTS.includes(agent) ? (
                    <Button
                      size="sm"
                      type="button"
                      disabled={checking !== null}
                      onClick={() => onCheck(agent)}
                      title={t('mcp.healthCheckHint')}
                    >
                      {checking === agent ? t('mcp.healthChecking') : t('mcp.healthCheck')}
                    </Button>
                  ) : null}
                  {enabledFlagFor(agent) && !record.managedByAlethe ? (
                    <Button
                      size="sm"
                      type="button"
                      disabled={pending !== null}
                      onClick={() => onToggle(record)}
                    >
                      {record.server.enabled ? t('mcp.disable') : t('mcp.enable')}
                    </Button>
                  ) : null}
                  {record.managedByAlethe ? null : (
                    <Button
                      variant="danger-quiet"
                      size="sm"
                      type="button"
                      disabled={pending !== null}
                      onClick={() => onRemove([record])}
                      title={t('mcp.removeAction')}
                      aria-label={t('mcp.removeAction')}
                    >
                      <Trash2 size={12} />
                    </Button>
                  )}
                </span>
              </div>
            ))
          })}
        </div>
      </div>

      <div>
        <div className={styles.sectionTitle}>{t('mcp.detailEnv')}</div>
        <EnvTable
          record={primary}
          entries={primary.server.env}
          header={false}
          revealed={revealed}
          onReveal={onReveal}
        />
      </div>

      {Object.keys(headers).length > 0 ? (
        <div>
          <div className={styles.sectionTitle}>{t('mcp.detailHeaders')}</div>
          <EnvTable
            record={primary}
            entries={headers}
            header
            revealed={revealed}
            onReveal={onReveal}
          />
        </div>
      ) : null}
    </>
  )
}

type EnvTableProps = {
  record: McpServerRecord
  entries: Record<string, McpEnvEntry>
  header: boolean
  revealed: Record<string, string>
  onReveal: (record: McpServerRecord, key: string, header: boolean) => void
}

function EnvTable({ record, entries, header, revealed, onReveal }: EnvTableProps) {
  const t = useT()
  const keys = Object.keys(entries)
  if (keys.length === 0) return <p className={styles.muted}>{t('mcp.detailNoEnv')}</p>

  return (
    <div className={styles.envTable}>
      {keys.map((key) => {
        const entry = entries[key]
        const shown = revealed[revealKey(record, key, header)]
        return (
          <div key={key} className={styles.envRow}>
            <span className={styles.envKey}>{key}</span>
            <span className={styles.envValue}>
              {shown ?? entry.literal?.preview ?? ''}
              {entry.passthroughFrom ? (
                <span className={styles.envPassthrough}>
                  {' '}
                  {t('mcp.passthroughFrom', { name: entry.passthroughFrom })}
                </span>
              ) : null}
            </span>
            {entry.literal && !entry.literal.empty && shown === undefined ? (
              <Button size="sm" type="button" onClick={() => onReveal(record, key, header)}>
                <Eye size={11} />
                {t('mcp.reveal')}
              </Button>
            ) : null}
          </div>
        )
      })}
    </div>
  )
}
