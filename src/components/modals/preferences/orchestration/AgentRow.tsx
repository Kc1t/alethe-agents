import { ChevronRight, type LucideIcon, RotateCcw, Trash2 } from 'lucide-react'
import { useId, useState } from 'react'

import { useT } from '../../../../lib/i18n'
import { MAX_PLANNER_INSTRUCTIONS_LENGTH } from '../../../../lib/orchestrator/orchestrationSettings'
import {
  isDuplicateRuleSetName,
  isProtectedRuleSet,
} from '../../../../lib/orchestrator/workerRules'
import type { RuleSet } from '../../../../lib/types'
import { Button } from '../../../ui/Button'
import { Input, Textarea } from '../../../ui/Input'
import { agentIcon, PLANNER_ICON } from './agentIcons'
import styles from './AgentRow.module.css'

type HeadProps = {
  icon: LucideIcon
  name: string
  summary: string
  faint: boolean
  open: boolean
  bodyId: string
  onToggle: () => void
}

function RowHead({ icon: Icon, name, summary, faint, open, bodyId, onToggle }: HeadProps) {
  const t = useT()
  return (
    <button
      type="button"
      className={styles.head}
      aria-expanded={open}
      aria-controls={bodyId}
      aria-label={t('prefs.agentEdit', { name })}
      onClick={onToggle}
    >
      <Icon size={15} className={styles.icon} aria-hidden />
      <span className={styles.name}>{name}</span>
      <span className={faint ? styles.summaryFaint : styles.summary}>{summary}</span>
      <ChevronRight size={14} className={styles.chevron} aria-hidden />
    </button>
  )
}

type PlannerProps = {
  value: string
  open: boolean
  onToggle: () => void
  onChange: (value: string) => void
}

export function PlannerAgentRow({ value, open, onToggle, onChange }: PlannerProps) {
  const t = useT()
  const bodyId = useId()
  const summary = value.trim() ? value.trim().split('\n')[0] : t('prefs.agentPlannerSummary')
  return (
    <div className={open ? styles.rowOpen : styles.row}>
      <RowHead
        icon={PLANNER_ICON}
        name={t('prefs.agentPlanner')}
        summary={summary}
        faint={false}
        open={open}
        bodyId={bodyId}
        onToggle={onToggle}
      />
      {open ? (
        <div className={styles.body} id={bodyId}>
          <div className={styles.field}>
            <span className={styles.label}>{t('prefs.agentPlannerInstructions')}</span>
            <Textarea
              className={styles.text}
              rows={6}
              maxLength={MAX_PLANNER_INSTRUCTIONS_LENGTH}
              value={value}
              placeholder={t('prefs.agentPlannerPlaceholder')}
              aria-label={t('prefs.agentPlannerInstructions')}
              onChange={(event) => onChange(event.target.value)}
            />
            <span className={styles.hint}>{t('prefs.agentPlannerHint')}</span>
          </div>
        </div>
      ) : null}
    </div>
  )
}

type AgentProps = {
  set: RuleSet
  allSets: readonly RuleSet[]
  ours: RuleSet | undefined
  open: boolean
  onToggle: () => void
  onPatch: (patch: Partial<RuleSet>) => void
  onDelete: () => void
}

// The name is a draft committed on blur: a duplicate would be a set the planner can never reach
export function AgentRow({ set, allSets, ours, open, onToggle, onPatch, onDelete }: AgentProps) {
  const t = useT()
  const bodyId = useId()
  const general = isProtectedRuleSet(set)
  const name = general ? t('prefs.agentGeneral') : set.name
  const when = set.when ?? ''
  const [draftName, setDraftName] = useState(set.name)
  const [rejectedName, setRejectedName] = useState<string | null>(null)
  const duplicate = isDuplicateRuleSetName(allSets, draftName, set.id)
  const hintId = `${bodyId}-name`

  const commitName = () => {
    if (draftName === set.name) return
    if (duplicate) {
      setRejectedName(draftName)
      setDraftName(set.name)
      return
    }
    setRejectedName(null)
    onPatch({ name: draftName })
  }

  const changed =
    ours !== undefined &&
    (ours.text !== set.text || ours.name !== set.name || (ours.when ?? '') !== when)
  const restore = () => {
    if (!ours) return
    if (isDuplicateRuleSetName(allSets, ours.name, set.id)) {
      setRejectedName(ours.name)
      onPatch({ text: ours.text, when: ours.when ?? '' })
      return
    }
    onPatch({ name: ours.name, text: ours.text, when: ours.when ?? '' })
  }

  const nameHint = duplicate
    ? t('prefs.ruleSetDuplicate')
    : rejectedName
      ? t('prefs.ruleSetDuplicateRejected', { name: rejectedName })
      : null

  return (
    <div className={open ? styles.rowOpen : styles.row}>
      <RowHead
        icon={agentIcon(set.id)}
        name={name}
        summary={general ? t('prefs.agentGeneralSummary') : when || t('prefs.agentNoWhen')}
        faint={!general && !when}
        open={open}
        bodyId={bodyId}
        onToggle={onToggle}
      />
      {open ? (
        <div className={styles.body} id={bodyId}>
          {general ? null : (
            <div className={styles.pair}>
              <div className={styles.field}>
                <span className={styles.label}>{t('prefs.agentName')}</span>
                <Input
                  value={draftName}
                  aria-label={t('prefs.agentNameFor', { name: set.name })}
                  aria-invalid={duplicate || undefined}
                  aria-describedby={nameHint ? hintId : undefined}
                  onChange={(event) => {
                    setDraftName(event.target.value)
                    setRejectedName(null)
                  }}
                  onBlur={commitName}
                  onKeyDown={(event) => {
                    if (event.key !== 'Enter') return
                    event.preventDefault()
                    event.currentTarget.blur()
                  }}
                />
                {nameHint ? (
                  <span id={hintId} className={styles.warn}>
                    {nameHint}
                  </span>
                ) : null}
              </div>
              <div className={styles.field}>
                <span className={styles.label}>{t('prefs.agentWhen')}</span>
                <Input
                  value={when}
                  placeholder={t('prefs.agentWhenPlaceholder')}
                  aria-label={t('prefs.agentWhenFor', { name: set.name })}
                  onChange={(event) => onPatch({ when: event.target.value })}
                />
                <span className={styles.hint}>{t('prefs.agentWhenHint')}</span>
              </div>
            </div>
          )}
          <div className={styles.field}>
            <span className={styles.label}>{t('prefs.agentInstructions')}</span>
            <Textarea
              className={styles.text}
              rows={8}
              value={set.text}
              aria-label={t('prefs.agentInstructionsFor', { name })}
              onChange={(event) => onPatch({ text: event.target.value })}
            />
            <span className={styles.hint}>
              {general ? t('prefs.agentGeneralHint') : t('prefs.agentInstructionsHint')}
            </span>
          </div>
          {changed || !general ? (
            <div className={styles.actions}>
              {changed ? (
                <Button size="sm" type="button" onClick={restore}>
                  <RotateCcw size={13} />
                  {t('prefs.agentRestore')}
                </Button>
              ) : null}
              {general ? null : (
                <Button variant="danger-quiet" size="sm" type="button" onClick={onDelete}>
                  <Trash2 size={13} />
                  {t('prefs.agentRemove')}
                </Button>
              )}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
