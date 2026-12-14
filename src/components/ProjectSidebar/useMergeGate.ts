import { useEffect, useRef, useState } from 'react'

import { useT } from '../../lib/i18n'
import { gitDiffSummary, gitStatus, runValidation } from '../../lib/tauri'
import { getProjectRepoRoot, useProjectsStore } from '../../stores/projectsStore'
import type { GateResult } from './mergeCardStatus'
import type { PendingMergeCard } from './sidebarMerge.types'

export function useMergeGate(pendingMerges: PendingMergeCard[]) {
  const t = useT()
  const projects = useProjectsStore((s) => s.projects)
  const [gateStatus, setGateStatus] = useState<Record<string, GateResult>>({})
  const probingRef = useRef<Set<string>>(new Set())

  /** GSD Planning Completion Gate — only runs for cards of projects with
   *  `gsdWatcherEnabled`. Layer 1 (complete planning, `.planning/STATE.md`/
   *  `roadmap.md` in the worktree ITSELF) decides whether the card stays
   *  hidden; only once it passes do Layer 2 (real diff exists) and Layer 3
   *  (validation passes) run. Failing 2/3 NEVER hides the card — it shows
   *  with a failed status, because hiding a real problem would be worse
   *  than showing it. `probingRef` prevents a duplicate fire if the next
   *  poll fires before the previous promise resolves. */
  const checkCard = async (item: PendingMergeCard) => {
    if (probingRef.current.has(item.id)) return
    probingRef.current.add(item.id)
    setGateStatus((prev) => ({
      ...prev,
      [item.id]: prev[item.id]?.stage === 'failed' ? prev[item.id] : { stage: 'checking' },
    }))
    try {
      // Layer 1 (GSD planning) doesn't block the card: even with
      // `item.gsdGateApplicable`, a planning still in progress doesn't hide
      // or lock the card forever — Layer 2 (real diff) below already
      // decides that on its own, so there's no planning check here.
      const proj = projects.find((p) => p.id === item.projectId)
      const repo = proj ? getProjectRepoRoot(proj) : ''
      if (!repo) {
        setGateStatus((prev) => ({ ...prev, [item.id]: { stage: 'hidden' } }))
        return
      }
      let target = 'main'
      try {
        target = (await gitStatus(repo)).branch
      } catch {
        // no resolvable repo / gitStatus failed — proceed with the 'main' fallback
      }
      const diff = await gitDiffSummary(repo, item.branchName, target, item.worktreePath).catch(
        () => [],
      )
      if (diff.length === 0) {
        setGateStatus((prev) => ({
          ...prev,
          [item.id]: {
            stage: 'failed',
            detail: t('merge.gateFailedDiffEmpty', { branch: item.branchName, target }),
          },
        }))
        return
      }

      const commands = proj?.validationCommands ?? []
      if (commands.length === 0) {
        // With no commands configured, nothing was actually checked — it
        // can't turn into the same green "passed" badge (that's exactly
        // what made the gate lie about validating when it validated nothing).
        setGateStatus((prev) => ({ ...prev, [item.id]: { stage: 'unverified' } }))
        return
      }
      try {
        const result = await runValidation(item.worktreePath, commands)
        setGateStatus((prev) => ({
          ...prev,
          [item.id]: result.success
            ? { stage: 'ready' }
            : {
                stage: 'failed',
                detail: t('merge.gateFailedValidation', {
                  stage: result.stage,
                  output: result.output.slice(0, 240),
                }),
              },
        }))
      } catch (err) {
        setGateStatus((prev) => ({
          ...prev,
          [item.id]: {
            stage: 'failed',
            detail: t('merge.gateFailedValidation', { stage: 'run', output: String(err) }),
          },
        }))
      }
    } finally {
      probingRef.current.delete(item.id)
    }
  }

  useEffect(() => {
    const gatedPending = pendingMerges.filter((item) => {
      if (!item.gsdWatcherEnabled) return false
      const stage = gateStatus[item.id]?.stage
      return !stage || stage === 'hidden' || stage === 'checking'
    })
    if (gatedPending.length === 0) return

    for (const item of gatedPending) {
      if (!gateStatus[item.id]) void checkCard(item)
    }
    const interval = setInterval(() => {
      for (const item of gatedPending) void checkCard(item)
    }, 8000)
    return () => clearInterval(interval)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingMerges, gateStatus])

  return { gateStatus, checkCard }
}
