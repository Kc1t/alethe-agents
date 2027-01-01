import { ArrowUp, Folder } from 'lucide-react'
import type { ReactElement } from 'react'

import { useT } from '../../../lib/i18n'
import { useProjectsStore } from '../../../stores/projectsStore'
import { AgentIcon } from '../../icons/AgentIcons'
import { DotmCheck, DotmCircular2 } from '../../ui/DotmCircular2'
import { GhostLine } from '../../ui/EmptyPreview'
import styles from './LearnDrawing.module.css'
import type { LEARN_LESSONS } from './learnLessons'

type Props = { lesson: (typeof LEARN_LESSONS)[number]['id'] }
const DRAWING_AGENTS = ['claude', 'codex', 'opencode'] as const
export function LearnDrawing({ lesson }: Props): ReactElement {
  const t = useT()
  const theme = useProjectsStore((s) => s.preferences.uiTheme)
  return (
    <div className={styles.picture} aria-hidden="true">
      {lesson === 'ask' && (
        <div className={styles.prompt}>
          <span>{t('home.learn.example')}</span>
          <div>
            <AgentIcon type="claude" size={15} theme={theme} />
            Claude Code
            <Folder size={13} />
            {t('home.learn.exampleFolder')}
            <span className={styles.send}>
              <ArrowUp size={14} />
            </span>
          </div>
        </div>
      )}
      {lesson === 'follow' && (
        <div className={styles.statuses}>
          <span>
            <DotmCheck mark="waiting" color="var(--status-waiting)" />
            {t('home.learn.waiting')}
          </span>
          <span>
            <DotmCircular2 size={14} dotSize={2} color="var(--status-working)" />
            {t('home.learn.working')}
          </span>
          <span>
            <DotmCheck color="var(--fg)" />
            {t('home.learn.finished')}
          </span>
          <span>
            <DotmCheck mark="idle" color="var(--fg-faint)" />
            {t('home.learn.idle')}
          </span>
        </div>
      )}
      {lesson === 'split' && (
        <div className={styles.fan}>
          <code>/orchestrate</code>
          <svg className={styles.connections} viewBox="0 0 70 120">
            <path d="M2 60C35 60 35 16 68 16M2 60H68M2 60C35 60 35 104 68 104" />
          </svg>
          <div>
            {DRAWING_AGENTS.map((agent) => (
              <span key={agent}>
                <AgentIcon type={agent} size={22} theme={theme} />
              </span>
            ))}
          </div>
        </div>
      )}
      {lesson === 'arrange' && (
        <div className={styles.grid}>
          {DRAWING_AGENTS.map((agent) => (
            <div key={agent}>
              <AgentIcon type={agent} size={16} theme={theme} />
              <GhostLine width="80%" />
              <GhostLine width="55%" />
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
