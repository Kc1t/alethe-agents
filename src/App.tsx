import type { RefObject } from 'react'
import { memo, useEffect, useRef } from 'react'
import type { PanelImperativeHandle } from 'react-resizable-panels'
import { Group as PanelGroup, Panel, Separator, usePanelRef } from 'react-resizable-panels'

import styles from './App.module.css'
import { useAppPreferenceSync } from './app/useAppPreferenceSync'
import { useAppStartupTasks } from './app/useAppStartupTasks'
import { useSidebarResize } from './app/useSidebarResize'
import { BootScreen } from './components/BootScreen'
import { ContributedOverlays } from './components/ContributedOverlays'
import { ErrorBoundary } from './components/ErrorBoundary'
import { FocusOverlay } from './components/FocusOverlay'
import { GsdSyncActivityView } from './components/GsdSyncActivityView'
import { InAppNotifications } from './components/InAppNotifications'
import { LinkViewerOverlay } from './components/LinkViewerOverlay'
import { MainMenu } from './components/MainMenu'
import { MainViews } from './components/MainViews'
import { AppModals } from './components/modals/AppModals'
import { ProjectSidebar as ProjectSidebarView } from './components/ProjectSidebar'
import { RightSidebar as RightSidebarView } from './components/RightSidebar'
import { TitleBar as TitleBarView } from './components/TitleBar'
import { useAgentBrowserOffers } from './hooks/useAgentBrowserOffers'
import { useAgentHookBridge } from './hooks/useAgentHookBridge'
import { useAgentsSidebarAutoOpen } from './hooks/useAgentsSidebarAutoOpen'
import { useAiMemoryAutoStart } from './hooks/useAiMemoryAutoStart'
import { useCliOpenRequests } from './hooks/useCliOpenRequests'
import { useCloseConfirmation } from './hooks/useCloseConfirmation'
import { useCloudSync } from './hooks/useCloudSync'
import { useCodexSessionBridge } from './hooks/useCodexSessionBridge'
import { useDiscordPresence } from './hooks/useDiscordPresence'
import { useIdleAgentSuspend } from './hooks/useIdleAgentSuspend'
import { useKeybindings } from './hooks/useKeybindings'
import { useOpenRouterUsage } from './hooks/useOpenRouterUsage'
import { useOrchestrationSettingsSync } from './hooks/useOrchestrationSettingsSync'
import { usePlaybooksSync } from './hooks/usePlaybooksSync'
import { usePrefetchWhenIdle } from './hooks/usePrefetchWhenIdle'
import { useRemoteControlService } from './hooks/useRemoteControlService'
import { useResourceSupervisor } from './hooks/useResourceSupervisor'
import { useRouter9AutoStart } from './hooks/useRouter9AutoStart'
import { useSystemThemeSync } from './hooks/useSystemThemeSync'
import { useWhatsNewAfterUpdate } from './hooks/useWhatsNewAfterUpdate'
import { useWindowOpacitySync } from './hooks/useWindowOpacitySync'
import { WorkersOnScreenBridge } from './hooks/useWorkersOnScreen'
import { resumeAgentCanvasMirror } from './lib/agents/agentCanvasMirror'
import { APP_SHELL_ID } from './lib/appShell'
import { sidebarOpenWidth, visibilityFromPanelResize } from './lib/sidebar/sidebarPanelState'
import { useSidebarViews } from './lib/sidebar/viewPlacement'
import { useProjectsStore } from './stores/projectsStore'
import { useUiStore } from './stores/uiStore'

const TitleBar = memo(TitleBarView)
const ProjectSidebar = memo(ProjectSidebarView)
const RightSidebar = memo(RightSidebarView)

const LEFT_SIDEBAR_MIN_PX = 220
const LEFT_SIDEBAR_MAX_PX = 380
const RIGHT_SIDEBAR_MIN_PX = 260
const RIGHT_SIDEBAR_MAX_PX = 420
const WORKSPACE_MIN_PX = 360
const LEFT_SIDEBAR_MIN_SIZE = `${LEFT_SIDEBAR_MIN_PX}px`
const LEFT_SIDEBAR_MAX_SIZE = `${LEFT_SIDEBAR_MAX_PX}px`
const RIGHT_SIDEBAR_MIN_SIZE = `${RIGHT_SIDEBAR_MIN_PX}px`
const RIGHT_SIDEBAR_MAX_SIZE = `${RIGHT_SIDEBAR_MAX_PX}px`
const WORKSPACE_MIN_SIZE = `${WORKSPACE_MIN_PX}px`
const COLLAPSED_PANEL_SIZE = '0px'
const SIDEBAR_RECONCILE_DELAY_MS = 240

type SidebarPanelRef = RefObject<PanelImperativeHandle | null>

function openSidebarPanel(
  panelRef: SidebarPanelRef,
  otherPanelRef: SidebarPanelRef,
  savedWidth: number,
  min: number,
): void {
  const reserved = WORKSPACE_MIN_PX + (otherPanelRef.current?.getSize().inPixels ?? 0)
  const width = sidebarOpenWidth(savedWidth, min, window.innerWidth, reserved)
  panelRef.current?.resize(`${width}px`)
}

const openLeftSidebar = (left: SidebarPanelRef, right: SidebarPanelRef): void =>
  openSidebarPanel(
    left,
    right,
    useProjectsStore.getState().preferences.leftSidebarWidth,
    LEFT_SIDEBAR_MIN_PX,
  )

const openRightSidebar = (left: SidebarPanelRef, right: SidebarPanelRef): void =>
  openSidebarPanel(
    right,
    left,
    useProjectsStore.getState().preferences.rightSidebarWidth,
    RIGHT_SIDEBAR_MIN_PX,
  )

export default function App() {
  const hydrate = useProjectsStore((s) => s.hydrate)
  const hydrated = useProjectsStore((s) => s.hydrated)
  const activeView = useUiStore((s) => s.activeView)
  const restoreMarkdownSidebarHistory = useUiStore((s) => s.restoreMarkdownSidebarHistory)
  const activeProfileId = useProjectsStore((s) => s.activeProfileId)
  const leftSidebarVisible = useProjectsStore((s) => s.preferences.leftSidebarVisible)
  const rightSidebarVisible = useProjectsStore((s) => s.preferences.rightSidebarVisible)

  const playwrightEnabled = useProjectsStore((s) => s.preferences.enabledFeatures.playwright)
  const mcpEnabled = useProjectsStore((s) => s.preferences.enabledFeatures.mcp)
  const agentsPanelEnabled = useProjectsStore((s) => s.preferences.enabledFeatures.agentsPanel)
  const rightSidebarTabs = useSidebarViews('right')
  const rightPanelEnabled =
    mcpEnabled || agentsPanelEnabled || rightSidebarTabs.length > 0 || activeView === 'chat'
  const setPreferences = useProjectsStore((s) => s.setPreferences)
  // Keep panel defaults stable while dragging. Updating defaultSize on every
  // resize event can make react-resizable-panels rebuild the layout mid-drag.
  const leftSidebarDefaultRef = useRef(0)
  const rightSidebarDefaultRef = useRef(0)
  const sidebarDefaultsHydratedRef = useRef(false)
  const sidebarDefaultsRightPanelEnabledRef = useRef(rightPanelEnabled)
  const leftPanelRef = usePanelRef()
  const rightPanelRef = usePanelRef()
  const leftSidebarLayoutReadyRef = useRef(false)
  const rightSidebarLayoutReadyRef = useRef(false)
  const windowHiddenRef = useRef(false)
  const leftPanelElementRef = useRef<HTMLDivElement>(null)
  const rightPanelElementRef = useRef<HTMLDivElement>(null)
  const leftSidebarResize = useSidebarResize({
    panelRef: leftPanelRef,
    layoutReadyRef: leftSidebarLayoutReadyRef,
    windowHiddenRef,
    min: LEFT_SIDEBAR_MIN_PX,
    max: LEFT_SIDEBAR_MAX_PX,
    getSaved: () => {
      const { leftSidebarWidth, leftSidebarVisible } = useProjectsStore.getState().preferences
      return { width: leftSidebarWidth, visible: leftSidebarVisible }
    },
    save: ({ width, visible }) =>
      setPreferences({
        ...(width === undefined ? {} : { leftSidebarWidth: width }),
        ...(visible === undefined ? {} : { leftSidebarVisible: visible }),
      }),
  })
  const rightSidebarResize = useSidebarResize({
    panelRef: rightPanelRef,
    layoutReadyRef: rightSidebarLayoutReadyRef,
    windowHiddenRef,
    min: RIGHT_SIDEBAR_MIN_PX,
    max: RIGHT_SIDEBAR_MAX_PX,
    getSaved: () => {
      const { rightSidebarWidth, rightSidebarVisible } = useProjectsStore.getState().preferences
      return { width: rightSidebarWidth, visible: rightSidebarVisible }
    },
    save: ({ width, visible }) =>
      setPreferences({
        ...(width === undefined ? {} : { rightSidebarWidth: width }),
        ...(visible === undefined ? {} : { rightSidebarVisible: visible }),
      }),
  })
  const finishLeftSidebarResize = leftSidebarResize.finish
  const finishRightSidebarResize = rightSidebarResize.finish
  const cancelLeftSidebarResize = leftSidebarResize.cancel
  const cancelRightSidebarResize = rightSidebarResize.cancel
  const leftSidebarResizeActiveRef = leftSidebarResize.activeRef
  const rightSidebarResizeActiveRef = rightSidebarResize.activeRef

  // Hydration completes before the panels mount. Capture the persisted widths
  // on that render so their first layout does not fall back to store defaults.
  if (
    hydrated &&
    (!sidebarDefaultsHydratedRef.current ||
      sidebarDefaultsRightPanelEnabledRef.current !== rightPanelEnabled)
  ) {
    const preferences = useProjectsStore.getState().preferences
    leftSidebarDefaultRef.current = preferences.leftSidebarVisible
      ? preferences.leftSidebarWidth
      : 0
    rightSidebarDefaultRef.current =
      rightPanelEnabled && preferences.rightSidebarVisible ? preferences.rightSidebarWidth : 0
    sidebarDefaultsHydratedRef.current = true
    sidebarDefaultsRightPanelEnabledRef.current = rightPanelEnabled
  }

  useKeybindings()
  useDiscordPresence()
  useOrchestrationSettingsSync()
  usePlaybooksSync()
  useRemoteControlService()
  useCloseConfirmation()
  useResourceSupervisor(hydrated)
  useIdleAgentSuspend(hydrated)
  useAgentBrowserOffers(playwrightEnabled)
  useAgentHookBridge()
  useCodexSessionBridge()
  useOpenRouterUsage()
  useAgentsSidebarAutoOpen()
  useCliOpenRequests(hydrated)
  usePrefetchWhenIdle(hydrated)
  useWhatsNewAfterUpdate(hydrated)

  useEffect(() => {
    void hydrate()
  }, [hydrate])

  useEffect(() => {
    if (hydrated) restoreMarkdownSidebarHistory()
  }, [activeProfileId, hydrated, restoreMarkdownSidebarHistory])

  useRouter9AutoStart(hydrated)
  useAiMemoryAutoStart(hydrated)
  useCloudSync(hydrated, activeProfileId)

  useEffect(() => {
    resumeAgentCanvasMirror()
  }, [])

  useAppPreferenceSync(hydrated)

  useWindowOpacitySync(hydrated)
  useSystemThemeSync(hydrated)

  // A collapsed separator loses pointer events, so finish the resize at window scope.
  useEffect(() => {
    const finishResize = () => {
      finishLeftSidebarResize()
      finishRightSidebarResize()
    }
    const markHidden = () => {
      windowHiddenRef.current = true
      cancelLeftSidebarResize()
      cancelRightSidebarResize()
    }
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') markHidden()
      else windowHiddenRef.current = false
    }
    window.addEventListener('pointerup', finishResize)
    window.addEventListener('pointercancel', finishResize)
    window.addEventListener('blur', finishResize)
    window.addEventListener('beforeunload', markHidden)
    window.addEventListener('pagehide', markHidden)
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      window.removeEventListener('pointerup', finishResize)
      window.removeEventListener('pointercancel', finishResize)
      window.removeEventListener('blur', finishResize)
      window.removeEventListener('beforeunload', markHidden)
      window.removeEventListener('pagehide', markHidden)
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [
    cancelLeftSidebarResize,
    cancelRightSidebarResize,
    finishLeftSidebarResize,
    finishRightSidebarResize,
  ])

  // A collapsible panel auto-collapses whenever the group squeezes it below `minSize`,
  // which is what a minimize or a narrow window does to both sidebars at once. Nothing
  // brought them back, because the effects below only run when the preference changes —
  // so the panels stayed shut while the stored preference still said "visible".
  useEffect(() => {
    if (!hydrated) return
    let timer: number | null = null
    const reconcile = () => {
      if (windowHiddenRef.current) return
      if (leftSidebarResizeActiveRef.current || rightSidebarResizeActiveRef.current) return
      const wantLeft = leftSidebarVisible
      const wantRight = rightPanelEnabled && rightSidebarVisible
      const required =
        (wantLeft ? LEFT_SIDEBAR_MIN_PX : 0) +
        (wantRight ? RIGHT_SIDEBAR_MIN_PX : 0) +
        WORKSPACE_MIN_PX
      if (window.innerWidth < required) return
      if (wantLeft && leftPanelRef.current?.isCollapsed()) {
        openLeftSidebar(leftPanelRef, rightPanelRef)
      }
      if (wantRight && rightPanelRef.current?.isCollapsed()) {
        openRightSidebar(leftPanelRef, rightPanelRef)
      }
    }
    const schedule = () => {
      if (timer !== null) window.clearTimeout(timer)
      timer = window.setTimeout(reconcile, SIDEBAR_RECONCILE_DELAY_MS)
    }
    window.addEventListener('resize', schedule)
    document.addEventListener('visibilitychange', schedule)
    schedule()
    return () => {
      if (timer !== null) window.clearTimeout(timer)
      window.removeEventListener('resize', schedule)
      document.removeEventListener('visibilitychange', schedule)
    }
  }, [
    hydrated,
    leftSidebarResizeActiveRef,
    leftPanelRef,
    rightSidebarResizeActiveRef,
    rightPanelRef,
    leftSidebarVisible,
    rightSidebarVisible,
    rightPanelEnabled,
  ])

  useEffect(() => {
    if (!hydrated) return
    // This drag is what changed the visibility: moving the panel now would fight the pointer.
    if (leftSidebarResizeActiveRef.current) {
      leftSidebarLayoutReadyRef.current = true
      return
    }
    leftSidebarLayoutReadyRef.current = false
    const element = leftPanelElementRef.current
    if (element) element.style.transition = 'flex-grow 180ms ease, flex-basis 180ms ease'
    const frame = window.requestAnimationFrame(() => {
      if (leftSidebarVisible) openLeftSidebar(leftPanelRef, rightPanelRef)
      else leftPanelRef.current?.collapse()
    })
    const timer = window.setTimeout(() => {
      if (element) element.style.transition = ''
      leftSidebarLayoutReadyRef.current = true
    }, 220)
    return () => {
      window.cancelAnimationFrame(frame)
      window.clearTimeout(timer)
      if (element) element.style.transition = ''
    }
    // rightPanelEnabled: the library brings back the layout it last had with that set of panels.
  }, [
    hydrated,
    leftPanelRef,
    rightPanelRef,
    leftSidebarResizeActiveRef,
    leftSidebarVisible,
    rightPanelEnabled,
  ])

  useEffect(() => {
    if (!hydrated) return
    // This drag is what changed the visibility: moving the panel now would fight the pointer.
    if (rightSidebarResizeActiveRef.current) {
      rightSidebarLayoutReadyRef.current = true
      return
    }
    rightSidebarLayoutReadyRef.current = false
    const element = rightPanelElementRef.current
    if (element) element.style.transition = 'flex-grow 180ms ease, flex-basis 180ms ease'
    const frame = window.requestAnimationFrame(() => {
      if (rightPanelEnabled && rightSidebarVisible) openRightSidebar(leftPanelRef, rightPanelRef)
      else rightPanelRef.current?.collapse()
    })
    const timer = window.setTimeout(() => {
      if (element) element.style.transition = ''
      rightSidebarLayoutReadyRef.current = true
    }, 220)
    return () => {
      window.cancelAnimationFrame(frame)
      window.clearTimeout(timer)
      if (element) element.style.transition = ''
    }
  }, [
    hydrated,
    leftPanelRef,
    rightPanelRef,
    rightSidebarResizeActiveRef,
    rightSidebarVisible,
    rightPanelEnabled,
  ])

  useAppStartupTasks(hydrated)

  // First child of both returns, so it is the same screen that fades out over the shell.
  if (!hydrated) return <BootScreen />

  return (
    <>
      <BootScreen />
      <div className={styles.appShell} id={APP_SHELL_ID} tabIndex={-1}>
        <TitleBar />
        <PanelGroup
          orientation="horizontal"
          className={styles.shellBody}
          resizeTargetMinimumSize={{ coarse: 28, fine: 18 }}
        >
          <Panel
            id="alethe-left-sidebar"
            panelRef={leftPanelRef}
            elementRef={leftPanelElementRef}
            defaultSize={`${leftSidebarDefaultRef.current}px`}
            minSize={LEFT_SIDEBAR_MIN_SIZE}
            maxSize={LEFT_SIDEBAR_MAX_SIZE}
            collapsedSize={COLLAPSED_PANEL_SIZE}
            collapsible
            groupResizeBehavior="preserve-pixel-size"
            onResize={(size, _id, previous) => {
              const currentVisible = useProjectsStore.getState().preferences.leftSidebarVisible
              const nextVisible = visibilityFromPanelResize(
                leftSidebarLayoutReadyRef.current,
                leftSidebarResize.activeRef.current,
                windowHiddenRef.current,
                size,
                previous,
                currentVisible,
              )
              if (nextVisible !== null) setPreferences({ leftSidebarVisible: nextVisible })
            }}
          >
            <div className={styles.sidebarContent} data-hidden={!leftSidebarVisible}>
              <ErrorBoundary label="left-sidebar">
                <ProjectSidebar />
              </ErrorBoundary>
            </div>
          </Panel>
          <Separator
            className={`${styles.shellSeparator} ${leftSidebarVisible ? '' : styles.shellSeparatorHidden}`}
            disableDoubleClick
            {...leftSidebarResize.separatorProps}
          />

          <Panel id="alethe-main" minSize={WORKSPACE_MIN_SIZE}>
            <main className={styles.mainView}>
              <MainViews />
            </main>
          </Panel>

          {rightPanelEnabled ? (
            <>
              <Separator
                className={`${styles.shellSeparator} ${rightSidebarVisible ? '' : styles.shellSeparatorHidden}`}
                disableDoubleClick
                {...rightSidebarResize.separatorProps}
              />
              <Panel
                id="alethe-todo-sidebar"
                panelRef={rightPanelRef}
                elementRef={rightPanelElementRef}
                defaultSize={`${rightSidebarDefaultRef.current}px`}
                minSize={RIGHT_SIDEBAR_MIN_SIZE}
                maxSize={RIGHT_SIDEBAR_MAX_SIZE}
                collapsedSize={COLLAPSED_PANEL_SIZE}
                collapsible
                groupResizeBehavior="preserve-pixel-size"
                onResize={(size, _id, previous) => {
                  const currentVisible = useProjectsStore.getState().preferences.rightSidebarVisible
                  const nextVisible = visibilityFromPanelResize(
                    rightSidebarLayoutReadyRef.current,
                    rightSidebarResize.activeRef.current,
                    windowHiddenRef.current,
                    size,
                    previous,
                    currentVisible,
                  )
                  if (nextVisible !== null) setPreferences({ rightSidebarVisible: nextVisible })
                }}
              >
                <div className={styles.sidebarContent} data-hidden={!rightSidebarVisible}>
                  <ErrorBoundary label="right-sidebar">
                    <RightSidebar />
                  </ErrorBoundary>
                </div>
              </Panel>
            </>
          ) : null}
        </PanelGroup>
      </div>
      <WorkersOnScreenBridge />
      <FocusOverlay />
      <GsdSyncActivityView />
      <LinkViewerOverlay />
      <ContributedOverlays />
      <MainMenu />
      <AppModals />
      <InAppNotifications />
    </>
  )
}
