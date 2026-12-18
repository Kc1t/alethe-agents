import { useEffect, useRef } from 'react'

import { useCrashRecovery } from '../hooks/useCrashRecovery'
import { checkForUpdate } from '../lib/platform/updater'
import { orchestratorDefaultRuleSets, orchestratorSetRuleSets } from '../lib/tauri'
import { startActivityTracker } from '../lib/usage/activityTracker'
import { useProjectsStore } from '../stores/projectsStore'
import { useUiStore } from '../stores/uiStore'

/** One-off work that starts once the projects store has hydrated: first-launch bookkeeping, the
 *  activity tracker, the background update check, publishing the worker rule sets to the core and
 *  the unclean-shutdown toast with its offer to resume interrupted agents. */
export function useAppStartupTasks(hydrated: boolean): void {
  useEffect(() => {
    if (!hydrated) return
    const { preferences, setPreferences } = useProjectsStore.getState()
    if (preferences.firstLaunchAt === null) {
      setPreferences({ firstLaunchAt: Date.now() })
    }
    if (preferences.accountCreated && preferences.onboardingDone) {
      useUiStore.getState().openModal_('welcome')
    }
  }, [hydrated])

  useEffect(() => {
    if (!hydrated) return
    return startActivityTracker()
  }, [hydrated])

  useEffect(() => {
    if (!hydrated) return
    let cancelled = false
    void checkForUpdate()
      .then((info) => {
        if (!cancelled) useUiStore.getState().setUpdateInfo(info)
      })
      .catch((error) => {
        console.error('[update] background check failed:', error)
      })
    return () => {
      cancelled = true
    }
  }, [hydrated])

  const storedRuleSets = useProjectsStore((state) => state.preferences.workerRuleSets)
  const rulesPublishTokenRef = useRef(0)

  // The core composes the block at delegation time, so it needs the person's list — and a fresh one
  // whenever they edit it, not only at startup. Two quick edits can otherwise resolve out of order
  // over IPC, so a monotonic token makes the last one win instead of whichever lands last.
  useEffect(() => {
    if (!hydrated) return
    const token = ++rulesPublishTokenRef.current
    const publish = async () => {
      // Ours are only needed when the person never customized; fetching them otherwise would be a
      // wasted round trip that also widens the window for an out-of-order write.
      const sets = storedRuleSets ?? (await orchestratorDefaultRuleSets())
      // A later edit already published: dropping this one is what keeps the newest list in the core.
      if (rulesPublishTokenRef.current !== token) return
      await orchestratorSetRuleSets(sets)
    }
    void publish().catch((error) =>
      console.error('[rules] could not publish the rule sets:', error),
    )
  }, [hydrated, storedRuleSets])

  useCrashRecovery(hydrated)
}
