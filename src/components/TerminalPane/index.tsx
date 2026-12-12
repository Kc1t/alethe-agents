import { useDraggable, useDroppable } from '@dnd-kit/core'
import { confirm } from '@tauri-apps/plugin-dialog'
import {
  ArrowRightLeft,
  Clock,
  GripVertical,
  Maximize2,
  MessagesSquare,
  Minimize2,
  Minus,
  MoreHorizontal,
  Network,
  PanelLeftClose,
  PanelLeftOpen,
  Pin,
  PinOff,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react'
import { memo, useEffect, useMemo, useRef, useState } from 'react'

import { plannerIdsOf, usePlannerJobs } from '../../hooks/usePlannerJobs'
import { startVisibleInterval } from '../../hooks/usePolling'
import { restartAgentTab } from '../../lib/agentTabRestart'
import { graphifyRepoOf } from '../../lib/claudeMcpConfigs'
import { useT } from '../../lib/i18n'
import { startOrchestrationOn } from '../../lib/orchestrationOnTerminal'
import {
  completeAgentHandoff,
  getClaudeSessionTitle,
  getCodexSessionTitle,
  getPtyCwd,
  openInVscode,
} from '../../lib/tauri'
import {
  type AgentType,
  isShellAgentType,
  type SubTab,
  type Terminal as TerminalEntry,
  type Theme,
} from '../../lib/types'
import { openSessionInChat } from '../../stores/chatStore'
import { useProjectsStore } from '../../stores/projectsStore'
import { useTerminalsStore } from '../../stores/terminalsStore'
import { useUiStore } from '../../stores/uiStore'
import { AgentIcon, VSCodeIcon } from '../icons/AgentIcons'
import { OrchestrationBadge } from '../OrchestrationBadge'
import { ContextMenu, type MenuItem } from '../ProjectSidebar/ContextMenu'
import { SubTabsLane } from '../SubTabsLane'
import { ExpandFocusButton } from '../WorkspaceView/ExpandFocusButton'
import { XTermView } from '../XTermView'
import { notifyOpenInVscodeFailed } from './openInVscodeNotice'
import styles from './TerminalPane.module.css'
import { WslBadge } from './WslBadge'

export type TerminalPaneProps = {
  projectId: string
  terminal: TerminalEntry
  /** Hide the pane drag affordance when the parent group has nothing to reorder. */
  paneDragEnabled?: boolean

  inFocusOverlay?: boolean

  preview?: boolean
}

export const TerminalPane = memo(function TerminalPane({
  projectId,
  terminal,
  paneDragEnabled = true,
  inFocusOverlay = false,
  preview = false,
}: TerminalPaneProps) {
  const t = useT()
  const [resumeNonce, setResumeNonce] = useState(0)
  const [resumePending, setResumePending] = useState(false)
  const focusedTerminalId = useUiStore((s) => s.focusedTerminalId)
  const isFocusMode = inFocusOverlay || focusedTerminalId === terminal.id
  const canDragPane = paneDragEnabled && !isFocusMode && !preview

  // Skip the focus overlay; a single pane cannot be reordered.
  const draggable = useDraggable({
    id: `pane:${terminal.id}`,
    disabled: !canDragPane,
  })
  const droppable = useDroppable({
    id: `pane:${terminal.id}`,
    disabled: !canDragPane,
  })
  const paneRef = useRef<HTMLDivElement | null>(null)
  const setRefs = (node: HTMLDivElement | null) => {
    paneRef.current = node
    draggable.setNodeRef(node)
    droppable.setNodeRef(node)
  }

  // Focus requested from the sidebar: scroll into view and focus xterm's textarea.
  const focusReq = useUiStore((s) => s.focusRequest)
  useEffect(() => {
    if (!focusReq || focusReq.terminalId !== terminal.id) return
    const node = paneRef.current
    if (!node) return
    node.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' })
    const focusInput = () => {
      const textarea = node.querySelector<HTMLTextAreaElement>('.xterm-helper-textarea')
      textarea?.focus()
    }
    focusInput()
    const frame = window.requestAnimationFrame(focusInput)
    const shortRetry = window.setTimeout(focusInput, 120)
    const layoutRetry = window.setTimeout(focusInput, 420)
    return () => {
      window.cancelAnimationFrame(frame)
      window.clearTimeout(shortRetry)
      window.clearTimeout(layoutRetry)
    }
  }, [focusReq, terminal.id])

  // Flash pulse from a voice-driven focus: draw attention without stealing focus.
  const focusFlash = useUiStore((s) => s.focusFlash)
  useEffect(() => {
    if (!focusFlash || focusFlash.terminalId !== terminal.id) return
    const node = paneRef.current
    if (!node) return
    node.animate(
      [{ boxShadow: '0 0 0 2px var(--accent)' }, { boxShadow: '0 0 0 12px transparent' }],
      { duration: 700, easing: 'ease-out' },
    )
  }, [focusFlash, terminal.id])

  const setActiveTab = useProjectsStore((s) => s.setActiveTab)
  const closeSubTab = useProjectsStore((s) => s.closeSubTab)
  const setLaneVisible = useProjectsStore((s) => s.setLaneVisible)
  const setTerminalTopbarPinned = useProjectsStore((s) => s.setTerminalTopbarPinned)
  const setTerminalDisabled = useProjectsStore((s) => s.setTerminalDisabled)
  const minimizePane = useProjectsStore((s) => s.minimizePane)
  const markTerminalUsed = useProjectsStore((s) => s.markTerminalUsed)
  const setSubTabPtyId = useProjectsStore((s) => s.setSubTabPtyId)
  const setSubTabSessionId = useProjectsStore((s) => s.setSubTabSessionId)
  const setSubTabInitialInput = useProjectsStore((s) => s.setSubTabInitialInput)
  const setSubTabCompletionUnread = useProjectsStore((s) => s.setSubTabCompletionUnread)
  const deleteTerminalWithWorktreeCleanup = useProjectsStore(
    (s) => s.deleteTerminalWithWorktreeCleanup,
  )
  const openModal = useUiStore((s) => s.openModal_)
  const setFocusedTerminal = useUiStore((s) => s.setFocusedTerminal)
  const setActiveTerminal = useUiStore((s) => s.setActiveTerminal)
  const selectPane = useUiStore((s) => s.selectPane)
  const clearPaneSelection = useUiStore((s) => s.clearPaneSelection)
  const groupPanes = useProjectsStore((s) => s.groupPanes)
  const requestPaneFocus = useUiStore((s) => s.requestPaneFocus)
  const pushToast = useUiStore((s) => s.pushToast)
  const claudeUsage = useUiStore((s) => s.claudeUsage)
  const claudeUsageStale = useUiStore((s) => s.claudeUsageError !== null)
  const codexUsage = useUiStore((s) => s.codexUsage)
  const terminalTheme = useProjectsStore(
    (s) => s.preferences.terminalTheme ?? s.preferences.uiTheme,
  )

  // Repository to hand the Graphify MCP to when the project enables it (XTermView resolves the
  // config and bootstrap).
  const graphifyRepo = useProjectsStore((s) =>
    graphifyRepoOf(
      s.projects.find((p) => p.id === projectId),
      terminal.cwd,
    ),
  )

  // XTermView enables this watcher only for OpenCode.
  const gsdWatcherEnabled = useProjectsStore((s) => {
    const p = s.projects.find((p) => p.id === projectId)
    return Boolean(p?.gsdWatcherEnabled)
  })

  const activeTab: SubTab | undefined = useMemo(
    () => terminal.tabs.find((tab) => tab.id === terminal.activeTabId) ?? terminal.tabs[0],
    [terminal.tabs, terminal.activeTabId],
  )
  const runtimeExtraArgs = useMemo(() => {
    const args = [...(activeTab?.extraArgs ?? [])]
    // `--add-dir` is a Claude Code flag; Codex rejects it and exits on launch.
    if (activeTab?.handoff && activeTab.type === 'claude') {
      args.push('--add-dir', activeTab.handoff.contextDir)
    }
    return args
  }, [activeTab?.extraArgs, activeTab?.handoff, activeTab?.type])

  const effectiveLaneVisible = terminal.tabs.length > 1 ? true : terminal.laneVisible === true
  const topbarPinned = terminal.topbarPinned !== false
  const isShell = activeTab ? isShellAgentType(activeTab.type) : false
  const showFloatingIdentity = Boolean(activeTab && (!isShell || topbarPinned))
  const showLeftFloating = showFloatingIdentity || (canDragPane && !isShell)

  const ptyExited = useTerminalsStore((s) => {
    const runtime = activeTab?.ptyId ? s.byPtyId[activeTab.ptyId] : undefined
    return runtime !== undefined && !runtime.alive
  })
  const ptyParked = useTerminalsStore((s) =>
    activeTab?.ptyId ? s.byPtyId[activeTab.ptyId]?.parked === true : false,
  )
  const canHandoff = activeTab?.type === 'claude' || activeTab?.type === 'codex'
  // A reading kept from before a failed refresh may predate a reset, so it cannot justify a switch.
  const handoffSuggested =
    (activeTab?.type === 'claude' &&
      !claudeUsageStale &&
      (claudeUsage?.five_hour.utilization ?? 0) >= 100) ||
    (activeTab?.type === 'codex' && codexUsage?.rate_limited === true)

  const openVscode = async () => {
    let target = cwd
    if (!target && activeTab?.ptyId) {
      target = (await getPtyCwd(activeTab.ptyId).catch(() => null)) ?? ''
    }
    if (!target) return
    await openInVscode(target).catch(notifyOpenInVscodeFailed)
  }

  // Whether this terminal already has its orchestration board next to it.
  const orchestrated = useProjectsStore(
    (s) =>
      s.projects
        .find((p) => p.id === projectId)
        ?.paneGroups?.some(
          (group) => group.kind === 'orchestration' && group.paneIds.includes(terminal.id),
        ) ?? false,
  )

  const [orchestrationPending, setOrchestrationPending] = useState(false)
  const onOpenOrchestration = async () => {
    if (activeTab?.type !== 'claude' || !activeTab.ptyId || orchestrationPending) return
    setOrchestrationPending(true)
    try {
      const outcome = await startOrchestrationOn({
        projectId,
        terminalId: terminal.id,
        ptyId: activeTab.ptyId,
        cwd: activeTab.cwd || terminal.cwd || '',
        confirmRestart: () =>
          confirm(t('ui.terminal.orchestrationRestartBody'), {
            title: t('ui.terminal.orchestrationRestartTitle'),
            kind: 'info',
          }),
        restart: onRestart,
      })
      if (outcome === 'failed') {
        pushToast({
          title: t('ui.terminal.orchestrationStartFailed'),
          body: t('ui.terminal.orchestrationStartFailedBody'),
        })
      }
    } finally {
      setOrchestrationPending(false)
    }
  }

  /** Restarts the pane's agent, or resumes it when parked; false when that could not happen. */
  const onRestart = async (): Promise<boolean> => {
    if (!activeTab?.ptyId || terminal.disabled) return false
    if (ptyParked) {
      if (resumePending) return true
      setResumePending(true)
      setResumeNonce((value) => value + 1)
      requestPaneFocus(terminal.id)
      return true
    }
    try {
      await restartAgentTab({
        projectId,
        terminalId: terminal.id,
        terminalCwd: terminal.cwd,
        tab: activeTab,
        graphifyRepo,
      })
      requestPaneFocus(terminal.id)
      window.setTimeout(() => requestPaneFocus(terminal.id), 160)
      return true
    } catch (err) {
      console.error('restart pty failed', err)
      pushToast({ title: t('ui.terminal.restartFailed'), body: String(err) })
      return false
    }
  }

  useEffect(() => {
    const onRestartRequest = (event: Event) => {
      const detail = (event as CustomEvent<{ terminalId?: string; ptyId?: string }>).detail
      const matchesTerminal = detail?.terminalId === terminal.id
      const matchesPty = Boolean(detail?.ptyId && detail.ptyId === activeTab?.ptyId)
      if (matchesTerminal || matchesPty) void onRestart()
    }
    window.addEventListener('alethe:terminal-restart-request', onRestartRequest)
    return () => window.removeEventListener('alethe:terminal-restart-request', onRestartRequest)
  })

  const onDisable = () => setTerminalDisabled(projectId, terminal.id, !terminal.disabled)

  const onDelete = () => {
    if (!window.confirm(t('ui.sidebar.confirmDeleteTerminal', { name: terminal.name }))) return
    const handoffIds = terminal.tabs.flatMap((tab) => (tab.handoff ? [tab.handoff.id] : []))
    void Promise.allSettled(handoffIds.map((id) => completeAgentHandoff(id))).then(() =>
      deleteTerminalWithWorktreeCleanup(projectId, terminal.id),
    )
    if (isFocusMode) setFocusedTerminal(null)
  }

  const onCloseSubTab = (tabId: string) => {
    const handoffId = terminal.tabs.find((tab) => tab.id === tabId)?.handoff?.id
    if (!handoffId) {
      closeSubTab(projectId, terminal.id, tabId)
      return
    }
    void completeAgentHandoff(handoffId)
      .catch((cause) => console.warn('[handoff] could not clean the closed packet:', cause))
      .finally(() => closeSubTab(projectId, terminal.id, tabId))
  }

  const onToggleLane = () => {
    if (terminal.tabs.length > 1) return
    setLaneVisible(projectId, terminal.id, !effectiveLaneVisible)
  }

  const onToggleTopbarPinned = () => {
    setTerminalTopbarPinned(projectId, terminal.id, !topbarPinned)
  }

  const cwd = activeTab?.cwd?.trim() || terminal.cwd?.trim() || ''

  const sessionTitleAgentType =
    activeTab?.type === 'claude' || activeTab?.type === 'codex' ? activeTab.type : null
  const sessionTitleId = sessionTitleAgentType ? activeTab?.sessionId : undefined

  const [sessionTitle, setSessionTitle] = useState<string | null>(null)
  useEffect(() => {
    setSessionTitle(null)
    if (!sessionTitleAgentType || !sessionTitleId) return
    if (sessionTitleAgentType === 'claude' && !cwd) return
    const agentType = sessionTitleAgentType
    const sessionId = sessionTitleId
    let cancelled = false
    const fetchTitle = () => {
      const request =
        agentType === 'claude'
          ? getClaudeSessionTitle(cwd, sessionId)
          : getCodexSessionTitle(sessionId)
      request
        .then((title) => {
          if (cancelled || !title) return
          setSessionTitle(title)
          // Promise callbacks run after the interval below is assigned.
          stopPolling()
        })
        .catch(() => {})
    }
    fetchTitle()
    const stopPolling = startVisibleInterval(fetchTitle, 6000)
    return () => {
      cancelled = true
      stopPolling()
    }
  }, [sessionTitleAgentType, sessionTitleId, cwd])

  const hasCustomTabName = Boolean(activeTab && activeTab.name !== activeTab.type)
  const displayName = activeTab
    ? hasCustomTabName
      ? activeTab.name
      : (sessionTitle ?? activeTab.name)
    : terminal.name

  const setSubTabName = useProjectsStore((s) => s.setSubTabName)
  const [isRenaming, setIsRenaming] = useState(false)
  const [moreMenu, setMoreMenu] = useState<{ x: number; y: number } | null>(null)
  const plannerIds = useMemo(() => plannerIdsOf(terminal), [terminal])
  const plannerActivity = usePlannerJobs(plannerIds)
  const openHandoff = () =>
    openModal('handoff', {
      projectId,
      terminalId: terminal.id,
      agent: activeTab?.type,
      sourceSessionId: activeTab?.sessionId,
    })
  const moreItems = (): MenuItem[] => {
    const items: MenuItem[] = []
    if (activeTab && !isShellAgentType(activeTab.type))
      items.push({
        kind: 'item',
        label: t('ui.terminal.recentChats'),
        icon: <Clock size={13} />,
        onClick: () =>
          openModal('recentChats', {
            projectId,
            terminalId: terminal.id,
            agent: activeTab.type,
          }),
      })
    const sessionId = activeTab?.sessionId
    if ((activeTab?.type === 'claude' || activeTab?.type === 'codex') && sessionId)
      items.push({
        kind: 'item',
        label: t('chatMode.continueInChat'),
        icon: <MessagesSquare size={13} />,
        onClick: () =>
          openSessionInChat({
            agent: activeTab.type === 'codex' ? 'codex' : 'claude',
            cwd: activeTab.cwd || terminal.cwd,
            projectId,
            sessionId,
            title: terminal.name,
            gridId: terminal.gridId,
          }),
      })
    if (canHandoff && !handoffSuggested)
      items.push({
        kind: 'item',
        label: t('ui.terminal.handoff'),
        icon: <ArrowRightLeft size={13} />,
        onClick: openHandoff,
      })
    if (
      activeTab?.type === 'claude' &&
      activeTab.ptyId &&
      !orchestrated &&
      !terminal.gsdSyncViewer &&
      !activeTab.handoff &&
      !terminal.disabled &&
      !orchestrationPending
    )
      items.push({
        kind: 'item',
        label: t('ui.terminal.openOrchestration'),
        icon: <Network size={13} />,
        onClick: () => void onOpenOrchestration(),
      })
    if (activeTab)
      items.push({
        kind: 'item',
        label: t('ui.terminal.openInVscode'),
        icon: <VSCodeIcon size={13} />,
        onClick: () => void openVscode(),
      })
    if (activeTab?.ptyId && !terminal.disabled)
      items.push({
        kind: 'item',
        label: ptyParked ? t('ui.terminal.resume') : t('ui.terminal.restart'),
        icon: <RefreshCw size={13} />,
        onClick: () => void onRestart(),
      })
    items.push(
      { kind: 'separator' },
      {
        kind: 'item',
        label: topbarPinned ? t('ui.terminal.unpinTopbar') : t('ui.terminal.pinTopbar'),
        icon: topbarPinned ? <PinOff size={13} /> : <Pin size={13} />,
        onClick: onToggleTopbarPinned,
      },
    )
    if (terminal.tabs.length <= 1)
      items.push({
        kind: 'item',
        label: effectiveLaneVisible ? t('ui.terminal.hideTabsLane') : t('ui.terminal.showTabsLane'),
        icon: effectiveLaneVisible ? <PanelLeftClose size={13} /> : <PanelLeftOpen size={13} />,
        onClick: onToggleLane,
      })
    return items
  }
  const [renameDraft, setRenameDraft] = useState('')
  const renameInputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    setIsRenaming(false)
  }, [activeTab?.id])

  useEffect(() => {
    if (!isRenaming) return
    renameInputRef.current?.focus()
    renameInputRef.current?.select()
  }, [isRenaming])

  const startRename = () => {
    if (!activeTab) return
    setRenameDraft(displayName || '')
    setIsRenaming(true)
  }

  const commitRename = () => {
    if (activeTab) setSubTabName(projectId, terminal.id, activeTab.id, renameDraft)
    setIsRenaming(false)
  }

  const cancelRename = () => setIsRenaming(false)

  const dropTarget = canDragPane && droppable.isOver
  const dragging = canDragPane && draggable.isDragging

  return (
    <div
      ref={setRefs}
      data-pane-box="1"
      onPointerDown={(event) => {
        markTerminalUsed(projectId, terminal.id)
        setActiveTerminal(projectId, terminal.id)
        const existing = useUiStore.getState().selectedPanes
        const extend = event.shiftKey && existing.every((pane) => pane.projectId === projectId)
        selectPane(projectId, terminal.id, extend)
        if (extend) {
          const selected = useUiStore.getState().selectedPanes
          if (selected.length >= 2) {
            groupPanes(
              projectId,
              selected.map((pane) => pane.terminalId),
            )
            clearPaneSelection()
          }
        }
      }}
      className={`${styles.pane} ${isFocusMode ? styles.paneFocus : ''} ${terminal.disabled ? styles.disabled : ''} ${dragging ? styles.dragging : ''} ${dropTarget ? styles.dropTarget : ''}`}
    >
      <header
        className={`${styles.header} ${topbarPinned ? styles.headerPinned : ''} ${effectiveLaneVisible ? styles.headerWithLane : ''}`}
      >
        {showLeftFloating ? (
          <div
            className={`${styles.headLeft} ${showFloatingIdentity ? '' : styles.headLeftControlsOnly}`}
            onDoubleClick={() => setFocusedTerminal(isFocusMode ? null : terminal.id)}
            title={
              isFocusMode ? t('ui.terminal.exitFocusModeEsc') : t('ui.terminal.focusModeFullscreen')
            }
          >
            {canDragPane && (!isShell || topbarPinned) && !effectiveLaneVisible ? (
              <button
                type="button"
                className={`${styles.action} ${styles.gripBtn}`}
                {...draggable.attributes}
                {...draggable.listeners}
                title={t('ui.terminal.dragToReorder')}
                aria-label={t('ui.terminal.dragToReorder')}
              >
                <GripVertical size={12} />
              </button>
            ) : null}
            {showFloatingIdentity && activeTab ? (
              <>
                <span className={styles.iconWrap}>
                  <AgentIcon type={activeTab.type} size={16} theme={terminalTheme} />
                </span>
                <div className={styles.identity}>
                  {isRenaming ? (
                    <input
                      ref={renameInputRef}
                      type="text"
                      className={styles.nameInput}
                      value={renameDraft}
                      onChange={(event) => setRenameDraft(event.target.value)}
                      onClick={(event) => event.stopPropagation()}
                      onDoubleClick={(event) => event.stopPropagation()}
                      onBlur={commitRename}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault()
                          commitRename()
                        } else if (event.key === 'Escape') {
                          event.preventDefault()
                          cancelRename()
                        }
                      }}
                    />
                  ) : (
                    <span
                      className={styles.name}
                      title={displayName || terminal.name}
                      onDoubleClick={(event) => {
                        event.stopPropagation()
                        startRename()
                      }}
                    >
                      {displayName || terminal.name}
                    </span>
                  )}
                  <WslBadge cwd={cwd} />
                </div>
              </>
            ) : null}
          </div>
        ) : null}

        {!preview ? (
          <div className={styles.headRight}>
            <div className={styles.actions}>
              {canDragPane && isShell && !topbarPinned && !effectiveLaneVisible ? (
                <button
                  type="button"
                  className={`${styles.action} ${styles.gripBtn}`}
                  {...draggable.attributes}
                  {...draggable.listeners}
                  title={t('ui.terminal.dragToReorder')}
                  aria-label={t('ui.terminal.dragToReorder')}
                >
                  <GripVertical size={12} />
                </button>
              ) : null}
              <OrchestrationBadge
                activity={plannerActivity}
                plannerIds={plannerIds}
                terminalId={terminal.id}
              />
              {handoffSuggested ? (
                <button
                  type="button"
                  className={`${styles.action} ${styles.handoffSuggested}`}
                  onClick={openHandoff}
                  title={t('ui.terminal.handoffSuggested')}
                  aria-label={t('ui.terminal.handoff')}
                >
                  <ArrowRightLeft size={12} />
                </button>
              ) : null}
              <ExpandFocusButton terminalId={terminal.id} className={styles.action} />
              <button
                type="button"
                className={styles.action}
                onClick={() => setFocusedTerminal(isFocusMode ? null : terminal.id)}
                title={
                  isFocusMode
                    ? t('ui.terminal.exitFocusModeEsc')
                    : t('ui.terminal.focusModeFullscreen')
                }
                aria-label={
                  isFocusMode ? t('ui.terminal.exitFocusMode') : t('ui.terminal.focusMode')
                }
              >
                {isFocusMode ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
              </button>
              <button
                type="button"
                className={`${styles.action} ${moreMenu ? styles.actionActive : ''}`}
                onClick={(event) => {
                  const rect = event.currentTarget.getBoundingClientRect()
                  setMoreMenu({ x: rect.right - 200, y: rect.bottom + 4 })
                }}
                title={t('ui.sidebar.moreActions')}
                aria-label={t('ui.sidebar.moreActions')}
                aria-expanded={moreMenu !== null}
              >
                <MoreHorizontal size={12} />
              </button>
              <button
                type="button"
                className={styles.action}
                onClick={() => minimizePane(projectId, terminal.id)}
                title={t('ui.terminal.minimize')}
                aria-label={t('ui.terminal.minimize')}
              >
                <Minus size={12} />
              </button>
              <button
                type="button"
                className={`${styles.action} ${styles.danger}`}
                onClick={onDelete}
                title={t('ui.sidebar.deleteTerminal')}
                aria-label={t('ui.sidebar.deleteTerminal')}
              >
                <Trash2 size={12} />
              </button>
            </div>
          </div>
        ) : null}
      </header>
      {moreMenu ? (
        <ContextMenu
          x={moreMenu.x}
          y={moreMenu.y}
          items={moreItems()}
          onClose={() => setMoreMenu(null)}
        />
      ) : null}

      <div className={styles.body}>
        {effectiveLaneVisible && !preview ? (
          <SubTabsLane
            tabs={terminal.tabs}
            activeTabId={terminal.activeTabId}
            onActivate={(id) => setActiveTab(projectId, terminal.id, id)}
            onClose={onCloseSubTab}
            onAdd={() => openModal('newSubTab', { projectId, terminalId: terminal.id })}
            leadingControl={
              canDragPane ? (
                <button
                  type="button"
                  className={`${styles.action} ${styles.gripBtn} ${styles.laneGripBtn}`}
                  {...draggable.attributes}
                  {...draggable.listeners}
                  title={t('ui.terminal.dragToReorder')}
                  aria-label={t('ui.terminal.dragToReorder')}
                >
                  <GripVertical size={12} />
                </button>
              ) : null
            }
          />
        ) : null}

        <div className={styles.terminalArea}>
          {terminal.disabled ? (
            <DisabledOverlay
              terminalName={terminal.name}
              cwd={cwd}
              agentType={activeTab?.type ?? 'shell'}
              terminalTheme={terminalTheme}
              onReactivate={onDisable}
            />
          ) : activeTab ? (
            <>
              <XTermView
                key={`${activeTab.id}:${resumeNonce}`}
                projectId={projectId}
                ptyId={activeTab.ptyId ?? activeTab.id}
                sessionKey={activeTab.id}
                command={activeTab.type === 'shell' ? null : activeTab.type}
                cwd={activeTab.cwd || null}
                extraArgs={runtimeExtraArgs}
                runAsAdmin={activeTab.type === 'shell' && activeTab.runAsAdmin}
                initialInput={activeTab.initialInput}
                runtimeProfile={activeTab.runtimeProfile}
                useRouter9={activeTab.useRouter9}
                sessionId={activeTab.sessionId}
                graphifyRepo={graphifyRepo}
                gsdWatcherEnabled={gsdWatcherEnabled}
                trustSessionId={terminal.gsdSyncViewer}
                readOnly={terminal.gsdSyncViewer}
                terminalTheme={terminalTheme}
                onSpawned={(id) => {
                  setResumePending(false)
                  if (activeTab.ptyId !== id) {
                    setSubTabPtyId(projectId, terminal.id, activeTab.id, id)
                  }
                }}
                onSessionId={(sessionId) => {
                  setSubTabSessionId(projectId, terminal.id, activeTab.id, sessionId)
                }}
                onInitialInputSent={() =>
                  setSubTabInitialInput(projectId, terminal.id, activeTab.id, undefined)
                }
                onLaunchError={(error) => {
                  if (!resumePending || !activeTab.ptyId) return
                  setResumePending(false)
                  useTerminalsStore.getState().markSuspended(activeTab.ptyId)
                  pushToast({ title: t('ui.terminal.resumeFailed'), body: String(error) })
                }}
                onAgentComplete={() =>
                  setSubTabCompletionUnread(projectId, terminal.id, activeTab.id, true)
                }
              />
              {ptyExited ? (
                <div className={styles.exitedOverlay}>
                  <RefreshCw size={24} style={{ opacity: 0.5 }} />
                  {!ptyParked ? (
                    <span className={styles.exitedLabel}>{t('ui.terminal.processEnded')}</span>
                  ) : null}
                  <button
                    type="button"
                    className={styles.restartBtn}
                    onClick={() => void onRestart()}
                    disabled={resumePending}
                    aria-busy={resumePending}
                  >
                    {resumePending
                      ? t('ui.terminal.resuming')
                      : ptyParked
                        ? t('ui.terminal.resume')
                        : t('ui.terminal.restart')}
                  </button>
                </div>
              ) : null}
            </>
          ) : (
            <div className={styles.empty}>
              <X size={20} />
              <span>{t('ui.terminal.noTab')}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  )
})

function DisabledOverlay({
  terminalName,
  cwd,
  agentType,
  terminalTheme,
  onReactivate,
}: {
  terminalName: string
  cwd: string
  agentType: AgentType
  terminalTheme: Theme
  onReactivate: () => void
}) {
  const t = useT()
  return (
    <div className={styles.disabledOverlay}>
      <div className={styles.disabledIcon}>
        <AgentIcon type={agentType} size={56} theme={terminalTheme} />
      </div>
      <div className={styles.disabledName}>{terminalName}</div>
      {cwd ? <div className={styles.disabledCwd}>{cwd}</div> : null}
      <button type="button" className={styles.reactivateBtn} onClick={onReactivate}>
        {t('ui.sidebar.reactivate')}
      </button>
    </div>
  )
}
