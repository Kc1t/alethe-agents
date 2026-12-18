import { useEffect, useState } from 'react'

import { useT } from '../../../lib/i18n'
import { isDuplicateRuleSetName, isProtectedRuleSet } from '../../../lib/orchestrator/workerRules'
import type { RuleSet } from '../../../lib/types'
import { Button } from '../../ui/Button'
import { Input } from '../../ui/Input'
import multiagentStyles from './MultiagentPage.module.css'

/**
 * One rule set.
 *
 * The name is edited as a draft and only committed when the field is left, because a duplicate has
 * to be refused: committing per keystroke would either store an unreachable set or reject the
 * half-typed names every real rename passes through.
 */
export function RuleSetCard({
  set,
  allSets,
  ours,
  onPatch,
  onDelete,
}: {
  set: RuleSet
  allSets: readonly RuleSet[]
  ours: RuleSet | undefined
  onPatch: (patch: Partial<RuleSet>) => void
  onDelete: () => void
}) {
  const t = useT()
  const isGeneral = isProtectedRuleSet(set)
  const [draftName, setDraftName] = useState(set.name)
  const [rejectedName, setRejectedName] = useState<string | null>(null)

  useEffect(() => {
    setDraftName(set.name)
    setRejectedName(null)
  }, [set.name])

  const duplicate = isDuplicateRuleSetName(allSets, draftName, set.id)

  const commitName = () => {
    if (draftName === set.name) return
    if (isDuplicateRuleSetName(allSets, draftName, set.id)) {
      // Say what happened and put the working name back, rather than dropping the edit in silence.
      setRejectedName(draftName)
      setDraftName(set.name)
      return
    }
    setRejectedName(null)
    onPatch({ name: draftName })
  }

  const hint = duplicate
    ? t('prefs.ruleSetDuplicate')
    : rejectedName
      ? t('prefs.ruleSetDuplicateRejected', { name: rejectedName })
      : null
  const hintId = `worker-rule-name-${set.id}`

  return (
    <div className={multiagentStyles.ruleSet}>
      <Input
        value={draftName}
        disabled={isGeneral}
        aria-label={t('prefs.ruleSetName')}
        aria-invalid={duplicate || undefined}
        aria-describedby={hint ? hintId : undefined}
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
      {hint ? (
        <span id={hintId} className={multiagentStyles.ruleWarn}>
          {hint}
        </span>
      ) : null}
      <textarea
        className={multiagentStyles.ruleText}
        value={set.text}
        rows={10}
        aria-label={t('prefs.ruleSetText')}
        onChange={(event) => onPatch({ text: event.target.value })}
      />
      <div className={multiagentStyles.ruleFoot}>
        <span className={multiagentStyles.ruleCount}>
          {t('prefs.ruleSetSize', { count: set.text.length })}
        </span>
        {ours ? (
          <Button
            size="sm"
            type="button"
            onClick={() => {
              // Another set may have taken our name while this one was renamed; restoring the text
              // is still right, restoring the name on top of it would not be.
              if (isDuplicateRuleSetName(allSets, ours.name, set.id)) {
                setRejectedName(ours.name)
                onPatch({ text: ours.text })
                return
              }
              onPatch({ name: ours.name, text: ours.text })
            }}
          >
            {t('prefs.shortcutRestore')}
          </Button>
        ) : null}
        {!isGeneral ? (
          <Button variant="danger-quiet" size="sm" type="button" onClick={onDelete}>
            {t('prefs.shortcutDelete')}
          </Button>
        ) : null}
      </div>
    </div>
  )
}
