import { Sparkles } from 'lucide-react'
import { useEffect, useState } from 'react'

import { type GsdSyncSession, useGsdSyncSessions } from '../../hooks/useGsdSyncSessions'
import { useT } from '../../lib/i18n'
import { basename } from '../../lib/platform/paths'
import { type PlanningStatus, readPlanningStatus } from '../../lib/tauri'
import { selectActiveProject, useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import { DotmCircular2 } from '../ui/DotmCircular2'
import styles from './RightSidebar.module.css'

/** The GSD sync sessions of the active project, each opening its activity view. */
export function GsdSyncSidebarContent() {
  const t = useT()
  const activeProject = useProjectsStore(selectActiveProject)
  const setGsdSyncActivityView = useUiStore((state) => state.setGsdSyncActivityView)
  const sessions = useGsdSyncSessions()
  const projectSessions = activeProject
    ? sessions.filter((session) => session.projectId === activeProject.id)
    : []

  if (!activeProject || projectSessions.length === 0) {
    return (
      <div className={styles.empty}>
        <Sparkles size={20} />
        <strong>{t('rightSidebar.gsdSyncEmptyTitle')}</strong>
        <span>{t('rightSidebar.gsdSyncEmptyDesc')}</span>
      </div>
    )
  }

  return (
    <div className={styles.gsdPanel}>
      <div className={styles.gsdList}>
        {projectSessions.map((session) => (
          <GsdSyncRow
            key={session.id}
            session={session}
            onOpen={() => {
              const title = basename(session.worktreePath) || session.worktreePath
              setGsdSyncActivityView({
                worktreePath: session.worktreePath,
                sessionId: session.childId,
                title,
              })
            }}
          />
        ))}
      </div>
    </div>
  )
}

function GsdSyncRow({ session, onOpen }: { session: GsdSyncSession; onOpen: () => void }) {
  const t = useT()
  const [status, setStatus] = useState<PlanningStatus | null>(null)
  const name = basename(session.worktreePath) || session.worktreePath

  useEffect(() => {
    if (!session.worktreePath) return
    let cancelled = false
    readPlanningStatus(session.worktreePath)
      .then((result) => {
        if (!cancelled) setStatus(result)
      })
      .catch(() => {
        if (!cancelled) setStatus(null)
      })
    return () => {
      cancelled = true
    }
  }, [session.worktreePath, session.busy])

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
    <button type="button" className={styles.gsdRow} onClick={onOpen} title={name}>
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
        <span className={styles.gsdRowName}>{name}</span>
        <span className={styles.gsdRowMeta}>{progressLabel ?? statusLabel}</span>
      </span>
    </button>
  )
}
