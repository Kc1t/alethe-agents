import { useEffect } from 'react'

import { claimCrashResumeOffer } from '../lib/crashResume/offerOnce'
import { recordWorkingAgents, takeWorkingAgentsSnapshot } from '../lib/crashResume/workingAgents'
import { intlLocale, translate } from '../lib/i18n'
import { type CrashReport, getLastCrashReport } from '../lib/tauri'
import { useCrashResumeStore } from '../stores/crashResumeStore'
import { useProjectsStore } from '../stores/projectsStore'
import { useUiStore } from '../stores/uiStore'

function reportCrash({ session, orphans_reaped: orphansReaped }: CrashReport): void {
  const lang = useProjectsStore.getState().preferences.language
  const when = new Date(session.last_heartbeat_ms || session.started_at_ms)
  const bodyKey = orphansReaped > 0 ? 'crash.uncleanBodyWithOrphans' : 'crash.uncleanBody'
  useUiStore.getState().pushToast({
    title: translate(lang, 'crash.uncleanTitle'),
    body: translate(lang, bodyKey, {
      total: Math.round(session.total_mb),
      procs: session.process_count,
      time: when.toLocaleTimeString(intlLocale(lang)),
      orphans: orphansReaped,
    }),
  })
}

/** Reports an unclean previous exit and offers to resume the agents it interrupted. */
export function useCrashRecovery(hydrated: boolean): void {
  useEffect(() => {
    if (!hydrated) return
    const interrupted = takeWorkingAgentsSnapshot()
    const stopRecording = recordWorkingAgents()
    void getLastCrashReport()
      .then((report) => {
        if (!report) return
        reportCrash(report)
        if (claimCrashResumeOffer(report)) useCrashResumeStore.getState().offer(interrupted)
      })
      .catch(() => {})
    return stopRecording
  }, [hydrated])
}
