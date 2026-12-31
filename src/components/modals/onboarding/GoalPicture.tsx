import { Check, FileText, Folder, SquareTerminal } from 'lucide-react'

import { useT } from '../../../lib/i18n'
import type { OnboardingGoal, RoutedAgents } from '../../../lib/onboarding/goals'
import type { ChatAgent } from '../../../lib/types'
import styles from './GoalPicture.module.css'
import { ThemedAgentIcon } from './ThemedAgentIcon'

const NAMES: Record<ChatAgent, string> = {
  claude: 'Claude Code',
  codex: 'Codex',
  opencode: 'OpenCode',
}

type Pair = { lead: ChatAgent; helper: ChatAgent }

/** The part of the app each goal is about, drawn small. Decorative: the card's text says it. */
export function GoalPicture({ goal, agents }: { goal: OnboardingGoal; agents: RoutedAgents }) {
  const lead = agents.claude || !agents.codex ? 'claude' : 'codex'
  const helper = agents.codex ? 'codex' : 'claude'
  const Picture = goal === 'save' ? Usage : goal === 'speed' ? Team : Sample
  return (
    <span className={styles.picture} aria-hidden="true">
      <Picture lead={lead} helper={helper} />
    </span>
  )
}

/** The plan's meters, still low. */
function Usage({ lead, helper }: Pair) {
  const t = useT()
  const meters = [
    { agent: lead, used: 24 },
    { agent: helper, used: 11 },
  ].filter(({ agent }, index) => index === 0 || agent !== lead)
  return (
    <span className={styles.panel}>
      <span className={styles.caption}>{t('onboarding.goals.picUsage')}</span>
      {meters.map(({ agent, used }) => (
        <span key={agent} className={styles.meter}>
          <ThemedAgentIcon type={agent} size={18} />
          <span>{NAMES[agent]}</span>
          <b>{used}%</b>
          <i>
            <i data-agent={agent} style={{ width: `${used}%` }} />
          </i>
        </span>
      ))}
    </span>
  )
}

const WORKER_X = [0, 77, 154]
const WORKER_W = 72

/** One agent splits the task and the others work side by side. */
function Team({ lead, helper }: Pair) {
  const t = useT()
  const tasks = [
    { text: t('onboarding.starter.example.screen'), agent: lead },
    { text: t('onboarding.starter.example.server'), agent: helper },
    { text: t('onboarding.starter.example.tests'), agent: lead },
  ]
  return (
    <span className={styles.team}>
      <svg viewBox="0 0 226 168">
        <path d="M113 34 V68 M36 68 V60 Q36 52 44 52 H182 Q190 52 190 60 V68" />
        <path d="M113 120 V140 M36 120 V122 Q36 130 44 130 H182 Q190 130 190 122 V120" />
      </svg>
      <span className={styles.node} style={{ left: 48, top: 0, width: 130, height: 34 }}>
        <ThemedAgentIcon type={lead} size={18} />
        {NAMES[lead]}
      </span>
      {tasks.map(({ text, agent }, index) => (
        <span
          key={text}
          className={styles.worker}
          style={{ left: WORKER_X[index], top: 68, width: WORKER_W, height: 52 }}
        >
          <ThemedAgentIcon type={agent} size={18} />
          {text}
        </span>
      ))}
      <span className={styles.node} style={{ left: 58, top: 140, width: 110, height: 28 }}>
        <Check size={14} strokeWidth={2.4} />
        {t('onboarding.goals.picResult')}
      </span>
    </span>
  )
}

/** The sample project in the sidebar, there to look around. */
function Sample({ lead }: Pair) {
  const t = useT()
  return (
    <span className={styles.panel} data-list>
      <span className={styles.project}>
        <Folder size={16} strokeWidth={1.8} />
        {t('onboarding.setup.sample')}
      </span>
      <span className={styles.entry} data-on>
        <ThemedAgentIcon type={lead} size={16} />
        {t('chatMode.new')}
      </span>
      <span className={styles.entry}>
        <SquareTerminal size={16} strokeWidth={1.8} />
        {t('onboarding.starter.terminal')}
      </span>
      <span className={styles.entry}>
        <FileText size={16} strokeWidth={1.8} />
        start-here.md
      </span>
    </span>
  )
}
