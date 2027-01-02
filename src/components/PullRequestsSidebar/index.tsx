import { ExternalLink, GitPullRequest, LoaderCircle, RefreshCw } from 'lucide-react'
import type { ReactElement } from 'react'
import { useCallback, useEffect, useState } from 'react'

import { useT } from '../../lib/i18n'
import { githubPrListForProject, type MyPullRequestSummary, openInBrowser } from '../../lib/tauri'
import { getProjectRepoRoot } from '../../lib/terminals/terminalFactory'
import { useTodosStore } from '../../plugins/todos/store'
import { useProjectsStore } from '../../stores/projectsStore'
import { EmptyPreview, GhostLine } from '../ui/EmptyPreview'
import styles from './PullRequestsSidebar.module.css'

const GHOST_PULL_REQUESTS = ['78%', '62%']

function GhostPullRequests(): ReactElement {
  return (
    <div className={styles.ghostCards}>
      {GHOST_PULL_REQUESTS.map((width) => (
        <div key={width} className={styles.ghostCard}>
          <div className={styles.ghostCardTop}>
            <GitPullRequest size={12} />
            <GhostLine width="38%" />
            <GhostLine width="14%" />
          </div>
          <GhostLine width={width} />
          <GhostLine width="44%" />
        </div>
      ))}
    </div>
  )
}

export function PullRequestsSidebar() {
  const t = useT()
  const todos = useTodosStore((state) => state.todos)
  const createTodoFromPullRequest = useTodosStore((state) => state.createTodoFromPullRequest)
  const activeProject = useProjectsStore((state) =>
    state.projects.find((project) => project.id === state.activeProjectId),
  )
  const repo = getProjectRepoRoot(activeProject)
  const [prs, setPrs] = useState<MyPullRequestSummary[]>([])
  // False when the project's folder could not be listed and the account-wide list was used.
  const [scoped, setScoped] = useState(Boolean(repo))
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const result = await githubPrListForProject(repo)
      setPrs(result.prs)
      setScoped(result.scoped)
    } catch (err) {
      setError(String(err))
    } finally {
      setLoading(false)
    }
  }, [repo])

  useEffect(() => {
    void load()
  }, [load])

  const isLinked = (pr: MyPullRequestSummary) =>
    todos.some((todo) => todo.prRepo === pr.repo && todo.prNumber === pr.number)

  return (
    <aside className={styles.sidebar} aria-label={t('prs.title')}>
      <header className={styles.header}>
        <div className={styles.heading}>
          <GitPullRequest size={16} />
          <span>{t('prs.title')}</span>
          <span className={styles.scope} title={scoped ? repo || undefined : undefined}>
            {scoped
              ? t('prs.scopeProject', { project: activeProject?.name ?? '' })
              : t('prs.scopeAll')}
          </span>
        </div>
        <button
          type="button"
          className={styles.refreshButton}
          onClick={() => void load()}
          disabled={loading}
          title={t('prs.refresh')}
          aria-label={t('prs.refresh')}
        >
          <RefreshCw size={13} className={loading ? styles.spinning : undefined} />
        </button>
      </header>

      <div className={styles.content}>
        {loading ? (
          <div className={styles.state}>
            <LoaderCircle size={16} className={styles.spin} />
            <span>{t('prs.loading')}</span>
          </div>
        ) : error ? (
          <div className={styles.error}>{error}</div>
        ) : prs.length === 0 ? (
          <EmptyPreview
            size="compact"
            art={<GhostPullRequests />}
            title={t('prs.emptyTitle')}
            description={scoped ? t('prs.emptyDescriptionProject') : t('prs.emptyDescription')}
          />
        ) : (
          <div className={styles.list}>
            {prs.map((pr) => {
              const linked = isLinked(pr)
              return (
                <article key={`${pr.repo}#${pr.number}`} className={styles.card}>
                  <div className={styles.cardTop}>
                    <span className={styles.repo} title={pr.repo}>
                      {pr.repo}
                    </span>
                    <span className={styles.number}>#{pr.number}</span>
                    {pr.isDraft ? (
                      <span className={styles.draftBadge}>{t('prs.draftBadge')}</span>
                    ) : null}
                  </div>
                  <h3 className={styles.title} title={pr.title}>
                    {pr.title}
                  </h3>
                  <p className={styles.meta}>
                    {pr.author} ·{' '}
                    {t('prs.updatedLabel', { date: new Date(pr.updatedAt).toLocaleDateString() })}
                  </p>
                  <div className={styles.actions}>
                    <button
                      type="button"
                      className={styles.actionLink}
                      onClick={() => void openInBrowser(pr.url).catch(() => undefined)}
                      title={t('prs.openInBrowser')}
                      aria-label={t('prs.openInBrowser')}
                    >
                      <ExternalLink size={13} />
                    </button>
                    <button
                      type="button"
                      className={`${styles.actionButton} ${linked ? styles.actionButtonDone : ''}`}
                      disabled={linked}
                      onClick={() => createTodoFromPullRequest(pr)}
                    >
                      {linked ? t('prs.alreadyAdded') : t('prs.sendToTodo')}
                    </button>
                  </div>
                </article>
              )
            })}
          </div>
        )}
      </div>
    </aside>
  )
}
