import { useEffect } from 'react'

import { CURRENT_VERSION } from '../lib/platform/changelogData'
import { readSeenVersion, saveSeenVersion, shouldOpenWhatsNew } from '../lib/platform/whatsNewVisit'
import { useProjectsStore } from '../stores/projectsStore'
import { useUiStore } from '../stores/uiStore'

// The first run of each installed version adds the What's new tab without leaving the current view
export function useWhatsNewAfterUpdate(hydrated: boolean): void {
  useEffect(() => {
    if (!hydrated) return
    const visit = {
      current: CURRENT_VERSION,
      seen: readSeenVersion(),
      wanted: useProjectsStore.getState().preferences.whatsNewAfterUpdate,
    }
    saveSeenVersion(CURRENT_VERSION)
    if (shouldOpenWhatsNew(visit)) useUiStore.getState().showWhatsNewTab()
  }, [hydrated])
}
