import { Archive, Eye, EyeOff, Grid2X2 } from 'lucide-react'

import { useT } from '../../lib/i18n'
import { archivedProjectGrids, gridTerminals, openProjectGrids } from '../../lib/projectGrids'
import type { Project, ProjectGrid } from '../../lib/types'
import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import controls from './controls.module.css'
import { Modal } from './Modal'
import styles from './ProjectGridManagerModal.module.css'

export function ProjectGridManagerModal() {
  const open = useUiStore((state) => state.openModal === 'projectGridManager')
  const context = useUiStore((state) => state.modalContext) as { projectId: string } | null
  const project = useProjectsStore((state) =>
    state.projects.find((item) => item.id === context?.projectId),
  )
  if (!open || !project) return null
  return <Manager project={project} />
}

function Manager({ project }: { project: Project }) {
  const t = useT()
  const closeModal = useUiStore((state) => state.closeModal)
  const setTabHidden = useProjectsStore((state) => state.setProjectGridTabHidden)
  const archive = useProjectsStore((state) => state.archiveProjectGrid)
  const showGrid = useProjectsStore((state) => state.showProjectGrid)
  const open = openProjectGrids(project)
  const archived = archivedProjectGrids(project)
  const count = (grid: ProjectGrid) =>
    t('projectGrid.terminalCount', {
      count: gridTerminals(project, grid.id).filter((terminal) => !terminal.gsdSyncViewer).length,
    })
  return (
    <Modal
      open
      onClose={closeModal}
      title={t('projectGrid.manageTitle')}
      width={460}
      footer={
        <div className={styles.footer}>
          <button type="button" className={controls.btn} onClick={closeModal}>
            {t('common.close')}
          </button>
        </div>
      }
    >
      <section className={styles.section} aria-label={t('projectGrid.open')}>
        <h3 className={styles.heading}>{t('projectGrid.open')}</h3>
        {open.length === 0 ? <p className={styles.empty}>{t('projectGrid.noOpenGrids')}</p> : null}
        {open.map((grid) => (
          <div key={grid.id} className={styles.row}>
            <Grid2X2 size={13} className={styles.icon} />
            <span className={styles.name}>{grid.name}</span>
            <span className={styles.count}>{count(grid)}</span>
            <button
              type="button"
              className={styles.iconBtn}
              onClick={() => setTabHidden(project.id, grid.id, !grid.tabHidden)}
              title={grid.tabHidden ? t('projectGrid.showTab') : t('projectGrid.hideTab')}
              aria-label={grid.tabHidden ? t('projectGrid.showTab') : t('projectGrid.hideTab')}
              aria-pressed={!grid.tabHidden}
            >
              {grid.tabHidden ? <EyeOff size={14} /> : <Eye size={14} />}
            </button>
            <button
              type="button"
              className={`${controls.btn} ${controls.btnSm}`}
              onClick={() => archive(project.id, grid.id)}
            >
              {t('projectGrid.archive')}
            </button>
          </div>
        ))}
      </section>
      <section className={styles.section} aria-label={t('projectGrid.archived')}>
        <h3 className={styles.heading}>{t('projectGrid.archived')}</h3>
        {archived.length === 0 ? (
          <p className={styles.empty}>{t('projectGrid.noArchived')}</p>
        ) : null}
        {archived.map((grid) => (
          <div key={grid.id} className={styles.row}>
            <Archive size={13} className={styles.icon} />
            <span className={styles.name}>{grid.name}</span>
            <span className={styles.count}>{count(grid)}</span>
            <button
              type="button"
              className={`${controls.btn} ${controls.btnSm}`}
              onClick={() => {
                showGrid(project.id, grid.id)
                useUiStore.getState().setActiveView('workspace')
              }}
            >
              {t('projectGrid.restore')}
            </button>
          </div>
        ))}
      </section>
    </Modal>
  )
}
