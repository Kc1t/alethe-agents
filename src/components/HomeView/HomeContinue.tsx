import { Folder, Plus } from 'lucide-react'
import type { ReactElement } from 'react'

import { useT } from '../../lib/i18n'
import { AGENT_TYPE_LABELS } from '../../lib/types'
import { useChatStore } from '../../stores/chatStore'
import { useHomeAgentsStore } from '../../stores/homeAgentsStore'
import { useProjectsStore } from '../../stores/projectsStore'
import { useTerminalsStore } from '../../stores/terminalsStore'
import { useUiStore } from '../../stores/uiStore'
import { AgentIcon } from '../icons/AgentIcons'
import { Button } from '../ui/Button'
import { DotmCheck, DotmCircular2 } from '../ui/DotmCircular2'
import styles from './HomeContinue.module.css'
import { HomeInstall } from './HomeInstall'
import { homeProjects } from './homeProjects'
import { homeStatus } from './homeStatus'
import { NoRecentProjects } from './NoRecentProjects'
import { ProjectAgents } from './ProjectAgents'
import { useNeedsFirstAgent } from './useHomeAgents'

const AGENT_LABELS = new Map<string, string>(Object.entries(AGENT_TYPE_LABELS))
const PROJECT_LIMIT = 4
type Props = { now: number }
export function HomeContinue({ now }: Props): ReactElement {
  const t = useT()
  const installed = useHomeAgentsStore((s) => s.installed)
  const needsFirstAgent = useNeedsFirstAgent()
  const projects = useProjectsStore((s) => s.projects)
  const theme = useProjectsStore((s) => s.preferences.uiTheme)
  const runtime = useTerminalsStore((s) => s.byPtyId)
  const conversations = useChatStore((s) => s.conversations)
  const approvals = useChatStore((s) => s.approvals)
  const live = useChatStore((s) => s.live)
  const containers = useProjectsStore((s) => s.workspace.containers)
  const rows = homeProjects(projects, runtime, conversations, approvals, live, containers)
  const open = (id: string, chatId?: string): void => {
    if (chatId) {
      useChatStore.getState().select(chatId)
      useUiStore.getState().setActiveView('chat')
      return
    }
    const store = useProjectsStore.getState()
    store.setActiveProjectOnly(id)
    store.openContainerWithAllPanes(id)
    useUiStore.getState().setActiveView('workspace')
  }
  if (needsFirstAgent) return <HomeInstall />
  if (!projects.length) return <NoRecentProjects />
  return (
    <section className={styles.list}>
      <header>
        {t('home.continue')}
        {projects.length > PROJECT_LIMIT && (
          <Button variant="link" onClick={() => useUiStore.getState().setActiveView('workspace')}>
            {t('home.allProjects', { n: projects.length })}
          </Button>
        )}
      </header>
      {rows.slice(0, PROJECT_LIMIT).map((row) => (
        <div className={styles.row} key={row.project.id}>
          <button className={styles.main} onClick={() => open(row.project.id)}>
            <span className={`${styles.tile} ${row.project.terminals.length ? '' : styles.vacant}`}>
              {row.status === 'idle' && !row.project.terminals.length ? (
                <Folder size={17} />
              ) : (
                <AgentIcon type={row.agent} size={20} theme={theme} />
              )}
            </span>
            <span className={styles.copy}>
              <strong>{row.project.name}</strong>
              <span>
                {row.status === 'working' ? (
                  <DotmCircular2
                    size={14}
                    dotSize={2}
                    color="var(--status-working)"
                    ariaLabel={t('home.learn.working')}
                  />
                ) : row.status === 'finished' ? (
                  <DotmCheck color="var(--fg-muted)" ariaLabel={t('home.learn.finished')} />
                ) : (
                  <DotmCheck
                    mark={row.status === 'waiting' ? 'waiting' : 'idle'}
                    color={row.status === 'waiting' ? 'var(--status-waiting)' : 'var(--fg-faint)'}
                    ariaLabel={t(
                      row.status === 'waiting' ? 'home.learn.waiting' : 'home.learn.idle',
                    )}
                  />
                )}
                {row.status === 'idle' && !row.project.terminals.length
                  ? t('home.noOpenAI')
                  : homeStatus(row, now, t)}
              </span>
            </span>
          </button>
          {!row.project.terminals.length &&
            installed.slice(0, 3).map((agent) => (
              <Button
                key={agent}
                size="sm"
                className={styles.starter}
                title={AGENT_LABELS.get(agent) ?? agent}
                aria-label={t('home.openAgent', { agent: AGENT_LABELS.get(agent) ?? agent })}
                onClick={() =>
                  useUiStore
                    .getState()
                    .openModal_('newTerminal', { projectId: row.project.id, only: [agent] })
                }
              >
                <AgentIcon type={agent} size={18} theme={theme} />
              </Button>
            ))}
          <ProjectAgents project={row.project} primary={row.agent} />
          {row.status === 'waiting' && (
            <Button size="sm" onClick={() => open(row.project.id, row.chatId)}>
              {t('home.view')}
            </Button>
          )}
        </div>
      ))}
      {projects.length === 1 && !projects[0].terminals.length && (
        <button
          className={`${styles.row} ${styles.main}`}
          onClick={() => useUiStore.getState().openModal_('newProject')}
        >
          <span className={`${styles.tile} ${styles.vacant}`}>
            <Plus size={17} />
          </span>
          {t('ui.sidebar.newProject')}
        </button>
      )}
    </section>
  )
}
