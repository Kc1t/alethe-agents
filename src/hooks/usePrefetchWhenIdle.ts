import { useEffect } from 'react'

import { loadChatView, loadHomeView } from '../appViewChunks'
import { PANE_CHUNKS } from '../components/WorkspaceView/corePaneChunks'
import { prefetchWhenIdle } from '../lib/startup/idlePrefetch'

const loadPreferences = () => import('../components/modals/preferences/PreferencesModal')

/** Fetches the views, settings and panes people open most, in idle moments after hydration. */
export function usePrefetchWhenIdle(hydrated: boolean): void {
  useEffect(() => {
    if (!hydrated) return
    return prefetchWhenIdle([loadHomeView, loadChatView, loadPreferences, ...PANE_CHUNKS])
  }, [hydrated])
}
