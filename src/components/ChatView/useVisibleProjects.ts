import { useMemo } from 'react'

import { projectPath } from '../../lib/projects/projectSync'
import { useProjectsStore } from '../../stores/projectsStore'
import type { VisibleProject } from './ChatPane'

export function useVisibleProjects(): VisibleProject[] {
  const projects = useProjectsStore((s) => s.projects)
  return useMemo(
    () =>
      projects.flatMap((project) => {
        if (project.archived || project.hidden || project.mode === 'agentSandbox') return []
        const path = projectPath(project)
        return path ? [{ ...project, path }] : []
      }),
    [projects],
  )
}
