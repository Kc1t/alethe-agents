import { ChevronDown, CornerDownRight, Trash2 } from 'lucide-react'
import { useId } from 'react'

import { agentLabel } from '../../../../lib/agents/agentProviders'
import { useT } from '../../../../lib/i18n'
import {
  ANTIGRAVITY_EFFORTS,
  canFallBackToName,
  CLAUDE_EFFORTS,
  isOrchestrationName,
  MAX_TIMEOUT_SECONDS,
  WORKER_AGENTS,
} from '../../../../lib/orchestrator/orchestrationSettings'
import type { OrchestrationRole, Theme } from '../../../../lib/types'
import { AgentIcon } from '../../../icons/AgentIcons'
import { Dropdown } from '../../../ui/Dropdown'
import { IconButton } from '../../../ui/IconButton'
import { IconLabel } from '../../../ui/IconLabel'
import { Input } from '../../../ui/Input'
import styles from './RoleCard.module.css'
import { Switch } from './rowControls'
import type { useCodexModels } from './useCodexModels'
import { secondsFrom } from './useOrchestrationSettings'

const PLANNERS: readonly NonNullable<OrchestrationRole['orchestrator']>[] = ['claude', 'codex']

type Props = {
  role: OrchestrationRole
  index: number
  label: string
  roles: readonly OrchestrationRole[]
  open: boolean
  nameDraft: string | null
  codex: ReturnType<typeof useCodexModels>
  theme: Theme
  onToggle: () => void
  onRename: (text: string) => void
  onChange: (patch: Partial<OrchestrationRole>) => void
  onRemove: () => void
}

function agentOption(agent: OrchestrationRole['agent'], theme: Theme) {
  return (
    <IconLabel>
      <AgentIcon type={agent} size={14} theme={theme} />
      {agentLabel(agent)}
    </IconLabel>
  )
}

export function RoleCard({
  role,
  index,
  label,
  roles,
  open,
  nameDraft,
  codex,
  theme,
  onToggle,
  onRename,
  onChange,
  onRemove,
}: Props) {
  const t = useT()
  const bodyId = useId()
  const isCodex = role.agent === 'codex'
  const effortsOf = (model: string | null): readonly string[] => {
    if (isCodex) return codex.effortsOf(model)
    if (role.agent === 'claude') return CLAUDE_EFFORTS
    // OpenCode picks its effort with the model.
    return role.agent === 'antigravity' ? ANTIGRAVITY_EFFORTS : []
  }
  const efforts = effortsOf(role.model)
  const listedModels = isCodex
    ? (codex.models ?? []).map((option) => ({ value: option.model, label: option.name }))
    : []
  const modelName =
    listedModels.find((option) => option.value === role.model)?.label ??
    role.model ??
    t('prefs.orchestrationCliDefault')

  const setModel = (value: string) => {
    if (value !== '' && !isOrchestrationName(value)) return
    const model = value || null
    const effort = role.effort && effortsOf(model).includes(role.effort) ? role.effort : null
    onChange({ model, effort })
  }

  const modelOptions = [
    { value: '', label: t('prefs.orchestrationCliDefault') },
    ...listedModels,
    ...(role.model && !listedModels.some((option) => option.value === role.model)
      ? [{ value: role.model, label: role.model }]
      : []),
  ]

  const fallbackOptions = [
    { value: '', label: t('prefs.orchestrationFallbackNone') },
    ...[...new Set(roles.map((other) => other.name))]
      .filter((other) => canFallBackToName(role, other, roles))
      .map((other) => ({ value: other, label: other })),
  ]

  const plannerOptions = [
    { value: '', label: t('prefs.orchestrationOrchestratorAny') },
    ...PLANNERS.map((agent) => ({ value: agent, label: agentOption(agent, theme) })),
  ].map((option) => ({
    ...option,
    // One row per name and planner.
    disabled: roles.some(
      (other, i) =>
        i !== index && other.name === role.name && (other.orchestrator ?? '') === option.value,
    ),
  }))

  return (
    <div className={`${styles.card} ${open ? styles.cardOpen : ''}`}>
      <div className={styles.header}>
        <button
          type="button"
          className={styles.toggle}
          aria-expanded={open}
          aria-controls={bodyId}
          aria-label={t('prefs.orchestrationEditRole', { name: label })}
          onClick={onToggle}
        >
          <AgentIcon type={role.agent} size={16} theme={theme} />
          <span className={styles.name}>{role.name || String(index + 1)}</span>
          <span className={styles.meta}>
            <span>{modelName}</span>
            {role.effort ? <span>{role.effort}</span> : null}
            {role.readOnly ? <span>{t('prefs.orchestrationReadOnly')}</span> : null}
            {role.timeoutSeconds !== null ? (
              <span>
                {t('prefs.orchestrationSecondsShort', { n: String(role.timeoutSeconds) })}
              </span>
            ) : null}
            {role.orchestrator ? (
              <span>
                {t('prefs.orchestrationPlannerBadge', { agent: agentLabel(role.orchestrator) })}
              </span>
            ) : null}
            {role.fallback ? (
              <span title={t('prefs.orchestrationFallback')}>
                <CornerDownRight size={11} />
                {role.fallback}
              </span>
            ) : null}
          </span>
          <ChevronDown size={14} className={styles.chevron} />
        </button>
        <IconButton
          size="sm"
          type="button"
          aria-label={t('prefs.orchestrationRemoveRole', { name: label })}
          onClick={onRemove}
        >
          <Trash2 size={14} />
        </IconButton>
      </div>

      {open ? (
        <div className={styles.body} id={bodyId}>
          <label className={styles.field}>
            <span className={styles.fieldLabel}>{t('prefs.orchestrationRoleName')}</span>
            <Input
              value={nameDraft ?? role.name}
              aria-label={t('prefs.orchestrationRoleNameFor', { name: label })}
              aria-invalid={nameDraft !== null}
              spellCheck={false}
              onChange={(event) => onRename(event.target.value)}
            />
          </label>
          <div className={styles.field}>
            <span className={styles.fieldLabel}>{t('prefs.orchestrationAgent')}</span>
            <Dropdown
              value={role.agent}
              ariaLabel={t('prefs.orchestrationAgentFor', { name: label })}
              options={WORKER_AGENTS.map((agent) => ({
                value: agent,
                label: agentOption(agent, theme),
              }))}
              onChange={(value) => {
                const agent = WORKER_AGENTS.find((entry) => entry === value)
                // A model and its efforts belong to one CLI, and only Codex launches read-only.
                if (agent && agent !== role.agent)
                  onChange({ agent, model: null, effort: null, readOnly: false })
              }}
            />
          </div>
          <div className={styles.field}>
            <span className={styles.fieldLabel}>{t('prefs.orchestrationOrchestrator')}</span>
            <Dropdown
              value={role.orchestrator ?? ''}
              ariaLabel={t('prefs.orchestrationOrchestratorFor', { name: label })}
              options={plannerOptions}
              onChange={(value) =>
                onChange({ orchestrator: PLANNERS.find((agent) => agent === value) })
              }
            />
            <span className={styles.fieldHint}>{t('prefs.orchestrationOrchestratorHint')}</span>
          </div>
          <div className={styles.field}>
            <span className={styles.fieldLabel}>{t('prefs.orchestrationModel')}</span>
            <Dropdown
              value={role.model ?? ''}
              ariaLabel={t('prefs.orchestrationModelFor', { name: label })}
              options={modelOptions}
              searchable
              allowCustomValue
              customOptionLabel={(value) =>
                t('prefs.orchestrationCustomModel', { value: value.trim() })
              }
              onChange={(value) => setModel(value.trim())}
            />
            {isCodex && codex.failed ? (
              <span className={styles.fieldHint}>{t('prefs.orchestrationModelsFailed')}</span>
            ) : null}
          </div>
          {efforts.length > 0 ? (
            <div className={styles.field}>
              <span className={styles.fieldLabel}>{t('prefs.orchestrationEffort')}</span>
              <Dropdown
                value={role.effort ?? ''}
                ariaLabel={t('prefs.orchestrationEffortFor', { name: label })}
                options={[
                  { value: '', label: t('prefs.orchestrationModelDefault') },
                  ...efforts.map((effort) => ({ value: effort, label: effort })),
                ]}
                onChange={(value) => onChange({ effort: value || null })}
              />
            </div>
          ) : null}
          <label className={styles.field}>
            <span className={styles.fieldLabel}>{t('prefs.orchestrationBudget')}</span>
            <Input
              type="number"
              min={0}
              max={MAX_TIMEOUT_SECONDS}
              step={1}
              placeholder={t('prefs.orchestrationBudgetDefault')}
              value={role.timeoutSeconds ?? ''}
              aria-label={t('prefs.orchestrationTimeoutFor', { name: label })}
              onChange={(event) => {
                const seconds = secondsFrom(event.target.value)
                if (seconds !== undefined) onChange({ timeoutSeconds: seconds })
              }}
            />
          </label>
          <div className={styles.field}>
            <span className={styles.fieldLabel}>{t('prefs.orchestrationFallback')}</span>
            <Dropdown
              value={role.fallback ?? ''}
              ariaLabel={t('prefs.orchestrationFallbackFor', { name: label })}
              options={fallbackOptions}
              onChange={(value) => onChange({ fallback: value || null })}
            />
            <span className={styles.fieldHint}>{t('prefs.orchestrationFallbackHint')}</span>
          </div>
          <div className={styles.field}>
            <span className={styles.fieldLabel}>{t('prefs.orchestrationReadOnly')}</span>
            <div className={styles.switchField}>
              <span className={styles.fieldHint}>
                {isCodex ? t('prefs.orchestrationReadOnlyHint') : t('prefs.orchestrationCodexOnly')}
              </span>
              <Switch
                checked={role.readOnly}
                label={t('prefs.orchestrationReadOnlyFor', { name: label })}
                disabled={!isCodex}
                onChange={(readOnly) => onChange({ readOnly })}
              />
            </div>
          </div>
          {nameDraft !== null ? (
            <p className={styles.error}>{t('prefs.orchestrationRoleNameInvalid')}</p>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
