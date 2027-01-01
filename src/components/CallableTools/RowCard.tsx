import { ChevronDown } from 'lucide-react'
import { createElement, type CSSProperties } from 'react'

import { agentLabel } from '../../lib/agents/agentProviders'
import { useT } from '../../lib/i18n'
import type { CallableModel, CallableRow } from '../../lib/orchestrator/callableTools'
import { pluginIcon } from '../../lib/plugins/icons'
import type { WorkerAgent } from '../../lib/types'
import { AgentInstallButton } from '../AgentInstall/AgentInstallButton'
import { ModelIcon } from '../icons/ModelIcon'
import { Switch } from '../ui/Switch'
import styles from './RowCard.module.css'

/** How many models of a combo its line names before it counts the rest. */
const NAMED = 2

type Props = {
  row: CallableRow
  agent: WorkerAgent
  style?: CSSProperties
  onSwitch: (key: string, on: boolean) => void
  /** Shows the rest of a CLI, or the models of a provider. */
  onToggle: (key: string) => void
  onInstalled: (agent: WorkerAgent) => void
}

const namesOf = (chain: CallableModel[]) => chain.map(({ name }) => name)

function chainText(chain: CallableModel[]): string {
  const rest = chain.length - NAMED
  return [...namesOf(chain.slice(0, NAMED)), ...(rest > 0 ? [`+${rest}`] : [])].join(' → ')
}

/** One thing under a CLI: a combo, a model, a provider, or what brings more of them. */
export function RowCard({ row, agent, style, onSwitch, onToggle, onInstalled }: Props) {
  const t = useT()
  if (row.kind === 'install') {
    return (
      <div className={styles.install} style={style}>
        <AgentInstallButton
          agent={agent}
          label={agentLabel(agent)}
          onInstalled={() => onInstalled(agent)}
          nested
        />
      </div>
    )
  }
  if (row.kind === 'more') {
    return (
      <button
        type="button"
        className={styles.more}
        style={style}
        aria-expanded={row.isOpen}
        onClick={() => onToggle(agent)}
      >
        <ChevronDown size={14} aria-hidden />
        {row.isOpen ? t('callable.less') : t('callable.more', { count: row.hidden })}
        {!row.isOpen && row.hiddenOff > 0 ? (
          <small>{t('callable.someOff', { count: row.hiddenOff })}</small>
        ) : null}
      </button>
    )
  }

  const switchOf = (name: string) => (
    <Switch
      checked={!row.isOff}
      disabled={row.isLocked}
      label={t('callable.allow', { name })}
      onChange={(next) => onSwitch(row.key, next)}
    />
  )
  const isOn = !row.isOff && !row.isLocked
  if (row.kind === 'group') {
    const { id, name, models } = row.group
    return (
      <div className={styles.card} style={style} data-on={isOn}>
        <button
          type="button"
          className={styles.group}
          aria-expanded={row.isOpen}
          onClick={() => onToggle(row.key)}
        >
          <span className={styles.icon} aria-hidden>
            <ModelIcon name={id} size={16} />
          </span>
          <span className={styles.provider}>{name}</span>
          <small>{models.length}</small>
          <ChevronDown size={14} aria-hidden />
        </button>
        {switchOf(name)}
      </div>
    )
  }

  const { name, chain } = row.model
  return (
    <div className={styles.card} style={style} data-on={isOn}>
      {chain ? (
        <span className={styles.icon} aria-hidden>
          {createElement(pluginIcon('road'), { size: 16 })}
        </span>
      ) : null}
      <span className={styles.text}>
        <span className={styles.name} title={name}>
          {name}
        </span>
        {chain ? <small title={namesOf(chain).join(' → ')}>{chainText(chain)}</small> : null}
      </span>
      {switchOf(name)}
    </div>
  )
}
