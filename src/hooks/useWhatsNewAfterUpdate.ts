import { useEffect } from 'react'

import { CURRENT_VERSION } from '../lib/platform/changelogData'
import { readSeenVersion, saveSeenVersion, shouldOpenWhatsNew } from '../lib/platform/whatsNewVisit'
import { useProjectsStore } from '../stores/projectsStore'
import { useUiStore } from '../stores/uiStore'

/** Opens the What's new page the first time a new version runs. */
export function useWhatsNewAfterUpdate(hydrated: boolean): void {
  useEffect(() => {
    if (!hydrated) return
    const { onboardingDone, whatsNewAfterUpdate } = useProjectsStore.getState().preferences
    const visit = {
      current: CURRENT_VERSION,
      seen: readSeenVersion(),
      setUp: onboardingDone,
      wanted: whatsNewAfterUpdate,
    }
    saveSeenVersion(CURRENT_VERSION)
    if (shouldOpenWhatsNew(visit)) useUiStore.getState().openWhatsNew()
  }, [hydrated])
}
