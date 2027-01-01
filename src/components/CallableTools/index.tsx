import { RefreshCw } from 'lucide-react'
import { useCallback } from 'react'

import { useT } from '../../lib/i18n'
import { hasComboPastSwitch, withSwitch } from '../../lib/orchestrator/callableTools'
import { useProjectsStore } from '../../stores/projectsStore'
import { CallableMap } from './CallableMap'
import styles from './CallableTools.module.css'
import { useCallableAgents } from './useCallableAgents'

/** The agents and models planners can call, each with a switch. */
export function CallableTools() {
  const t = useT()
  const { agents, load } = useCallableAgents()
  const turnedOff = useProjectsStore((state) => state.preferences.orchestration.turnedOff)
  const isLoading = agents.some(({ loading }) => loading)

  const turn = useCallback((key: string, on: boolean) => {
    const { preferences, setPreferences } = useProjectsStore.getState()
    const { orchestration } = preferences
    setPreferences({
      orchestration: { ...orchestration, turnedOff: withSwitch(orchestration.turnedOff, key, on) },
    })
  }, [])

  return (
    <div className={styles.tools}>
      <button
        type="button"
        className={styles.refresh}
        disabled={isLoading}
        onClick={() => {
          for (const { agent } of agents) void load(agent, true)
        }}
      >
        <RefreshCw size={13} className={isLoading ? styles.spinning : undefined} aria-hidden />
        {t('callable.refresh')}
      </button>
      <CallableMap
        agents={agents}
        turnedOff={turnedOff}
        onSwitch={turn}
        onInstalled={(agent) => void load(agent)}
      />
      {agents.some((entry) => hasComboPastSwitch(entry, turnedOff)) ? (
        <p className={styles.note}>{t('callable.comboNote')}</p>
      ) : null}
    </div>
  )
}
