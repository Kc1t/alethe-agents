import type React from 'react'
import { useState } from 'react'

import { useT } from '../../lib/i18n'
import { confirmAction } from '../../lib/platform/dialog'
import { evaluateMergeGuard } from '../../lib/pullRequestMerge'
import { githubPrFind, githubPrMerge, gitStatus, type PullRequestSummary } from '../../lib/tauri'
import { getProjectRepoRoot, useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import type { PendingMergeCard } from './sidebarMerge.types'
import { pullRequestReviewPrompt } from './sidebarMergePrompts'

type ReviewSessions = Record<string, { terminalId: string; tabId: string }>

export function useMergePullRequests(
  setCenterModalOpen: (open: boolean) => void,
  setReviewSessions: React.Dispatch<React.SetStateAction<ReviewSessions>>,
) {
  const t = useT()
  const projects = useProjectsStore((s) => s.projects)
  const pushToast = useUiStore((s) => s.pushToast)
  const createTerminal = useProjectsStore((s) => s.createTerminal)
  const [prTarget, setPrTarget] = useState<PendingMergeCard | null>(null)
  const [prLoading, setPrLoading] = useState(false)
  const [prError, setPrError] = useState<string | null>(null)
  const [prList, setPrList] = useState<PullRequestSummary[]>([])

  const handleOpenPullRequest = async (item: PendingMergeCard) => {
    setCenterModalOpen(false)
    const proj = projects.find((p) => p.id === item.projectId)
    const repo = proj ? getProjectRepoRoot(proj) : ''
    if (!repo) {
      pushToast({ title: t('merge.prNoRepoTitle'), body: t('merge.prNoRepoBody') })
      return
    }

    setPrTarget(item)
    setPrList([])
    setPrError(null)
    setPrLoading(true)
    try {
      setPrList(await githubPrFind(repo, item.branchName))
    } catch (err) {
      setPrError(String(err))
    } finally {
      setPrLoading(false)
    }
  }

  const handleStartPullRequestReview = async (pr: PullRequestSummary) => {
    if (!prTarget) return
    const proj = projects.find((p) => p.id === prTarget.projectId)
    if (!proj) return

    let target = pr.baseBranch
    const repo = getProjectRepoRoot(proj)
    if (repo) {
      try {
        target = (await gitStatus(repo)).branch
      } catch {
        // Keep the base branch reported by GitHub as a safe fallback.
      }
    }

    const provider = proj.reviewAgentProvider ?? proj.conflictAgentProvider ?? 'claude'
    const model = proj.reviewAgentModel ?? proj.conflictAgentModel
    const terminal = createTerminal(prTarget.projectId, {
      name: `pr-review-${pr.number}`,
      cwd: prTarget.worktreePath,
      firstTab: {
        type: provider,
        cwd: prTarget.worktreePath,
        initialInput: pullRequestReviewPrompt(prTarget.branchName, target, pr),
        extraArgs: model ? ['--model', model] : undefined,
      },
    })
    const tabId = terminal.tabs[0]?.id
    if (!tabId) return

    setReviewSessions((prev) => ({ ...prev, [prTarget.id]: { terminalId: terminal.id, tabId } }))
    setPrTarget(null)
    pushToast({
      title: t('merge.prReviewStartedTitle'),
      body: t('merge.prReviewStartedBody', { number: pr.number }),
    })
  }

  const handleMergePullRequest = async (pr: PullRequestSummary) => {
    if (!prTarget) return
    const proj = projects.find((p) => p.id === prTarget.projectId)
    const repo = proj ? getProjectRepoRoot(proj) : ''
    if (!repo) return

    if (!(await confirmAction(t('merge.prMergeConfirm', { number: pr.number, title: pr.title }))))
      return

    try {
      const latestOpenPrs = await githubPrFind(repo, pr.headBranch)
      const guard = evaluateMergeGuard(pr, latestOpenPrs)
      if (!guard.ok) throw new Error(t(guard.errorKey))

      const result = await githubPrMerge(repo, pr.number, 'squash', guard.latest.headSha)
      pushToast({
        title: t('merge.prMergedTitle'),
        body: result || t('merge.prMergedBody', { number: pr.number }),
      })
      setPrTarget(null)
      setPrList([])
    } catch (err) {
      setPrError(String(err))
    }
  }

  return {
    prTarget,
    setPrTarget,
    prLoading,
    prError,
    setPrError,
    prList,
    setPrList,
    handleOpenPullRequest,
    handleStartPullRequestReview,
    handleMergePullRequest,
  }
}
