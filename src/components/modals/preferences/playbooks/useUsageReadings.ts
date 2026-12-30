import { useEffect, useRef } from 'react'

import { readLiveUsage } from '../../../../lib/playbooks/liveUsage'
import { mergeUsage, skillUsageWanted } from '../../../../lib/playbooks/skillUsage'
import { applyLiveUsage, type PlaybooksState } from '../../../../lib/playbooks/state'
import { getClaudeUsage, orchestratorSkillUsage, type SkillUsage } from '../../../../lib/tauri'
import { getCachedCodexUsage } from '../../../../lib/usage/codexUsageCache'
import { getCachedOpenCodeUsage } from '../../../../lib/usage/opencodeUsageCache'
import { useProjectsStore } from '../../../../stores/projectsStore'

const RECHECK_MS = 60_000
const NO_SKILL_USAGE: SkillUsage = { providers: {} }

export function useUsageReadings(s: PlaybooksState, onRead: () => void): void {
  const access = useProjectsStore((state) => state.preferences.usageAccess)
  const redraw = useRef(onRead)
  redraw.current = onRead

  useEffect(() => {
    let live = true
    let recheck: ReturnType<typeof setInterval> | undefined
    const read = async () => {
      const app = await readLiveUsage({
        claude: access.claude ? getClaudeUsage : undefined,
        codex: access.codex ? getCachedCodexUsage : undefined,
        opencode: access.opencode ? getCachedOpenCodeUsage : undefined,
      })
      if (!live) return
      // An unreadable file must not hide the readings the app got itself.
      const saved = skillUsageWanted(s.providers, s.catalog, access)
        ? await orchestratorSkillUsage().catch(() => NO_SKILL_USAGE)
        : NO_SKILL_USAGE
      if (!live) return
      const apply = () => {
        const { usage, sources } = mergeUsage({
          providers: s.providers,
          catalog: s.catalog,
          live: app,
          saved,
          access,
        })
        applyLiveUsage(s, usage, new Date(), sources)
        redraw.current()
      }
      apply()
      // A saved window can reset while the editor is open.
      if (Object.keys(saved.providers).length > 0) recheck = setInterval(apply, RECHECK_MS)
    }
    void read()
    return () => {
      live = false
      clearInterval(recheck)
    }
  }, [s, access])
}
