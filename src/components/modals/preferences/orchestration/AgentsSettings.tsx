import { Plus, RotateCcw } from 'lucide-react'
import { useMemo, useState } from 'react'

import { useT } from '../../../../lib/i18n'
import {
  isProtectedRuleSet,
  resolveRuleSets,
  ruleSetsEditorState,
  uniqueRuleSetName,
} from '../../../../lib/orchestrator/workerRules'
import type { RuleSet } from '../../../../lib/types'
import { useProjectsStore } from '../../../../stores/projectsStore'
import { Button } from '../../../ui/Button'
import { AgentRow, PlannerAgentRow } from './AgentRow'
import styles from './AgentsSettings.module.css'
import { useDefaultRuleSets } from './useDefaultRuleSets'
import { useOrchestrationSettings } from './useOrchestrationSettings'

const PLANNER_ROW = '__planner'

export function AgentsSettings() {
  const t = useT()
  const storedRuleSets = useProjectsStore((state) => state.preferences.workerRuleSets)
  const setPreferences = useProjectsStore((state) => state.setPreferences)
  const { settings, save } = useOrchestrationSettings()
  const defaults = useDefaultRuleSets()
  const [open, setOpen] = useState<string | null>(null)
  const ruleSets = useMemo(
    () => resolveRuleSets(storedRuleSets, defaults.sets),
    [storedRuleSets, defaults.sets],
  )
  const editorState = ruleSetsEditorState(storedRuleSets, defaults.status)
  // A list built without Alethe's own sets would silently drop General from every worker
  const canEdit = editorState === 'ready'

  const toggle = (id: string) => setOpen(open === id ? null : id)
  const saveRuleSets = (next: RuleSet[]) => setPreferences({ workerRuleSets: next })
  const patchSet = (id: string, patch: Partial<RuleSet>) =>
    saveRuleSets(ruleSets.map((set) => (set.id === id ? { ...set, ...patch } : set)))
  const addAgent = () => {
    const id = `custom-${crypto.randomUUID()}`
    const name = uniqueRuleSetName(ruleSets, t('prefs.agentNewName'))
    saveRuleSets([...ruleSets, { id, name, text: '', when: '' }])
    setOpen(id)
  }

  const general = ruleSets.find(isProtectedRuleSet)
  const workers = ruleSets.filter((set) => !isProtectedRuleSet(set))
  const row = (set: RuleSet) => (
    <AgentRow
      key={`${set.id}:${set.name}`}
      set={set}
      allSets={ruleSets}
      ours={defaults.sets.find((entry) => entry.id === set.id)}
      open={open === set.id}
      onToggle={() => toggle(set.id)}
      onPatch={(patch) => patchSet(set.id, patch)}
      onDelete={() => saveRuleSets(ruleSets.filter((entry) => entry.id !== set.id))}
    />
  )

  return (
    <div className={styles.list}>
      <PlannerAgentRow
        value={settings.plannerInstructions}
        open={open === PLANNER_ROW}
        onToggle={() => toggle(PLANNER_ROW)}
        onChange={(plannerInstructions) => save({ plannerInstructions })}
      />
      {general ? row(general) : null}
      <p className={styles.group}>{t('prefs.agentsWorkerTypes')}</p>
      {workers.map(row)}
      {editorState === 'loading' ? (
        <p className={styles.state}>{t('prefs.ruleSetsLoading')}</p>
      ) : editorState === 'unavailable' ? (
        <div className={styles.state}>
          <span className={styles.error}>{t('prefs.ruleSetsUnavailable')}</span>
          <Button size="sm" type="button" onClick={() => void defaults.reload()}>
            {t('prefs.ruleSetsRetry')}
          </Button>
        </div>
      ) : ruleSets.length === 0 ? (
        <p className={styles.state}>{t('prefs.ruleSetsEmpty')}</p>
      ) : null}
      <div className={styles.footer}>
        <Button size="sm" type="button" disabled={!canEdit} onClick={addAgent}>
          <Plus size={14} />
          {t('prefs.agentNew')}
        </Button>
        <Button size="sm" type="button" onClick={() => setPreferences({ workerRuleSets: null })}>
          <RotateCcw size={13} />
          {t('prefs.ruleSetsRestoreAll')}
        </Button>
      </div>
    </div>
  )
}
