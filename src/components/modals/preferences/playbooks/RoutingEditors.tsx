import { ExternalLink } from 'lucide-react'

import type { RoutingRoleDef } from '../../../../lib/playbooks/catalog'
import { gateName, modelName, taskRuleName } from '../../../../lib/playbooks/labels'
import { canFallBack, providerLabel, type RoutingWorkflow } from '../../../../lib/playbooks/state'
import { usePlaybooks } from './context'
import { Facts, Hint, PanelHead } from './fields'
import styles from './Playbooks.module.css'

export function OpenOrchestration() {
  const { t, openOrchestration } = usePlaybooks()
  if (!openOrchestration) return null
  return (
    <div className={styles.actions}>
      <button type="button" className={styles.button} onClick={openOrchestration}>
        <ExternalLink size={12} />
        {t('playbooks.openOrchestration')}
      </button>
    </div>
  )
}

export function RoutingRolePanel({ wf, role }: { wf: RoutingWorkflow; role: RoutingRoleDef }) {
  const { s, t } = usePlaybooks()
  const users = wf.rules.map((rule, i) => (rule.role === role.name ? i + 1 : null)).filter(Boolean)
  const fallback = wf.roles.find((other) => other.name === role.fallback)
  return (
    <>
      <PanelHead kind={t('playbooks.kindRoutingRole')} title={role.name} />
      <Hint>
        {users.length
          ? t('playbooks.roleUsedBy', { rules: users.join(', ') })
          : t('playbooks.roleUnused')}
      </Hint>
      <Facts
        rows={[
          [t('playbooks.fieldProvider'), providerLabel(s, role.agent)],
          [t('playbooks.fieldModel'), modelName(s, t, role.agent, role.model)],
          [t('playbooks.fieldEffort'), role.effort ?? t('playbooks.default')],
          [t('playbooks.readOnly'), role.readOnly ? t('playbooks.on') : t('playbooks.off')],
          [
            t('playbooks.whenLowTitle', { provider: providerLabel(s, role.agent) }),
            fallback && canFallBack(role, fallback) ? fallback.name : t('playbooks.keepRunning'),
          ],
        ]}
      />
      <Hint>{t('playbooks.routingReadOnly')}</Hint>
      <OpenOrchestration />
    </>
  )
}

export function RoutingRulesPanel({ wf }: { wf: RoutingWorkflow }) {
  const { s, t } = usePlaybooks()
  return (
    <>
      <PanelHead kind={t('playbooks.kindCondition')} title={t('playbooks.whichRole')} />
      <Hint>{t('playbooks.whichRoleHint')}</Hint>
      <Facts
        rows={wf.rules.map((rule, i) => [
          `${i + 1}. ${
            rule.gates.length
              ? t('playbooks.ruleWhile', {
                  rule: taskRuleName(t, rule),
                  gate: gateName(s, t, rule.gates[0]),
                })
              : taskRuleName(t, rule)
          }`,
          rule.role,
        ])}
      />
      <Hint>{t('playbooks.routingReadOnly')}</Hint>
      <OpenOrchestration />
    </>
  )
}
