import type { CSSProperties } from 'react'

import { agentLabel } from '../../lib/agents/agentProviders'
import { useT } from '../../lib/i18n'
import { type CallableAgent, countOn } from '../../lib/orchestrator/callableTools'
import { useProjectsStore } from '../../stores/projectsStore'
import { AgentIcon } from '../icons/AgentIcons'
import { Switch } from '../ui/Switch'
import styles from './AgentCard.module.css'

type Props = {
  entry: CallableAgent
  turnedOff: readonly string[]
  style?: CSSProperties
  onSwitch: (key: string, on: boolean) => void
}

/** One CLI, with how many of its models are on. */
export function AgentCard({ entry, turnedOff, style, onSwitch }: Props) {
  const t = useT()
  const theme = useProjectsStore((state) => state.preferences.uiTheme)
  const { agent, installed, loading } = entry
  const name = agentLabel(agent)
  const isOn = !turnedOff.includes(agent)
  const { on, total } = countOn(entry, turnedOff)

  const status = () => {
    if (installed === false) return t('callable.notInstalled')
    if (!isOn) return t('callable.off')
    if (total > 0) return t('callable.count', { on, total })
    return t(loading ? 'callable.loading' : 'callable.defaultModel')
  }

  return (
    <div className={styles.card} style={style} data-on={isOn && installed !== false}>
      <span className={styles.icon} aria-hidden>
        <AgentIcon type={agent} size={20} theme={theme} />
      </span>
      <span className={styles.text}>
        <strong>{name}</strong>
        <small>{status()}</small>
      </span>
      {installed === false ? null : (
        <Switch
          checked={isOn}
          label={t('callable.allow', { name })}
          onChange={(next) => onSwitch(agent, next)}
        />
      )}
    </div>
  )
}
