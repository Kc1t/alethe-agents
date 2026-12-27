import { Workflow } from 'lucide-react'

import type { WorkspaceTab } from '../../lib/types'
import { useProjectsStore } from '../../stores/projectsStore'
import styles from './WorkspaceTabStrip.module.css'

const FALLBACK_DOT_COLOR = '#6ea8ff'

export function WorkspaceTabIcon({ tab }: { tab: WorkspaceTab }) {
  const projects = useProjectsStore((s) => s.projects)
  const groups = useProjectsStore((s) => s.groups)
  if (tab.kind === 'composition') {
    return <Workflow size={14} className={styles.groupTabIconSvg} />
  }
  const projectId = tab.kind === 'terminal' ? tab.sourceProjectId : tab.sourceId
  const source =
    tab.kind === 'group'
      ? groups.find((group) => group.id === tab.sourceId)
      : projects.find((project) => project.id === projectId)
  if (source?.iconUrl) return <img src={source.iconUrl} alt="" className={styles.groupTabIcon} />
  return (
    <span className={styles.groupTabDot} style={{ background: tab.color ?? FALLBACK_DOT_COLOR }} />
  )
}
