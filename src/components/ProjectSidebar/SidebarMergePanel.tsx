import { ChevronDown, ChevronUp, GitMerge } from 'lucide-react'
import { useMemo, useState } from 'react'

import { useGsdSyncSessionsWatcher } from '../../hooks/useGsdSyncSessions'
import { useT } from '../../lib/i18n'
import { confirmAction } from '../../lib/platform/dialog'
import {
  killPtyTree,
  readTextFile,
  runValidation,
  worktreeCommitWorktree,
  type WorktreePendingChange,
  worktreePendingChanges,
  worktreeRemove,
} from '../../lib/tauri'
import { MERGE_BUSY_PHASES, useMergeStore } from '../../stores/mergeStore'
import { getProjectRepoRoot, useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import { BranchTestingModal, type TestingItem } from '../modals/git/BranchTestingModal'
import { ConfirmWorktreeCommitModal } from '../modals/git/ConfirmWorktreeCommitModal'
import { MergeCenterModal } from '../modals/git/MergeCenterModal'
import { PullRequestReviewModal } from '../PullRequestReview/PullRequestReviewModal'
import { MergeTree } from './MergeTree'
import type { PendingMergeCard } from './sidebarMerge.types'
import styles from './SidebarMergePanel.module.css'
import { useMergeGate } from './useMergeGate'
import { useMergePanelResize } from './useMergePanelResize'
import { useMergePullRequests } from './useMergePullRequests'
import { useMergeReview } from './useMergeReview'
import { useMergeTestBriefing } from './useMergeTestBriefing'

export type { PendingMergeCard } from './sidebarMerge.types'

export function SidebarMergePanel() {
  const t = useT()
  const projects = useProjectsStore((s) => s.projects)
  const activeProjectId = useProjectsStore((s) => s.activeProjectId)
  const terminalTheme = useProjectsStore(
    (s) => s.preferences.terminalTheme ?? s.preferences.uiTheme,
  )
  const pushToast = useUiStore((s) => s.pushToast)
  const deleteTerminal = useProjectsStore((s) => s.deleteTerminal)

  const mergePhase = useMergeStore((s) => s.phase)
  const mergeProjectId = useMergeStore((s) => s.projectId)
  const mergeWorktreeAgentId = useMergeStore((s) => s.worktreeAgentId)
  const mergeError = useMergeStore((s) => s.error)
  const mergeOutcome = useMergeStore((s) => s.outcome)
  const mergeIsFinalizing = useMergeStore((s) => s.isFinalizing)
  const integrateWorktree = useMergeStore((s) => s.integrateWorktree)
  const validateResolution = useMergeStore((s) => s.validate)
  const finalizeResolution = useMergeStore((s) => s.finalize)
  const abortMerge = useMergeStore((s) => s.abort)

  const {
    treeCollapsed,
    setTreeCollapsed,
    panelHeight,
    HEADER_ONLY_HEIGHT,
    isResizingPanel,
    handlePanelResizeStart,
  } = useMergePanelResize()
  const [commitConfirmTarget, setCommitConfirmTarget] = useState<{
    item: PendingMergeCard
    repo: string
    pending: WorktreePendingChange[]
    defaultMessage: string
  } | null>(null)
  const [validatingId, setValidatingId] = useState<string | null>(null)
  const [centerModalOpen, setCenterModalOpen] = useState(false)
  const [centerModalIndex, setCenterModalIndex] = useState(0)
  const {
    setReviewSessions,
    reviewInputId,
    setReviewInputId,
    reviewFeedback,
    setReviewFeedback,
    handleToggleReview,
    handleSendReview,
  } = useMergeReview()
  const {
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
  } = useMergePullRequests(setCenterModalOpen, setReviewSessions)
  const {
    testModalTarget,
    setTestModalTarget,
    testBriefing,
    setTestBriefing,
    handleStartTesting,
    handleOpenTestModal,
    handleSendTestFeedback,
  } = useMergeTestBriefing(setCenterModalOpen)

  // Collects all active worktrees from projects that have pending
  // changes/branches. useMemo avoids a new array identity on every render —
  // without this, the GSD Gate polling effect (below) would keep firing nonstop.
  const pendingMerges: PendingMergeCard[] = useMemo(() => {
    const result: PendingMergeCard[] = []
    for (const proj of projects) {
      const repo = getProjectRepoRoot(proj)
      if (!repo) continue
      for (const term of proj.terminals) {
        if (term.worktreeAgentId && term.cwd && term.cwd !== repo) {
          const activeTab = term.tabs.find((tab) => tab.id === term.activeTabId) ?? term.tabs[0]
          result.push({
            id: `${proj.id}-${term.id}`,
            projectId: proj.id,
            projectName: proj.name,
            terminalId: term.id,
            worktreeAgentId: term.worktreeAgentId,
            branchName: `alethe/agent-${term.worktreeAgentId}`,
            worktreePath: term.cwd,
            agentName: term.name,
            agentType: activeTab?.type ?? 'shell',
            gsdWatcherEnabled: Boolean(proj.gsdWatcherEnabled),
            gsdGateApplicable: term.tabs.some((tab) => tab.type === 'opencode'),
          })
        }
      }
    }
    return result
  }, [projects])

  const { gateStatus, checkCard } = useMergeGate(pendingMerges)

  // Isolated child session discovery and status reading (busy/error) —
  // extracted into the `useGsdSyncSessions` hook (also used by the GSD
  // Sync drawer). The "GSD Sync" pane is NEVER opened on its own in the
  // normal project grid here; opening it is an explicit user action from the drawer only.
  useGsdSyncSessionsWatcher((_session, childError) => {
    // Defense: in web mode, a backend route not yet implemented returns a
    // generic `{status, path}` JSON instead of the real error text —
    // without this check, `childError` becomes an object and `.slice`
    // blows up in a loop on every poll (5s), flooding the console even with no real error.
    const message = typeof childError === 'string' ? childError : JSON.stringify(childError)
    pushToast({
      title: t('merge.gsdChildErrorTitle'),
      body: t('merge.gsdChildErrorBody', { error: message.slice(0, 300) }),
    })
  })

  const visiblePendingMerges = pendingMerges.filter((item) => {
    if (!item.gsdWatcherEnabled) return true
    const stage = gateStatus[item.id]?.stage
    return (
      stage === 'ready' ||
      stage === 'failed' ||
      stage === 'unverified' ||
      !stage ||
      stage === 'checking'
    )
  })

  // Slice used only for the sidebar tree — the detail popup keeps
  // navigating the whole `visiblePendingMerges` (all projects); only the
  // tree stays scoped to the currently selected project.
  const treeItemsForActiveProject = visiblePendingMerges.filter(
    (item) => item.projectId === activeProjectId,
  )
  const hasOtherProjectsPending = visiblePendingMerges.some(
    (item) => item.projectId !== activeProjectId,
  )
  // Explicit request: the Merge Center only takes up sidebar space when the
  // ACTIVE project has something pending — avoids competing for height with
  // the Commit Graph (same panel) when the pending merge belongs to a different project.
  const hasActiveProjectMerges = pendingMerges.some((item) => item.projectId === activeProjectId)

  const isMergeBusy = MERGE_BUSY_PHASES.includes(mergePhase)
  const activeCard = pendingMerges.find(
    (m) => m.projectId === mergeProjectId && m.worktreeAgentId === mergeWorktreeAgentId,
  )

  const handleSelectCard = (item: PendingMergeCard) => {
    const idx = visiblePendingMerges.findIndex((i) => i.id === item.id)
    if (idx === -1) return
    setCenterModalIndex(idx)
    setCenterModalOpen(true)
  }

  /** Reopens the detail popup on the SAME item after a nested modal
   *  (Test / commit confirmation) closes — never stacks two Radix Dialogs
   *  at the same time, so the Center always closes before opening the other one. */
  const reopenCenterModalFor = (item: PendingMergeCard) => {
    const idx = visiblePendingMerges.findIndex((i) => i.id === item.id)
    if (idx === -1) return
    setCenterModalIndex(idx)
    setCenterModalOpen(true)
  }

  const handleAcceptMerge = async (item: PendingMergeCard) => {
    // Clicking Integrate always closes the detail popup — explicit request
    // from the owner, doesn't sit around waiting for the user to close it manually.
    setCenterModalOpen(false)
    const proj = projects.find((p) => p.id === item.projectId)
    if (!proj) return
    const repo = getProjectRepoRoot(proj)
    if (!repo) {
      pushToast({ title: t('merge.noRepoTitle'), body: t('merge.noRepoBody') })
      return
    }
    // git merge only moves commits — if this worktree has work that was
    // never committed, stop and ask for confirmation (with the commit
    // message) before proceeding, instead of committing silently or
    // integrating a no-op (real bug, confirmed live: "merge complete" without moving anything).
    const pending = await worktreePendingChanges(repo, item.worktreeAgentId).catch(() => [])
    if (pending.length > 0) {
      const defaultMessage = await readTextFile(`${item.worktreePath}/.planning/goal.md`).catch(
        () => '',
      )
      // Popup already closed at the top of the function — just stacks the
      // commit confirmation modal (never two Radix Dialogs open at the same time).
      setCommitConfirmTarget({ item, repo, pending, defaultMessage: defaultMessage.trim() })
      return
    }
    await integrateWorktree(proj, repo, item.worktreeAgentId, item.terminalId)
  }

  const handleConfirmCommitAndIntegrate = async (message: string) => {
    const target = commitConfirmTarget
    if (!target) return
    setCommitConfirmTarget(null)
    // Confirming the commit goes straight into the real integrate — the
    // detail popup was already closed since the click on Integrate, and
    // stays closed (same rule: Integrate always closes, never reopens on its own).
    const proj = projects.find((p) => p.id === target.item.projectId)
    if (!proj) return
    await worktreeCommitWorktree(target.repo, target.item.worktreeAgentId, message).catch((err) => {
      pushToast({
        title: t('merge.blockedTitle', { stage: 'commit' }),
        body: String(err).slice(0, 300),
      })
    })
    await integrateWorktree(proj, target.repo, target.item.worktreeAgentId, target.item.terminalId)
  }

  const handleRejectMerge = async (item: PendingMergeCard) => {
    const proj = projects.find((p) => p.id === item.projectId)
    if (!proj) return
    const repo = getProjectRepoRoot(proj)
    if (!repo) return
    if (!(await confirmAction(t('merge.rejectConfirm', { branch: item.branchName })))) return
    // Same here: only closes the detail popup after the native confirm passes.
    setCenterModalOpen(false)

    try {
      // Kill the agent's process/PTY BEFORE removing the worktree — on
      // Windows, deleting a folder that's still the cwd of a live process
      // fails with "failed to delete <path>" (that's exactly the error that
      // motivated this fix). Actually waits for the process tree to die via
      // `killPtyTree`/`kill_pty_tree_cmd`, not the fire-and-forget `killPty`
      // that `deleteTerminal` fires (with no ordering guarantee).
      const terminal = proj.terminals.find((term) => term.id === item.terminalId)
      const ptyIds = (terminal?.tabs ?? [])
        .map((tab) => tab.ptyId)
        .filter((id): id is string => Boolean(id))
      await Promise.all(ptyIds.map((id) => killPtyTree(id).catch(() => [])))

      // Only removes the worktree — the branch is deliberately preserved
      // (worktree_remove doesn't delete the branch), unlike Accept, which does a real merge.
      await worktreeRemove(repo, item.worktreeAgentId, true)
      deleteTerminal(item.projectId, item.terminalId)
      pushToast({
        title: t('merge.rejectedTitle'),
        body: t('merge.rejectedBody', { branch: item.branchName }),
      })
    } catch (err) {
      // A real failure (couldn't kill the process in time, administrative
      // lock, disk, etc.) can never leave the worktree with no trace at all
      // — record it as orphaned (same pattern as mergeStore.ts abort(),
      // lines ~495-515) for the owner to clean up later via Edit Project →
      // Multi-Agents, instead of just a toast that disappears and the folder gets lost.
      useProjectsStore.getState().addOrphanWorktree(item.projectId, {
        path: item.worktreePath,
        mode: 'gitWorktree',
      })
      pushToast({ title: t('merge.rejectFailedTitle'), body: String(err) })
    }
  }

  const handleRunValidation = async (item: PendingMergeCard) => {
    const proj = projects.find((p) => p.id === item.projectId)
    const commands = proj?.validationCommands ?? []
    if (commands.length === 0) {
      pushToast({
        title: t('merge.noValidationCommandsTitle'),
        body: t('merge.noValidationCommandsBody'),
      })
      return
    }
    setValidatingId(item.id)
    try {
      const result = await runValidation(item.worktreePath, commands)
      if (result.success) {
        pushToast({
          title: t('merge.validationPassedTitle'),
          body: t('merge.validationPassedBody'),
        })
      } else {
        pushToast({
          title: t('merge.validationFailedTitle'),
          body: `${result.stage}: ${result.output.slice(0, 300)}`,
        })
      }
    } catch (err) {
      pushToast({ title: t('merge.validationFailedTitle'), body: String(err) })
    } finally {
      setValidatingId(null)
    }
  }

  return (
    <>
      {hasActiveProjectMerges ? (
        <div
          className={styles.container}
          style={{
            height: treeCollapsed ? HEADER_ONLY_HEIGHT : panelHeight,
            transitionProperty: isResizingPanel ? 'none' : undefined,
          }}
        >
          {/* Always mounted, even when collapsed — dragging up from the
              collapsed header already reopens and resumes the resize (same
              reversible logic as onMove in handlePanelResizeStart). */}
          <div
            className={styles.resizeHandle}
            onPointerDown={handlePanelResizeStart}
            role="separator"
            aria-orientation="horizontal"
            aria-label={t('merge.treeResizeHandle')}
          />

          <div
            className={styles.header}
            role="button"
            tabIndex={0}
            onClick={() => setTreeCollapsed((v) => !v)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                setTreeCollapsed((v) => !v)
              }
            }}
            aria-expanded={!treeCollapsed}
          >
            <div className={styles.title}>
              <GitMerge size={14} color="var(--accent)" />
              <span>{t('merge.panelTitle')}</span>
            </div>
            <div className={styles.headerRight}>
              <span className={styles.badge}>{treeItemsForActiveProject.length}</span>
              {treeCollapsed ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
            </div>
          </div>

          {/* Always mounted (even when collapsed) — animates opacity/offset
              together with the .container height shrinking, instead of
              disappearing abruptly on unmount (same spirit as
              .sidebarContent[data-hidden] in App.module.css for the right drawer). */}
          <div className={styles.body} data-hidden={treeCollapsed}>
            {treeItemsForActiveProject.length === 0 ? (
              <div className={styles.emptyState}>
                {t('merge.panelGatedHint', { count: pendingMerges.length })}
              </div>
            ) : (
              <MergeTree
                items={treeItemsForActiveProject}
                gateStatus={gateStatus}
                mergePhase={mergePhase}
                activeCardId={activeCard?.id ?? null}
                terminalTheme={terminalTheme}
                hasOtherProjectsPending={hasOtherProjectsPending}
                onSelect={handleSelectCard}
              />
            )}
          </div>
        </div>
      ) : null}

      {centerModalOpen ? (
        <MergeCenterModal
          open={centerModalOpen}
          onClose={() => setCenterModalOpen(false)}
          items={visiblePendingMerges}
          initialIndex={centerModalIndex}
          gateStatus={gateStatus}
          terminalTheme={terminalTheme}
          mergePhase={mergePhase}
          mergeProjectId={mergeProjectId}
          mergeWorktreeAgentId={mergeWorktreeAgentId}
          mergeError={mergeError}
          mergeOutcome={mergeOutcome}
          mergeIsFinalizing={mergeIsFinalizing}
          isMergeBusy={isMergeBusy}
          onValidateResolution={() => void validateResolution()}
          onFinalizeResolution={() => void finalizeResolution()}
          onAbortMerge={() => void abortMerge()}
          reviewInputId={reviewInputId}
          reviewFeedback={reviewFeedback}
          onReviewFeedbackChange={setReviewFeedback}
          onCancelReview={() => setReviewInputId(null)}
          onToggleReview={(item) => void handleToggleReview(item)}
          onSendReview={(item) => void handleSendReview(item)}
          onAccept={(item) => void handleAcceptMerge(item)}
          onReject={(item) => void handleRejectMerge(item)}
          onValidate={(item) => void handleRunValidation(item)}
          validatingId={validatingId}
          onOpenTest={handleOpenTestModal}
          onOpenPullRequest={(item) => void handleOpenPullRequest(item)}
          onRecheckGate={(item) => void checkCard(item)}
        />
      ) : null}

      {testModalTarget ? (
        <BranchTestingModal
          open={Boolean(testModalTarget)}
          onClose={() => {
            const reopenItem = testModalTarget
            setTestModalTarget(null)
            setTestBriefing(null)
            reopenCenterModalFor(reopenItem)
          }}
          branchName={testModalTarget.branchName}
          projectName={testModalTarget.projectName}
          changesSummary={
            testBriefing?.diff === null
              ? [t('merge.testBriefingLoadingDiff')]
              : (testBriefing?.diff ?? [])
          }
          healthState={
            testBriefing?.health === 'idle' || testBriefing?.health === undefined
              ? 'idle'
              : testBriefing.health === 'loading'
                ? 'loading'
                : testBriefing.health.responded && testBriefing.health.terminalVerified !== false
                  ? 'ok'
                  : 'warn'
          }
          healthSummary={
            testBriefing?.health === 'idle' || testBriefing?.health === undefined
              ? [t('merge.testHealthNotConfigured')]
              : testBriefing.health === 'loading'
                ? [t('merge.testHealthLoading')]
                : testBriefing.health.responded
                  ? [
                      t('merge.testHealthResponded', {
                        ms: testBriefing.health.elapsedMs,
                        status: String(testBriefing.health.statusCode ?? '—'),
                      }),
                      ...(testBriefing.health.terminalVerified === true
                        ? [t('merge.testHealthTerminalVerified')]
                        : testBriefing.health.terminalVerified === false
                          ? [t('merge.testHealthTerminalFailed')]
                          : []),
                    ]
                  : [
                      t('merge.testHealthNoResponse', {
                        ms: testBriefing.health.elapsedMs,
                        output: testBriefing.health.outputTail.slice(0, 300),
                      }),
                    ]
          }
          testingItems={
            testBriefing?.procedure && testBriefing.procedure.length > 0
              ? testBriefing.procedure.map((step, i): TestingItem => ({
                  id: `step-${i}`,
                  text: step.description,
                  category: step.category,
                }))
              : (testBriefing?.validation === 'loading'
                  ? (
                      projects.find((p) => p.id === testModalTarget.projectId)
                        ?.validationCommands ?? []
                    ).map((cmd) => t('merge.testBriefingRunning', { cmd }))
                  : testBriefing?.validation && testBriefing.validation !== 'idle'
                    ? testBriefing.validation.success
                      ? [t('merge.testBriefingValidationPassed')]
                      : [
                          t('merge.testBriefingValidationFailed', {
                            stage: testBriefing.validation.stage,
                            output: testBriefing.validation.output.slice(0, 300),
                          }),
                        ]
                    : [t('merge.testBriefingNoCommands')]
                ).map((text, i): TestingItem => ({ id: `fallback-${i}`, text }))
          }
          onStartTesting={() => handleStartTesting(testModalTarget)}
          onSendFeedback={(summary) => void handleSendTestFeedback(testModalTarget, summary)}
        />
      ) : null}

      {commitConfirmTarget ? (
        <ConfirmWorktreeCommitModal
          open={Boolean(commitConfirmTarget)}
          onClose={() => {
            const reopenItem = commitConfirmTarget.item
            setCommitConfirmTarget(null)
            reopenCenterModalFor(reopenItem)
          }}
          branchName={commitConfirmTarget.item.branchName}
          pending={commitConfirmTarget.pending}
          defaultMessage={commitConfirmTarget.defaultMessage}
          onConfirm={(message) => void handleConfirmCommitAndIntegrate(message)}
        />
      ) : null}

      <PullRequestReviewModal
        open={Boolean(prTarget)}
        loading={prLoading}
        error={prError}
        pullRequests={prList}
        branchName={prTarget?.branchName ?? ''}
        onClose={() => {
          const reopenItem = prTarget
          setPrTarget(null)
          setPrError(null)
          setPrList([])
          if (reopenItem) reopenCenterModalFor(reopenItem)
        }}
        onStartReview={(pr) => void handleStartPullRequestReview(pr)}
        onMerge={(pr) => void handleMergePullRequest(pr)}
      />
    </>
  )
}
