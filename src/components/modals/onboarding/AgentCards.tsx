import { useState } from 'react'

import { type TFunction, useT } from '../../../lib/i18n'
import type { ToolCount } from '../../../lib/onboarding/tools'
import { AgentInstallButton } from '../../AgentInstall/AgentInstallButton'
import { AgentUpdateButton } from '../../AgentInstall/AgentUpdateButton'
import styles from './AgentCards.module.css'
import { ThemedAgentIcon } from './ThemedAgentIcon'
import type { AgentScan, CodingAgent } from './useAgentScan'

/** How many cards, with the one that installs, still fit in one row at full size. */
const ROOMY_CARDS = 4

type Props = {
  scan: AgentScan
  enabled: Partial<Record<string, boolean>>
  onToggle: (agent: CodingAgent, value: boolean) => void
  onInstalled: (agent: CodingAgent) => void
}

function toolText(count: ToolCount | undefined, t: TFunction): string {
  if (!count) return ''
  const mcps =
    count.mcps === 0
      ? t('onboarding.setup.noMcp')
      : count.mcps === 1
        ? t('onboarding.setup.oneMcp')
        : t('onboarding.setup.mcps', { count: count.mcps })
  if (count.skills === 0) return mcps
  const skills =
    count.skills === 1
      ? t('onboarding.setup.oneSkill')
      : t('onboarding.setup.skills', { count: count.skills })
  return `${mcps}, ${skills}`
}

export function AgentCards({ scan, enabled, onToggle, onInstalled }: Props) {
  const t = useT()
  const [expanded, setExpanded] = useState(false)

  if (scan.scanning) {
    return (
      <div className={styles.cards} aria-hidden="true">
        {Array.from({ length: ROOMY_CARDS }, (_, index) => (
          <span key={index} className={styles.placeholder} />
        ))}
      </div>
    )
  }

  const nothing = scan.installed.length === 0
  const compact = scan.installed.length + 1 > ROOMY_CARDS

  return (
    <>
      {nothing ? null : (
        <div className={styles.cards} data-compact={compact || undefined}>
          {scan.installed.map((agent) => (
            <span key={agent.id} className={styles.slot}>
              <button
                type="button"
                role="checkbox"
                aria-checked={enabled[agent.id] !== false}
                data-agent={agent.id}
                className={styles.card}
                onClick={() => onToggle(agent.id, enabled[agent.id] === false)}
              >
                <ThemedAgentIcon type={agent.id} size={compact ? 44 : 72} />
                <span className={styles.name}>{agent.label}</span>
                <span className={styles.tools}>{toolText(scan.tools[agent.id], t)}</span>
              </button>
              {agent.outdated ? (
                <span className={styles.update}>
                  <AgentUpdateButton
                    agent={agent.id}
                    label={agent.label}
                    onUpdated={() => onInstalled(agent.id)}
                  />
                </span>
              ) : null}
            </span>
          ))}
          {scan.missing.length > 0 ? (
            <button
              type="button"
              aria-expanded={expanded}
              className={styles.card}
              onClick={() => setExpanded((value) => !value)}
            >
              <span className={styles.more}>+{scan.missing.length}</span>
              <span className={styles.name}>{t('onboarding.setup.installOther')}</span>
              <span className={styles.tools} />
            </button>
          ) : null}
        </div>
      )}
      {nothing || expanded ? (
        <ul className={styles.missing}>
          {scan.missing.map((agent) => (
            <li key={agent.id}>
              <ThemedAgentIcon type={agent.id} size={24} />
              <span>{agent.label}</span>
              <AgentInstallButton
                nested
                agent={agent.id}
                label={agent.label}
                onInstalled={() => onInstalled(agent.id)}
              />
            </li>
          ))}
        </ul>
      ) : null}
    </>
  )
}
