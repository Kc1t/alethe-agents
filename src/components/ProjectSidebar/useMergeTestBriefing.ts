import { useState } from 'react'

import { useT } from '../../lib/i18n'
import {
  detectProjectStack,
  type DiffSummaryEntry,
  gitDiffSummary,
  gitStatus,
  type GsdProcedureStep,
  healthProbe,
  type HealthProbeResult,
  readGsdProcedure,
  runValidation,
  type ValidationResult,
  writePty,
} from '../../lib/tauri'
import { getProjectRepoRoot, useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import type { PendingMergeCard } from './sidebarMerge.types'

export function useMergeTestBriefing(setCenterModalOpen: (open: boolean) => void) {
  const t = useT()
  const projects = useProjectsStore((s) => s.projects)
  const pushToast = useUiStore((s) => s.pushToast)
  const createTerminal = useProjectsStore((s) => s.createTerminal)
  const [testModalTarget, setTestModalTarget] = useState<PendingMergeCard | null>(null)
  const [testBriefing, setTestBriefing] = useState<{
    id: string
    /** null = still loading the real diff. */
    diff: DiffSummaryEntry[] | null
    validation: 'idle' | 'loading' | ValidationResult
    /** Structured test steps, recorded by the child session via a dedicated
     *  tool (`gsd_record_step`) — null = still loading; [] = no GSD planning
     *  in this project (falls back to the deterministic fallback). */
    procedure: GsdProcedureStep[] | null
    /** Shield Layer 4 — 'idle' when there's no `healthCheckCommand`
     *  configured on this project (never fires on its own). */
    health: 'idle' | 'loading' | HealthProbeResult
  } | null>(null)

  const handleStartTesting = async (item: PendingMergeCard) => {
    const proj = projects.find((p) => p.id === item.projectId)

    // 1. Look for explicit action/run commands in the procedure recorded by GSD
    let runCommand = testBriefing?.procedure
      ?.map((step) => {
        const match = /["'`](.+?)["'`]/.exec(step.description)
        return match ? match[1].trim() : null
      })
      .find(
        (cmd): cmd is string =>
          cmd !== null &&
          (cmd.startsWith('go run') ||
            cmd.startsWith('npm') ||
            cmd.startsWith('cargo run') ||
            cmd.startsWith('python') ||
            cmd.startsWith('make') ||
            cmd.startsWith('go build')),
      )

    if (runCommand && runCommand.startsWith('go build')) {
      // If it's "go build ./cmd/animego", chain the generated binary's execution right after
      const binName = runCommand.split('/').pop() || 'app'
      runCommand = `${runCommand} && .\\${binName}.exe`
    }

    // 2. If not in the procedure, look in healthCheck / validationCommands
    if (!runCommand) {
      runCommand = proj?.healthCheckCommand?.trim() || proj?.validationCommands?.[0]?.trim()
    }

    let initialInput: string | undefined = runCommand ? `${runCommand}\r` : undefined

    if (!initialInput) {
      try {
        const detection = await detectProjectStack(item.worktreePath)
        if (detection.suggestedCommands.length > 0) {
          initialInput = `${detection.suggestedCommands[0]}\r`
        }
      } catch {
        // fallback
      }
    }

    createTerminal(item.projectId, {
      name: `test-${item.agentName}`,
      cwd: item.worktreePath,
      firstTab: {
        type: 'shell',
        cwd: item.worktreePath,
        initialInput,
      },
      ephemeralUtility: true,
    })

    pushToast({
      title: t('merge.testingStartedTitle'),
      body: t('merge.testingStartedBody', { branch: item.branchName }),
    })
  }

  /** Opens the Test Briefing with real data: diff of changed files (actual
   *  git) + the project's real validationCommands result — no fabricated
   *  text. Both calls run in parallel; every state update checks
   *  `prev?.id === item.id` so it doesn't stomp on the result if the user
   *  switches cards before the responses arrive. */
  const handleOpenTestModal = (item: PendingMergeCard) => {
    // Closes the detail popup before stacking the Test Briefing — never two
    // Radix Dialogs open at the same time (see reopenCenterModalFor).
    setCenterModalOpen(false)
    setTestModalTarget(item)
    const proj = projects.find((p) => p.id === item.projectId)
    const commands = proj?.validationCommands ?? []
    const repo = proj ? getProjectRepoRoot(proj) : ''
    const healthCommand = proj?.healthCheckCommand?.trim()
    setTestBriefing({
      id: item.id,
      diff: repo ? null : [],
      validation: commands.length > 0 ? 'loading' : 'idle',
      procedure: null,
      health: healthCommand ? 'loading' : 'idle',
    })

    if (healthCommand) {
      healthProbe(item.worktreePath, healthCommand, proj?.healthCheckPath?.trim() || '/', 8000)
        .then((result) =>
          setTestBriefing((prev) => (prev?.id === item.id ? { ...prev, health: result } : prev)),
        )
        .catch((err) =>
          setTestBriefing((prev) =>
            prev?.id === item.id
              ? {
                  ...prev,
                  health: {
                    started: false,
                    responded: false,
                    statusCode: null,
                    elapsedMs: 0,
                    outputTail: String(err),
                    terminalVerified: null,
                  },
                }
              : prev,
          ),
        )
    }

    if (repo) {
      void (async () => {
        let target = 'main'
        try {
          target = (await gitStatus(repo)).branch
        } catch {
          // no resolvable repo / gitStatus failed — proceed with the 'main' fallback
        }
        try {
          const diff = await gitDiffSummary(repo, item.branchName, target, item.worktreePath)
          setTestBriefing((prev) => (prev?.id === item.id ? { ...prev, diff } : prev))
        } catch {
          setTestBriefing((prev) => (prev?.id === item.id ? { ...prev, diff: [] } : prev))
        }
      })()
    }

    if (commands.length > 0) {
      runValidation(item.worktreePath, commands)
        .then((result) =>
          setTestBriefing((prev) =>
            prev?.id === item.id ? { ...prev, validation: result } : prev,
          ),
        )
        .catch((err) =>
          setTestBriefing((prev) =>
            prev?.id === item.id
              ? {
                  ...prev,
                  validation: {
                    success: false,
                    stage: 'run',
                    output: String(err),
                    ranAnyCommand: true,
                  },
                }
              : prev,
          ),
        )
    }

    // Structured test procedure, recorded by the child session via a
    // dedicated tool (gsd_record_step) — never by parsing loose markdown.
    // Empty list: no GSD planning in this project (or the cycle hasn't run
    // yet), the modal falls back to the deterministic fallback that already existed before.
    readGsdProcedure(item.worktreePath)
      .then((procedure) =>
        setTestBriefing((prev) => (prev?.id === item.id ? { ...prev, procedure } : prev)),
      )
      .catch(() =>
        setTestBriefing((prev) => (prev?.id === item.id ? { ...prev, procedure: [] } : prev)),
      )
  }

  /** Sends the human confirmation checklist (passed/failed + notes)
   *  straight to the agent's terminal — reuses the SAME mechanism as the
   *  Branch Reviewer (writePty on the already-live ptyId), without
   *  inventing a new file/convention. If the terminal is no longer
   *  open/alive, warns instead of failing silently. */
  const handleSendTestFeedback = async (item: PendingMergeCard, summary: string) => {
    const proj = useProjectsStore.getState().projects.find((p) => p.id === item.projectId)
    const term = proj?.terminals.find((t) => t.id === item.terminalId)
    const tab = term?.tabs.find((t) => t.id === term.activeTabId) ?? term?.tabs[0]
    if (!tab?.ptyId) {
      pushToast({ title: t('merge.reviewNotReadyTitle'), body: t('merge.reviewNotReadyBody') })
      return
    }
    try {
      await writePty(tab.ptyId, `${summary}\r`)
      pushToast({ title: t('merge.testFeedbackSentTitle'), body: t('merge.testFeedbackSentBody') })
    } catch (err) {
      pushToast({ title: t('merge.reviewNotReadyTitle'), body: String(err) })
    }
  }

  return {
    testModalTarget,
    setTestModalTarget,
    testBriefing,
    setTestBriefing,
    handleStartTesting,
    handleOpenTestModal,
    handleSendTestFeedback,
  }
}
