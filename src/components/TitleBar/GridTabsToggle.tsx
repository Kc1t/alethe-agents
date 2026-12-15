import { LayoutGrid } from 'lucide-react'

import { useT } from '../../lib/i18n'
import { useProjectsStore } from '../../stores/projectsStore'
import styles from './WorkspaceTabStrip.module.css'

export function GridTabsToggle({ projectId }: { projectId: string }) {
  const t = useT()
  const enabled = useProjectsStore((state) => {
    const project = state.projects.find((item) => item.id === projectId)
    return !project || project.mode === 'agentSandbox' ? null : Boolean(project.gridTabs)
  })
  const setGridTabs = useProjectsStore((state) => state.setProjectGridTabs)
  if (enabled === null) return null
  const label = enabled ? t('projectGrid.tabsOff') : t('projectGrid.tabsOn')
  return (
    <button
      type="button"
      className={`${styles.groupTabGrid} ${enabled ? styles.groupTabGridOn : ''}`}
      onClick={(event) => {
        event.stopPropagation()
        setGridTabs(projectId, !enabled)
      }}
      title={label}
      aria-label={label}
      aria-pressed={enabled}
      data-tab-no-drag
    >
      <LayoutGrid size={10} />
    </button>
  )
}
