import { type ReactElement, useState } from 'react'

import { useT } from '../../lib/i18n'
import { AGENT_TYPE_LABELS } from '../../lib/types'
import { useHomeAgentsStore } from '../../stores/homeAgentsStore'
import { useProjectsStore } from '../../stores/projectsStore'
import { AgentInstallButton } from '../AgentInstall/AgentInstallButton'
import { AgentIcon } from '../icons/AgentIcons'
import { Button } from '../ui/Button'
import styles from './HomeInstall.module.css'
const FIRST_AGENTS = ['claude', 'codex', 'opencode', 'cursor'] as const
export function HomeInstall(): ReactElement {
  const t = useT()
  const [all, setAll] = useState(false)
  const theme = useProjectsStore((s) => s.preferences.uiTheme)
  const error = useHomeAgentsStore((s) => s.error)
  const agents = all
    ? Object.keys(AGENT_TYPE_LABELS).filter(
        (agent): agent is keyof typeof AGENT_TYPE_LABELS =>
          agent in AGENT_TYPE_LABELS && agent !== 'shell' && agent !== 'wsl',
      )
    : FIRST_AGENTS
  return (
    <section className={styles.root}>
      <h2>{t('home.chooseAI')}</h2>
      <p>{t('home.chooseAIDesc')}</p>
      <div className={styles.cards}>
        {agents.map((agent) => (
          <div key={agent}>
            <AgentIcon type={agent} theme={theme} size={24} />
            <strong>{AGENT_TYPE_LABELS[agent]}</strong>
            <AgentInstallButton
              agent={agent}
              label={AGENT_TYPE_LABELS[agent]}
              onInstalled={() => void useHomeAgentsStore.getState().scan()}
            />
          </div>
        ))}
      </div>
      <div className={styles.links}>
        {!all && (
          <Button variant="link" onClick={() => setAll(true)}>
            {t('home.viewAll')}
          </Button>
        )}
        <Button variant="link" onClick={() => void useHomeAgentsStore.getState().scan()}>
          {t('home.scanAgain')}
        </Button>
      </div>
      {error && <p role="alert">{error}</p>}
    </section>
  )
}
