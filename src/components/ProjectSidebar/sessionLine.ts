import { useProjectsStore } from '../../stores/projectsStore'

export function useSessionsLayout(): boolean {
  return useProjectsStore((s) => (s.preferences.sidebarLayout ?? 'sessions') === 'sessions')
}
