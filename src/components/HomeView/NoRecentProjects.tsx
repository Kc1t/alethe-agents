import { Folder, Plus } from 'lucide-react'
import type { ReactElement } from 'react'

import { useT } from '../../lib/i18n'
import { useUiStore } from '../../stores/uiStore'
import { useOpenSample } from '../modals/onboarding/useOpenSample'
import { Button } from '../ui/Button'
import { EmptyPreview, GhostLine } from '../ui/EmptyPreview'
import styles from './NoRecentProjects.module.css'

const GHOST_CARDS = ['62%', '46%', '70%', '54%']

function GhostCards(): ReactElement {
  return (
    <div className={styles.cards}>
      {GHOST_CARDS.map((width) => (
        <div key={width} className={styles.card}>
          <Folder size={15} />
          <div className={styles.lines}>
            <GhostLine width={width} />
            <GhostLine width="34%" />
          </div>
        </div>
      ))}
    </div>
  )
}

/** The recent projects before there is any: faded cards, and how to have the first. */
export function NoRecentProjects(): ReactElement {
  const t = useT()
  const openModal = useUiStore((s) => s.openModal_)
  const { opening, showSample } = useOpenSample()
  return (
    <EmptyPreview
      className={styles.root}
      art={<GhostCards />}
      title={t('home.projectsEmptyTitle')}
      description={t('home.projectsEmptyDesc')}
    >
      <Button type="button" variant="primary" onClick={() => openModal('newProject')}>
        <Plus size={14} aria-hidden />
        {t('ui.sidebar.newProject')}
      </Button>
      <Button type="button" disabled={opening} onClick={showSample}>
        {t('onboarding.starter.openSample')}
      </Button>
    </EmptyPreview>
  )
}
