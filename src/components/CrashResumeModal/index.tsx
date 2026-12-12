import type { ResumeStatus } from '../../lib/crashResume/resumeAgents'
import { type MessageKey, useT } from '../../lib/i18n'
import {
  CRASH_RESUME_MODAL,
  type CrashResumeRow,
  useCrashResumeStore,
} from '../../stores/crashResumeStore'
import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import { AgentIcon } from '../icons/AgentIcons'
import controls from '../modals/controls.module.css'
import { Modal } from '../modals/Modal'
import styles from './CrashResumeModal.module.css'

const MODAL_WIDTH = 520

const STATUS_LABEL: Record<ResumeStatus, MessageKey> = {
  queued: 'crash.resumeStatusQueued',
  sending: 'crash.resumeStatusSending',
  sent: 'crash.resumeStatusSent',
  failed: 'crash.resumeStatusFailed',
}

type RowProps = { row: CrashResumeRow; showStatus: boolean }

function AgentRow({ row, showStatus }: RowProps) {
  const t = useT()
  const uiTheme = useProjectsStore((state) => state.preferences.uiTheme)
  return (
    <li className={styles.row}>
      <AgentIcon type={row.agent} size={16} theme={uiTheme} />
      <div className={styles.rowText}>
        <span className={styles.name}>{row.name}</span>
        <span className={styles.meta}>
          <span className={styles.project}>{row.projectName}</span>
          <span className={styles.path} title={row.cwd}>
            {row.cwd}
          </span>
        </span>
      </div>
      {showStatus ? (
        <span className={styles.status} data-status={row.status}>
          {t(STATUS_LABEL[row.status])}
        </span>
      ) : null}
    </li>
  )
}

export function CrashResumeModal() {
  const t = useT()
  const open = useUiStore((state) => state.openModal === CRASH_RESUME_MODAL)
  const closeModal = useUiStore((state) => state.closeModal)
  const rows = useCrashResumeStore((state) => state.rows)
  const phase = useCrashResumeStore((state) => state.phase)
  const sent = useCrashResumeStore((state) => state.sent)
  const start = useCrashResumeStore((state) => state.start)
  const total = rows.length
  const finished = rows.filter((row) => row.status === 'sent' || row.status === 'failed').length
  const progressText =
    phase === 'running'
      ? t('crash.resumeAgentsRunning', { done: finished, total })
      : phase === 'done'
        ? t(sent === total ? 'crash.resumeAgentsDoneBody' : 'crash.resumeAgentsPartialBody', {
            sent,
            total,
          })
        : null

  const footer =
    phase === 'review' ? (
      <>
        <button type="button" className={controls.btn} onClick={closeModal}>
          {t('crash.resumeAgentsDismiss')}
        </button>
        <button
          type="button"
          className={`${controls.btn} ${controls.btnPrimary}`}
          onClick={() => void start()}
          data-autofocus=""
        >
          {t('crash.resumeAgentsAction', { count: total })}
        </button>
      </>
    ) : (
      <button
        type="button"
        className={phase === 'done' ? `${controls.btn} ${controls.btnPrimary}` : controls.btn}
        onClick={closeModal}
      >
        {t('common.close')}
      </button>
    )

  return (
    <Modal
      open={open}
      onClose={closeModal}
      title={t('crash.resumeAgentsTitle')}
      footer={footer}
      width={MODAL_WIDTH}
    >
      <div className={styles.stack}>
        <p className={styles.intro}>{t('crash.resumeAgentsIntro')}</p>
        <blockquote className={styles.message}>{t('crash.resumeAgentsMessage')}</blockquote>
        <ul className={styles.list}>
          {rows.map((row) => (
            <AgentRow key={row.ref.tabId} row={row} showStatus={phase !== 'review'} />
          ))}
        </ul>
        <p className={styles.progress} role="status" aria-live="polite">
          {progressText}
        </p>
      </div>
    </Modal>
  )
}
