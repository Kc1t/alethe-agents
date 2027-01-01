import { useEffect } from 'react'

import { useHomeAgentsStore } from '../../stores/homeAgentsStore'
import { useProjectsStore } from '../../stores/projectsStore'

export function useHomeAgents(): void {
  useEffect(() => {
    // Home needs local CLI availability, without onboarding's MCP and update scans.
    void useHomeAgentsStore.getState().scan()
  }, [])
}

/** Someone with projects keeps them in sight: a CLI inside WSL or a custom path is not found here. */
export function useNeedsFirstAgent(): boolean {
  const none = useHomeAgentsStore((s) => !s.loading && !s.error && !s.installed.length)
  const hasProjects = useProjectsStore((s) => s.projects.length > 0)
  return none && !hasProjects
}
