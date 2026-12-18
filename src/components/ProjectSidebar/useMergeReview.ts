import { useState } from 'react'

import { useT } from '../../lib/i18n'
import { gitStatus, writePty } from '../../lib/tauri'
import { getProjectRepoRoot, useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import type { PendingMergeCard } from './sidebarMerge.types'
import { reviewPrompt } from './sidebarMergePrompts'

export function useMergeReview() {
  const t = useT()
  const projects = useProjectsStore((s) => s.projects)
  const pushToast = useUiStore((s) => s.pushToast)
  const createTerminal = useProjectsStore((s) => s.createTerminal)
  const [reviewSessions, setReviewSessions] = useState<
    Record<string, { terminalId: string; tabId: string }>
  >({})
  const [reviewInputId, setReviewInputId] = useState<string | null>(null)
  const [reviewFeedback, setReviewFeedback] = useState('')

  /** Spawns (or reopens the feedback box for) a dedicated review agent in
   *  the pane's own worktree — reuses the same terminal mechanism used by
   *  the ephemeral conflict agent, with no new Rust command required. The
   *  user's feedback is typed directly into the running agent's stdin
   *  (writePty), just like a human would in the terminal. */
  const handleToggleReview = async (item: PendingMergeCard) => {
    const existing = reviewSessions[item.id]
    if (existing) {
      setReviewInputId((cur) => (cur === item.id ? null : item.id))
      return
    }

    const proj = projects.find((p) => p.id === item.projectId)
    if (!proj) return
    const repo = getProjectRepoRoot(proj)
    let target = 'main'
    try {
      if (repo) target = (await gitStatus(repo)).branch
    } catch {
      // no resolvable repo / gitStatus failed — proceed with the 'main' fallback
    }

    const provider = proj.reviewAgentProvider ?? proj.conflictAgentProvider ?? 'claude'
    const model = proj.reviewAgentModel ?? proj.conflictAgentModel

    const terminal = createTerminal(item.projectId, {
      name: `review-${item.agentName}`,
      cwd: item.worktreePath,
      firstTab: {
        type: provider,
        cwd: item.worktreePath,
        initialInput: reviewPrompt(item.branchName, target),
        extraArgs: model ? ['--model', model] : undefined,
      },
      ephemeralUtility: true,
    })
    const tabId = terminal.tabs[0]?.id
    if (!tabId) return
    setReviewSessions((prev) => ({ ...prev, [item.id]: { terminalId: terminal.id, tabId } }))
    setReviewInputId(item.id)
    pushToast({ title: t('merge.reviewStartedTitle'), body: t('merge.reviewStartedBody') })
  }

  const handleSendReview = async (item: PendingMergeCard) => {
    const feedback = reviewFeedback.trim()
    const session = reviewSessions[item.id]
    if (!feedback || !session) return

    const proj = useProjectsStore.getState().projects.find((p) => p.id === item.projectId)
    const term = proj?.terminals.find((t) => t.id === session.terminalId)
    const tab = term?.tabs.find((t) => t.id === session.tabId)
    if (!tab?.ptyId) {
      pushToast({ title: t('merge.reviewNotReadyTitle'), body: t('merge.reviewNotReadyBody') })
      return
    }

    try {
      await writePty(tab.ptyId, `${feedback}\r`)
      setReviewFeedback('')
      setReviewInputId(null)
      pushToast({
        title: t('merge.reviewFeedbackSentTitle'),
        body: t('merge.reviewFeedbackSentBody'),
      })
    } catch (err) {
      pushToast({ title: t('merge.reviewNotReadyTitle'), body: String(err) })
    }
  }

  return {
    reviewSessions,
    setReviewSessions,
    reviewInputId,
    setReviewInputId,
    reviewFeedback,
    setReviewFeedback,
    handleToggleReview,
    handleSendReview,
  }
}
