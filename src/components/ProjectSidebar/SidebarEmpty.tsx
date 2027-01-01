import { Folder, Plus } from 'lucide-react'
import type { ReactElement, ReactNode } from 'react'

import { useT } from '../../lib/i18n'
import { useUiStore } from '../../stores/uiStore'
import { useOpenSample } from '../modals/onboarding/useOpenSample'
import { Button } from '../ui/Button'
import styles from './SidebarEmpty.module.css'

type PreviewProps = {
  title: string
  description: string
  action: string
  onAction: () => void
  children?: ReactNode
}

/** A faded project with its terminals, so an empty sidebar shows what will live there. */
function Preview({ title, description, action, onAction, children }: PreviewProps): ReactElement {
  return (
    <div className={styles.root}>
      <div className={styles.ghost} aria-hidden>
        <GhostProject terminals={2} />
        <GhostProject terminals={1} />
      </div>
      <strong className={styles.title}>{title}</strong>
      <p className={styles.description}>{description}</p>
      <Button type="button" className={styles.action} onClick={onAction}>
        <Plus size={14} aria-hidden />
        {action}
      </Button>
      {children}
    </div>
  )
}

function GhostProject({ terminals }: { terminals: number }): ReactElement {
  return (
    <>
      <div className={styles.project}>
        <Folder size={14} />
        <span className={styles.line} />
      </div>
      {Array.from({ length: terminals }, (_, index) => (
        <div key={index} className={styles.terminal}>
          <span className={styles.dot} />
          <span className={styles.line} />
        </div>
      ))}
    </>
  )
}

export function NoProjects(): ReactElement {
  const t = useT()
  const openModal = useUiStore((state) => state.openModal_)
  const { opening, showSample } = useOpenSample()
  return (
    <Preview
      title={t('ui.sidebar.emptyTitle')}
      description={t('ui.sidebar.emptyDesc')}
      action={t('ui.sidebar.newProject')}
      onAction={() => openModal('newProject')}
    >
      <Button
        type="button"
        variant="link"
        className={styles.sample}
        disabled={opening}
        onClick={showSample}
      >
        {t('ui.sidebar.emptySample')}
      </Button>
    </Preview>
  )
}

/** The files tab reads the folder of a terminal, so a project without one has nothing to show. */
export function NoFiles({ projectId }: { projectId: string | undefined }): ReactElement {
  const t = useT()
  const openModal = useUiStore((state) => state.openModal_)
  return (
    <Preview
      title={t('ui.sidebar.filesEmptyTitle')}
      description={t(projectId ? 'ui.sidebar.filesNoTerminal' : 'ui.sidebar.filesNoProject')}
      action={t(projectId ? 'ui.sidebar.newTerminal' : 'ui.sidebar.newProject')}
      onAction={() =>
        projectId ? openModal('newTerminal', { projectId }) : openModal('newProject')
      }
    />
  )
}
