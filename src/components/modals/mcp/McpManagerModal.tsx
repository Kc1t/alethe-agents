import { AlertTriangle, Plus, Search } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'

import { useT } from '../../../lib/i18n'
import {
  errorText,
  groupServersByName,
  isAgentWritable,
  matchesQuery,
  mcpErrorKey,
  mcpProbeErrorKey,
} from '../../../lib/mcp/mcp'
import {
  type McpHealth,
  mcpHealthCheck,
  mcpRemove,
  mcpRevealEnv,
  mcpSetEnabled,
  mcpSync,
} from '../../../lib/tauri'
import type { McpAgent, McpServerRecord } from '../../../lib/types'
import { AGENT_TYPE_LABELS } from '../../../lib/types'
import { useMcpStore } from '../../../stores/mcpStore'
import { useProjectsStore } from '../../../stores/projectsStore'
import { useUiStore } from '../../../stores/uiStore'
import { GhostServerRows } from '../../McpPanel/McpGhostArt'
import { Button } from '../../ui/Button'
import { EmptyPreview } from '../../ui/EmptyPreview'
import { Modal } from '../../ui/Modal'
import { Tab, TabList } from '../../ui/Tabs'
import { AddServerFlow } from './AddServerFlow'
import styles from './McpManagerModal.module.css'
import { revealKey } from './mcpReveal'
import { ServerDetail } from './McpServerDetail'
import { SkillsBrowser } from './SkillsBrowser'

type ManagerTab = 'servers' | 'skills'

export function McpManagerModal() {
  const t = useT()
  const open = useUiStore((state) => state.openModal === 'mcpManager')
  const requestedServer = useUiStore((state) => state.modalContext?.server)
  const requestedTab = useUiStore((state) => state.modalContext?.tab)
  const requestedAdd = useUiStore((state) => state.modalContext?.add)
  const closeModal = useUiStore((state) => state.closeModal)
  const pushToast = useUiStore((state) => state.pushToast)
  const mountedRef = useRef(true)

  const scope = useMcpStore((state) => state.scope)
  const repo = useMcpStore((state) => state.repo)
  const snapshots = useMcpStore((state) => state.snapshots)
  const capabilities = useMcpStore((state) => state.capabilities)
  const refresh = useMcpStore((state) => state.refresh)

  const dark = useProjectsStore(
    (state) => state.preferences.uiTheme !== 'light' && state.preferences.uiTheme !== 'min-light',
  )

  const [tab, setTab] = useState<ManagerTab>('servers')
  const [term, setTerm] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const [pending, setPending] = useState<string | null>(null)
  const [revealed, setRevealed] = useState<Record<string, string>>({})
  const [confirmTarget, setConfirmTarget] = useState<McpServerRecord[] | null>(null)
  const [adding, setAdding] = useState(false)
  const [health, setHealth] = useState<Partial<Record<McpAgent, McpHealth[]>>>({})
  const [checking, setChecking] = useState<McpAgent | null>(null)

  useEffect(
    () => () => {
      mountedRef.current = false
    },
    [],
  )

  const writableAgents = useMemo(
    () => snapshots.filter(isAgentWritable).map((snapshot) => snapshot.agent),
    [snapshots],
  )
  const installedAgents = useMemo(
    () => snapshots.filter((snapshot) => snapshot.installed).map((snapshot) => snapshot.agent),
    [snapshots],
  )

  const groups = useMemo(() => groupServersByName(snapshots), [snapshots])
  const visible = useMemo(() => groups.filter((group) => matchesQuery(group, term)), [groups, term])
  const active = groups.find((group) => group.name === selected) ?? visible[0] ?? null

  // Runs without an open guard so a revealed plaintext value does not sit in component
  // state after the modal is closed.
  useEffect(() => {
    setRevealed({})
    setHealth({})
  }, [open, scope, repo])

  useEffect(() => {
    if (open) void refresh()
  }, [open, refresh])

  // Deps must not include the state this writes, or picking a server in the list would
  // re-run it and snap the selection back to whatever opened the modal.
  useEffect(() => {
    if (!open) return
    if (typeof requestedServer === 'string') setSelected(requestedServer)
    if (requestedTab === 'servers' || requestedTab === 'skills') setTab(requestedTab)
    if (requestedAdd === true) setAdding(true)
  }, [open, requestedServer, requestedTab, requestedAdd])

  if (!open) return null

  const reportError = (error: unknown) => {
    if (!mountedRef.current) return
    pushToast({ title: t('mcp.writeFailed'), body: t(mcpErrorKey(errorText(error))) })
  }

  const runMutation = async (key: string, action: () => Promise<unknown>) => {
    setPending(key)
    try {
      await action()
      if (!mountedRef.current) return
      await refresh()
    } catch (error) {
      reportError(error)
    } finally {
      if (mountedRef.current) setPending(null)
    }
  }

  const toggle = (record: McpServerRecord) =>
    runMutation(`${record.agent}:enabled`, () =>
      mcpSetEnabled(
        record.agent,
        scope,
        repo,
        record.server.name,
        !record.server.enabled,
        record.sourceKind,
      ),
    )

  const confirmRemove = async () => {
    const records = confirmTarget
    if (!records || records.length === 0) return
    setConfirmTarget(null)
    await runMutation('remove', async () => {
      for (const record of records) {
        await mcpRemove(record.agent, scope, repo, record.server.name, record.sourceKind)
      }
    })
  }

  const sync = async (from: McpAgent, targets: McpAgent[], name: string) => {
    setPending(`sync:${targets.join(',')}`)
    try {
      const outcomes = await mcpSync(from, targets, scope, repo, name)
      if (!mountedRef.current) return
      const names = (status: string) =>
        outcomes
          .filter((outcome) => outcome.status === status)
          .map((outcome) => AGENT_TYPE_LABELS[outcome.agent])
          .join(', ')

      const written = names('written')
      const blocked = outcomes.filter((outcome) => outcome.status === 'blocked')
      const failedOutcomes = outcomes.filter((outcome) => outcome.status === 'failed')
      const failed = names('failed')

      if (written) {
        pushToast({
          title: t('mcp.syncWritten', { name, agents: written }),
          body: outcomes
            .filter((outcome) => outcome.status === 'written')
            .map((outcome) => outcome.path ?? '')
            .join('\n'),
        })
      }
      if (blocked.length > 0) {
        pushToast({
          title: t('mcp.syncBlocked', {
            agents: blocked.map((outcome) => AGENT_TYPE_LABELS[outcome.agent]).join(', '),
          }),
          body: blocked
            .flatMap((outcome) => outcome.unsupported.map((item) => item.field))
            .join(', '),
        })
      }
      if (failed) {
        pushToast({
          title: t('mcp.syncFailed', { agents: failed }),
          body: [
            ...new Set(failedOutcomes.map((outcome) => t(mcpErrorKey(outcome.error ?? '')))),
          ].join(' '),
        })
      }
      if (mountedRef.current) await refresh()
    } catch (error) {
      reportError(error)
    } finally {
      if (mountedRef.current) setPending(null)
    }
  }

  const runHealthCheck = async (agent: McpAgent) => {
    setChecking(agent)
    try {
      const probed = await mcpHealthCheck(agent, scope === 'project' ? repo : null)
      if (mountedRef.current) setHealth((current) => ({ ...current, [agent]: probed }))
    } catch (error) {
      if (mountedRef.current) {
        pushToast({
          title: t('mcp.healthFailed'),
          body: t(mcpProbeErrorKey(errorText(error)), { agent: AGENT_TYPE_LABELS[agent] }),
        })
      }
    } finally {
      if (mountedRef.current) setChecking(null)
    }
  }

  const reveal = async (record: McpServerRecord, key: string, header: boolean) => {
    const cacheKey = revealKey(record, key, header)
    try {
      const value = await mcpRevealEnv(
        record.agent,
        scope,
        repo,
        record.server.name,
        key,
        header,
        record.sourceKind,
      )
      if (mountedRef.current) setRevealed((current) => ({ ...current, [cacheKey]: value }))
    } catch (error) {
      reportError(error)
    }
  }

  return (
    <Modal
      open={open}
      onClose={closeModal}
      title={t('mcp.managerTitle')}
      width={880}
      footer={
        <>
          <span className={styles.footerNote}>
            {scope === 'project' ? (repo ?? '') : t('mcp.scopeGlobalHint')}
          </span>
          <Button type="button" onClick={closeModal}>
            {t('common.close')}
          </Button>
        </>
      }
    >
      <TabList>
        {(['servers', 'skills'] as ManagerTab[]).map((option) => (
          <Tab key={option} type="button" selected={tab === option} onClick={() => setTab(option)}>
            {t(option === 'servers' ? 'mcp.tabServers' : 'mcp.tabSkills')}
          </Tab>
        ))}
      </TabList>

      {tab === 'skills' ? <SkillsBrowser dark={dark} /> : null}

      <div className={styles.layout} hidden={tab !== 'servers'}>
        <aside className={styles.sidebar}>
          <div className={styles.search}>
            <Search size={13} />
            <input
              value={term}
              onChange={(event) => setTerm(event.target.value)}
              placeholder={t('mcp.search')}
              aria-label={t('mcp.search')}
            />
          </div>
          <button
            type="button"
            className={styles.addButton}
            onClick={() => setAdding(true)}
            disabled={writableAgents.length === 0}
          >
            <Plus size={13} />
            {t('mcp.addServer')}
          </button>
          <div className={styles.serverList}>
            {visible.map((group) => (
              <button
                key={group.name}
                type="button"
                className={`${styles.serverButton} ${
                  active?.name === group.name ? styles.serverButtonActive : ''
                }`}
                onClick={() => setSelected(group.name)}
              >
                <span>{group.name}</span>
                <span className={styles.count}>{group.agents.length}</span>
              </button>
            ))}
          </div>
        </aside>

        <section className={styles.detail}>
          {active ? (
            <ServerDetail
              group={active}
              pending={pending}
              revealed={revealed}
              enabledFlagFor={(agent) => capabilities[agent]?.enabledFlag ?? false}
              installedAgents={installedAgents}
              onToggle={toggle}
              onRemove={setConfirmTarget}
              onReveal={reveal}
              onSync={sync}
              health={health}
              checking={checking}
              onCheck={runHealthCheck}
            />
          ) : (
            <div className={styles.placeholder}>
              <EmptyPreview
                art={<GhostServerRows />}
                title={groups.length === 0 ? t('mcp.emptyTitle') : t('mcp.noMatch')}
                description={groups.length === 0 ? t('mcp.emptyDescription') : undefined}
              >
                {groups.length === 0 ? (
                  <Button
                    type="button"
                    variant="primary"
                    onClick={() => setAdding(true)}
                    disabled={writableAgents.length === 0}
                  >
                    <Plus size={14} aria-hidden />
                    {t('mcp.addServer')}
                  </Button>
                ) : null}
              </EmptyPreview>
            </div>
          )}
        </section>
      </div>

      {adding ? (
        <AddServerFlow
          scope={scope}
          repo={repo}
          capabilities={capabilities}
          availableAgents={writableAgents}
          onClose={() => setAdding(false)}
          onDone={() => void refresh()}
        />
      ) : null}

      {confirmTarget ? (
        <Modal
          nested
          open
          onClose={() => setConfirmTarget(null)}
          title={t('mcp.removeTitle')}
          width={420}
          footer={
            <>
              <Button type="button" onClick={() => setConfirmTarget(null)}>
                {t('common.cancel')}
              </Button>
              <Button variant="danger" type="button" onClick={() => void confirmRemove()}>
                {t('mcp.removeAction')}
              </Button>
            </>
          }
        >
          <p className={styles.muted}>
            {t('mcp.removeBody', {
              name: confirmTarget[0].server.name,
              agent: [
                ...new Set(confirmTarget.map((record) => AGENT_TYPE_LABELS[record.agent])),
              ].join(', '),
            })}
          </p>
          {confirmTarget.map((record) => (
            <p key={record.sourcePath} className={styles.detailSummary}>
              {record.sourcePath}
            </p>
          ))}
          {confirmTarget.some((record) => record.managedByImport) ? (
            <p className={styles.warning}>
              <AlertTriangle size={14} />
              {t('mcp.managedByImportHint', {
                plugin:
                  confirmTarget.find((record) => record.managedByImport)?.managedByImport ?? '',
              })}
            </p>
          ) : null}
        </Modal>
      ) : null}
    </Modal>
  )
}
