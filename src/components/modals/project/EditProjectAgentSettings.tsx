import { AlertTriangle, CircleCheck, GitBranch } from 'lucide-react'
import { useEffect, useState } from 'react'

import { useGsdSyncFeatureEnabled } from '../../../hooks/useGsdSyncSessions'
import { agentLabel, isAgentEnabled, useAgentTypes } from '../../../lib/agents/agentProviders'
import { providerModels } from '../../../lib/agents/providerModels'
import { readableError } from '../../../lib/errors'
import { useT } from '../../../lib/i18n'
import { confirmAction } from '../../../lib/platform/dialog'
import { gitInit, gitStatus } from '../../../lib/tauri'
import { type AgentType, type BuiltinAgentType, PROVIDER_MODELS } from '../../../lib/types'
import { useProjectsStore } from '../../../stores/projectsStore'
import { useUiStore } from '../../../stores/uiStore'
import { AgentIcon } from '../../icons/AgentIcons'
import { Banner, BannerButton } from '../../ui/Banner'
import { Button } from '../../ui/Button'
import { Field, FieldHint, FieldLabel } from '../../ui/Field'
import { Input, Textarea } from '../../ui/Input'
import styles from './EditProjectAgentSettings.module.css'
import editProjectModalStyles from './EditProjectModal.module.css'
import { type ModelOption, ModelSearchablePicker } from './ModelSearchablePicker'

// Cache module-level (sobrevive a troca de aba/remount deste componente) —

const globalModelsCache: Record<string, ModelOption[]> = {}

export function EditProjectAgentSettings({
  projectId,
  cwd,
  worktreeMode,
  onWorktreeModeChange,
  validationCommandsStr,
  onValidationCommandsChange,
  healthCheckCommand,
  onHealthCheckCommandChange,
  healthCheckPath,
  onHealthCheckPathChange,
  conflictProvider,
  onConflictProviderChange,
  conflictModel,
  onConflictModelChange,
  autoWorktree,
  onAutoWorktreeChange,
  graphifyEnabled,
  onGraphifyEnabledChange,
  gsdWatcherEnabled,
  onGsdWatcherEnabledChange,
}: {
  projectId: string
  cwd: string
  worktreeMode: 'gitWorktree' | 'localCopy'
  onWorktreeModeChange: (mode: 'gitWorktree' | 'localCopy') => void
  validationCommandsStr: string
  onValidationCommandsChange: (value: string) => void
  healthCheckCommand: string
  onHealthCheckCommandChange: (value: string) => void
  healthCheckPath: string
  onHealthCheckPathChange: (value: string) => void
  conflictProvider: AgentType
  onConflictProviderChange: (provider: AgentType) => void
  conflictModel: string
  onConflictModelChange: (modelId: string) => void
  autoWorktree: boolean
  onAutoWorktreeChange: (enabled: boolean) => void
  graphifyEnabled: boolean
  onGraphifyEnabledChange: (enabled: boolean) => void
  gsdWatcherEnabled: boolean
  onGsdWatcherEnabledChange: (enabled: boolean) => void
}) {
  const t = useT()
  const gsdSyncEnabled = useGsdSyncFeatureEnabled()
  const pushToast = useUiStore((s) => s.pushToast)
  const enabledAgents = useProjectsStore((s) => s.preferences.enabledAgents)
  const terminalTheme = useProjectsStore(
    (s) => s.preferences.terminalTheme ?? s.preferences.uiTheme,
  )
  const migrateProjectTerminalsToWorktrees = useProjectsStore(
    (s) => s.migrateProjectTerminalsToWorktrees,
  )

  const allAgents: { type: AgentType; label: string }[] = useAgentTypes().map((type) => ({
    type,
    label: agentLabel(type),
  }))
  const availableAgents = allAgents.filter((a) => isAgentEnabled(enabledAgents, a.type))
  const conflictAgents = availableAgents.length > 0 ? availableAgents : allAgents

  const [discoveredModels, setDiscoveredModels] = useState<ModelOption[]>([])
  const [loadingModels, setLoadingModels] = useState(false)
  const [migratingWorktrees, setMigratingWorktrees] = useState(false)

  const [hasGit, setHasGit] = useState<boolean | null>(null)
  const [gitInitBusy, setGitInitBusy] = useState(false)

  useEffect(() => {
    let active = true
    if (!cwd) {
      setHasGit(null)
      return
    }
    gitStatus(cwd)
      .then(() => {
        if (active) setHasGit(true)
      })
      .catch((cause) => {
        if (active) setHasGit(!String(cause).includes('not_a_git_repository'))
      })
    return () => {
      active = false
    }
  }, [cwd])

  const handleInitGit = async () => {
    if (!cwd || gitInitBusy) return
    if (!(await confirmAction(t('git.initOffer.confirm')))) return
    setGitInitBusy(true)
    try {
      await gitInit(cwd)
      pushToast({ title: t('git.initOffer.successTitle'), body: t('git.initOffer.successBody') })
      setHasGit(true)
    } catch (cause) {
      pushToast({
        title: t('git.initOffer.failedTitle'),
        body: t('git.initOffer.failedBody', { error: readableError(cause) }),
      })
    } finally {
      setGitInitBusy(false)
    }
  }

  useEffect(() => {
    let active = true
    const targetProvider = conflictProvider
    const fallback = PROVIDER_MODELS[targetProvider as BuiltinAgentType] ?? []
    const cached = globalModelsCache[targetProvider]
    setDiscoveredModels(cached || fallback)

    // With the cache already filled, this is just a silent background
    // revalidation — no need to flash "Loading..." again (ModelSearchablePicker
    // only shows that text when there are no options to display yet).
    if (!cached) setLoadingModels(true)
    providerModels(targetProvider)
      .then((list) => {
        if (!active) return
        if (list && list.length > 0) {
          globalModelsCache[targetProvider] = list
          setDiscoveredModels(list)
        } else {
          globalModelsCache[targetProvider] = fallback
          setDiscoveredModels(fallback)
        }
      })
      .catch(() => {
        if (!active) return
        globalModelsCache[targetProvider] = fallback
        setDiscoveredModels(fallback)
      })
      .finally(() => {
        if (active) setLoadingModels(false)
      })

    return () => {
      active = false
    }
  }, [conflictProvider])

  return (
    <>
      <div className={editProjectModalStyles.sectionIntro}>
        <h3>{t('crud.editProjectAgentSettings')}</h3>
        <p>{t('crud.editProjectAgentSettingsDesc')}</p>
      </div>

      {hasGit === false ? (
        <Banner
          icon={<AlertTriangle size={16} />}
          title={t('git.initOffer.title')}
          actions={
            <>
              <BannerButton
                type="button"
                disabled={gitInitBusy}
                onClick={() => void handleInitGit()}
              >
                <GitBranch size={13} />
                {gitInitBusy ? t('git.initOffer.busy') : t('git.initOffer.button')}
              </BannerButton>
            </>
          }
        >
          {t('git.initOffer.body')}
        </Banner>
      ) : null}

      <Field>
        <FieldLabel>{t('crud.editProjectWorktreeMode')}</FieldLabel>
        <div className={styles.choiceRow}>
          <label className={styles.choice}>
            <input
              type="radio"
              name="worktreeMode"
              value="gitWorktree"
              checked={worktreeMode === 'gitWorktree'}
              onChange={() => onWorktreeModeChange('gitWorktree')}
            />
            {t('crud.editProjectGitWorktree')}
          </label>
          <label className={styles.choice}>
            <input
              type="radio"
              name="worktreeMode"
              value="localCopy"
              checked={worktreeMode === 'localCopy'}
              onChange={() => onWorktreeModeChange('localCopy')}
            />
            {t('crud.editProjectLocalCopy')}
          </label>
        </div>
      </Field>

      <Field>
        <FieldLabel>{t('crud.editProjectValidationCommands')}</FieldLabel>
        <Textarea
          className={styles.commandInput}
          placeholder={t('crud.editProjectValidationPlaceholder')}
          value={validationCommandsStr}
          onChange={(e) => onValidationCommandsChange(e.target.value)}
        />
      </Field>

      <Field>
        <FieldLabel>{t('crud.editProjectHealthCheckCommand')}</FieldLabel>
        <Input
          type="text"
          placeholder={t('crud.editProjectHealthCheckCommandPlaceholder')}
          value={healthCheckCommand}
          onChange={(e) => onHealthCheckCommandChange(e.target.value)}
        />
        <FieldHint as="p">{t('crud.editProjectHealthCheckCommandHint')}</FieldHint>
      </Field>

      {healthCheckCommand.trim() ? (
        <Field>
          <FieldLabel>{t('crud.editProjectHealthCheckPath')}</FieldLabel>
          <Input
            type="text"
            placeholder={t('crud.editProjectHealthCheckPathPlaceholder')}
            value={healthCheckPath}
            onChange={(e) => onHealthCheckPathChange(e.target.value)}
          />
        </Field>
      ) : null}

      <Field>
        <FieldLabel>{t('merge.providerLabel')}</FieldLabel>
        <div className={styles.agentGrid}>
          {conflictAgents.map((agent) => {
            const active = conflictProvider === agent.type
            return (
              <button
                key={agent.type}
                type="button"
                className={`${styles.agentCard} ${active ? styles.agentCardActive : ''}`}
                onClick={() => onConflictProviderChange(agent.type)}
              >
                <span className={styles.agentIcon}>
                  <AgentIcon type={agent.type} size={20} theme={terminalTheme} />
                </span>
                <span className={styles.agentLabel}>{agent.label}</span>
                {active ? <CircleCheck size={16} className={styles.selectedIcon} /> : null}
              </button>
            )
          })}
        </div>
      </Field>

      <Field style={{ marginTop: 10 }}>
        <FieldLabel>
          {t('merge.modelLabel', { provider: conflictProvider.toUpperCase() })}
        </FieldLabel>
        <ModelSearchablePicker
          value={conflictModel}
          onChange={onConflictModelChange}
          options={discoveredModels}
          loading={loadingModels}
          providerName={conflictProvider.toUpperCase()}
        />
      </Field>

      <Field className={styles.toggleRow}>
        <input
          type="checkbox"
          id="autoWorktree"
          checked={autoWorktree}
          onChange={(e) => onAutoWorktreeChange(e.target.checked)}
        />
        <label htmlFor="autoWorktree" className={styles.toggleLabel}>
          {t('multiAgent.autoWorktree')}
        </label>
      </Field>

      {/* Migrating ALREADY existing terminals is an explicit, separate action
          from the toggle above — the toggle only affects new agents. Migrating
          existing ones kills/suspends the PTY and restarts the agent from
          scratch on the new worktree (no conversation continuity). */}
      <div style={{ marginTop: 4, marginBottom: 4 }}>
        <Button
          type="button"
          disabled={migratingWorktrees}
          onClick={async () => {
            if (migratingWorktrees) return
            if (!(await confirmAction(t('multiAgent.migrateExistingConfirm')))) return
            setMigratingWorktrees(true)
            void migrateProjectTerminalsToWorktrees(projectId, gsdWatcherEnabled).finally(() =>
              setMigratingWorktrees(false),
            )
          }}
        >
          {migratingWorktrees
            ? t('multiAgent.migrateExistingBusy')
            : t('multiAgent.migrateExisting')}
        </Button>
        <p style={{ fontSize: 10, color: 'var(--fg-muted)', marginTop: 4 }}>
          {t('multiAgent.migrateExistingHint')}
        </p>
      </div>

      <Field className={styles.toggleRow}>
        <input
          type="checkbox"
          id="graphifyEnabled"
          checked={graphifyEnabled}
          onChange={(e) => onGraphifyEnabledChange(e.target.checked)}
        />
        <label htmlFor="graphifyEnabled" className={styles.toggleLabel}>
          {t('project.graphifyEnabled')}
        </label>
      </Field>

      {gsdSyncEnabled ? (
        <Field className={styles.toggleRow}>
          <input
            type="checkbox"
            id="gsdWatcher"
            checked={gsdWatcherEnabled}
            onChange={(e) => onGsdWatcherEnabledChange(e.target.checked)}
          />
          <label htmlFor="gsdWatcher" className={styles.toggleLabel}>
            {t('crud.editProjectGsdWatcher')}
          </label>
        </Field>
      ) : null}
    </>
  )
}
