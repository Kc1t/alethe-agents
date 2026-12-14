import { useEffect, useState } from 'react'

import { DotmCircular2 } from '../../components/ui/DotmCircular2'
import {
  type GsdSyncSession,
  useGsdSyncAvailable,
  useGsdSyncSessions,
} from '../../hooks/useGsdSyncSessions'
import { useT } from '../../lib/i18n'
import { type PlanningStatus, readPlanningStatus } from '../../lib/tauri'
import type { Terminal } from '../../lib/types'
import { selectActiveProject, useProjectsStore } from '../../stores/projectsStore'
import styles from './GsdSyncSection.module.css'
import todoStyles from './TodoSidebar.module.css'

export function GsdSyncSection() {
  const t = useT()
  const activeProject = useProjectsStore(selectActiveProject)
  const setFullscreenPane = useProjectsStore((state) => state.setFullscreenPane)
  const available = useGsdSyncAvailable()
  const sessions = useGsdSyncSessions()
  const projectSessions = activeProject
    ? sessions.filter((session) => session.projectId === activeProject.id)
    : []

  if (!available || !activeProject || projectSessions.length === 0) return null

  return (
    <section className={todoStyles.section}>
      <div className={todoStyles.sectionHeader}>
        <span>{t('todo.gsdSectionTitle')}</span>
        <span className={todoStyles.sectionCount}>{projectSessions.length}</span>
      </div>
      <div className={todoStyles.list}>
        {projectSessions.map((session) => {
          const terminal = activeProject.terminals.find((term) => term.cwd === session.worktreePath)
          if (!terminal) return null
          return (
            <GsdSyncRow
              key={session.id}
              terminal={terminal}
              session={session}
              onOpen={() => setFullscreenPane(terminal.id)}
            />
          )
        })}
      </div>
    </section>
  )
}

function GsdSyncRow({
  terminal,
  session,
  onOpen,
}: {
  terminal: Terminal
  session: GsdSyncSession
  onOpen: () => void
}) {
  const t = useT()
  const [status, setStatus] = useState<PlanningStatus | null>(null)

  useEffect(() => {
    if (!terminal.cwd) return
    let cancelled = false
    readPlanningStatus(terminal.cwd)
      .then((result) => {
        if (!cancelled) setStatus(result)
      })
      .catch(() => {
        if (!cancelled) setStatus(null)
      })
    return () => {
      cancelled = true
    }
  }, [terminal.cwd, session.busy])

  const statusLabel = session.hasError
    ? t('todo.gsdError')
    : session.busy
      ? t('todo.gsdBusy')
      : t('todo.gsdIdle')
  const progressLabel =
    status?.roadmapTotalCount != null && status.roadmapPendingCount != null
      ? t('todo.gsdProgress', {
          done: status.roadmapTotalCount - status.roadmapPendingCount,
          total: status.roadmapTotalCount,
        })
      : null

  return (
    <button type="button" className={todoStyles.gsdRow} onClick={onOpen} title={terminal.name}>
      <span className={styles.gsdRowState}>
        {session.hasError ? (
          <span className={styles.gsdErrorDot} />
        ) : session.busy ? (
          <DotmCircular2
            size={13}
            dotSize={2}
            cellPadding={1}
            speed={1.2}
            bloom
            ariaLabel={statusLabel}
          />
        ) : (
          <span className={styles.gsdIdleDot} />
        )}
      </span>
      <span className={styles.gsdRowBody}>
        <span className={styles.gsdRowName}>{terminal.name}</span>
        <span className={styles.gsdRowMeta}>{progressLabel ?? statusLabel}</span>
      </span>
    </button>
  )
}
