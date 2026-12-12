import {
  Expand,
  Grid3x3,
  Layout,
  LayoutGrid,
  type LucideIcon,
  Sidebar as SidebarIcon,
} from 'lucide-react'

import { toggleExpandFocusedPane, useFocusEmphasisAvailable } from '../../hooks/useFocusEmphasis'
import { useT } from '../../lib/i18n'
import { type LayoutMode } from '../../lib/types'
import {
  selectActiveContainer,
  selectActiveProject,
  useProjectsStore,
} from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import styles from './ProjectSidebar.module.css'

const LAYOUTS: { id: LayoutMode; label: string; Icon: LucideIcon }[] = [
  { id: 'auto', label: 'Auto', Icon: LayoutGrid },
  { id: 'spotlight', label: 'Spotlight', Icon: Layout },
  { id: 'sidebar', label: 'Sidebar', Icon: SidebarIcon },
  { id: 'grid', label: 'Grid', Icon: Grid3x3 },
]

export function LayoutFooter() {
  const t = useT()
  const project = useProjectsStore(selectActiveProject)
  const container = useProjectsStore(selectActiveContainer)
  const setLayoutMode = useProjectsStore((s) => s.setLayoutMode)
  const expanding = useProjectsStore((s) => s.preferences.expandFocusedPane)
  const canExpand = useFocusEmphasisAvailable()
  const layouts = project && container && container.paneIds.length >= 2 ? container : null
  if (!layouts && !canExpand) return null
  return (
    <div className={styles.layoutFooter}>
      <span className={styles.layoutLead}>
        <span className={styles.layoutLabel}>{t('ui.sidebar.organization')}</span>
        {canExpand ? (
          <button
            type="button"
            className={`${styles.layoutBtn} ${expanding ? styles.layoutBtnActive : ''}`}
            onClick={toggleExpandFocusedPane}
            aria-pressed={expanding}
            title={expanding ? t('ui.terminal.stopExpanding') : t('ui.terminal.expandFocusedHint')}
            aria-label={t('ui.terminal.expandFocused')}
          >
            <Expand size={14} />
          </button>
        ) : null}
      </span>
      {project && layouts ? (
        <div className={styles.layoutSwitch}>
          {LAYOUTS.map((opt) => {
            const Icon = opt.Icon
            const active = layouts.internalLayout === opt.id
            return (
              <button
                key={opt.id}
                type="button"
                className={`${styles.layoutBtn} ${active ? styles.layoutBtnActive : ''}`}
                onClick={() => setLayoutMode(project.id, opt.id)}
                title={opt.label}
                aria-label={opt.label}
              >
                <Icon size={14} />
              </button>
            )
          })}
        </div>
      ) : null}
    </div>
  )
}

export function WorkspaceLayoutFooter({ forceVisible = false }: { forceVisible?: boolean }) {
  const t = useT()
  const containerCount = useProjectsStore((s) => s.workspace.containers.length)
  const hasCustom = useProjectsStore((s) => Boolean(s.preferences.workspaceGridLayout))
  const openModal = useUiStore((s) => s.openModal_)
  if (!forceVisible && containerCount < 2) return null
  return (
    <div className={styles.layoutFooter}>
      <span className={styles.layoutLabel}>{t('ui.sidebar.layoutWorkspace')}</span>
      <button
        type="button"
        className={`${styles.layoutBtn} ${hasCustom ? styles.layoutBtnActive : ''}`}
        onClick={() => openModal('layoutDesigner', { kind: 'workspace' })}
        title={t('ui.sidebar.designWorkspaceLayout')}
        aria-label={t('ui.sidebar.designLayoutShort')}
        style={{ width: 'auto', padding: '0 10px', fontSize: 11, gap: 6 }}
      >
        <Grid3x3 size={12} />
        <span>{hasCustom ? t('ui.sidebar.editGrid') : t('ui.sidebar.drawGrid')}</span>
      </button>
    </div>
  )
}
