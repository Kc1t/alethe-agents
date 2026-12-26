import { lazy, memo, Suspense, useEffect, useRef } from 'react'
import { Group as PanelGroup, Panel, Separator, usePanelRef } from 'react-resizable-panels'

import styles from './App.module.css'
import { useAppPreferenceSync } from './app/useAppPreferenceSync'
import { useAppStartupTasks } from './app/useAppStartupTasks'
import { loadChatView, loadHomeView } from './appViewChunks'
import homeBackground from './assets/home-bg-right.png'
import { AgentSandbox } from './components/AgentSandbox'
import { ContributedOverlays } from './components/ContributedOverlays'
import { ErrorBoundary } from './components/ErrorBoundary'
import { FocusOverlay } from './components/FocusOverlay'
import { GsdSyncActivityView } from './components/GsdSyncActivityView'
import { InAppNotifications } from './components/InAppNotifications'
import { LinkViewerOverlay } from './components/LinkViewerOverlay'
import { MainMenu } from './components/MainMenu'
import { AppModals } from './components/modals/AppModals'
import { ProjectSidebar as ProjectSidebarView } from './components/ProjectSidebar'
import { RightSidebar as RightSidebarView } from './components/RightSidebar'
import { TitleBar as TitleBarView } from './components/TitleBar'
import { AsciiEffect } from './components/ui/AsciiEffect'
import { WorkspaceView as WorkspaceViewRegion } from './components/WorkspaceView'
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
import { AGENT_SANDBOX_ENABLED } from './lib/featureFlags'
import { useT } from './lib/i18n'
import { visibilityFromPanelResize, widthFromPanelResize } from './lib/sidebar/sidebarPanelState'
import { useSidebarViews } from './lib/sidebar/viewPlacement'
import { useProjectsStore } from './stores/projectsStore'
import { useUiStore } from './stores/uiStore'

const ChatView = lazy(() => loadChatView().then((module) => ({ default: module.ChatView })))
const HomeView = lazy(() => loadHomeView().then((module) => ({ default: module.HomeView })))
const WhatsNewView = lazy(() =>
  import('./components/WhatsNewView').then((module) => ({ default: module.WhatsNewView })),
)

const TitleBar = memo(TitleBarView)
const ProjectSidebar = memo(ProjectSidebarView)
const WorkspaceView = memo(WorkspaceViewRegion)
const RightSidebar = memo(RightSidebarView)

const LEFT_SIDEBAR_MIN_PX = 220
const LEFT_SIDEBAR_MAX_PX = 380
const RIGHT_SIDEBAR_MIN_PX = 260
const RIGHT_SIDEBAR_MAX_PX = 420
const WORKSPACE_MIN_PX = 240

function LoadingScreen({ reducedMotion = false }: { reducedMotion?: boolean }) {
  const t = useT()
  return (
    <div className={styles.loadingScreen} role="status" aria-label={t('loading.initializing')}>
      <div className={styles.loadingBackdrop} aria-hidden="true">
        <AsciiEffect
          imageSrc={homeBackground}
          alt=""
          variant="flow"
          fontSize={8}
          reducedMotion={reducedMotion}
          brightnessBoost={2.25}
          contrast={1.15}
          threshold={0.02}
          flowSpeed={0.16}
          flowStrength={9}
          mouseRadius={260}
          mouseStrength={16}
          scale={1}
          fit="cover"
          colors={['var(--fg-muted)', 'var(--fg)']}
          backgroundColor="transparent"
        />
      </div>
      <div className={styles.loadingInner}>
        <div className={styles.loadingWordmark}>Alethe</div>
        <div className={styles.loadingConsole}>
          <span className={styles.loadingPrompt} aria-hidden="true">
            ›
          </span>
          <span>{t('loading.initializing')}</span>
          <span className={styles.loadingCursor} aria-hidden="true" />
        </div>
        <div className={styles.loadingRail} aria-hidden="true">
          {Array.from({ length: 12 }, (_, index) => (
            <span key={index} />
          ))}
        </div>
      </div>
    </div>
  )
}

export default function App() {
  const hydrate = useProjectsStore((s) => s.hydrate)
  const hydrated = useProjectsStore((s) => s.hydrated)
  const activeView = useUiStore((s) => s.activeView)
  const restoreMarkdownSidebarHistory = useUiStore((s) => s.restoreMarkdownSidebarHistory)
  const activeProfileId = useProjectsStore((s) => s.activeProfileId)
  const leftSidebarVisible = useProjectsStore((s) => s.preferences.leftSidebarVisible)
  const rightSidebarVisible = useProjectsStore((s) => s.preferences.rightSidebarVisible)
  const leftSidebarWidth = useProjectsStore((s) => s.preferences.leftSidebarWidth)
  const rightSidebarWidth = useProjectsStore((s) => s.preferences.rightSidebarWidth)

  const playwrightEnabled = useProjectsStore((s) => s.preferences.enabledFeatures.playwright)
  const mcpEnabled = useProjectsStore((s) => s.preferences.enabledFeatures.mcp)
  const agentsPanelEnabled = useProjectsStore((s) => s.preferences.enabledFeatures.agentsPanel)
  const rightSidebarTabs = useSidebarViews('right')
  const rightPanelEnabled =
    mcpEnabled || agentsPanelEnabled || rightSidebarTabs.length > 0 || activeView === 'chat'
  const setPreferences = useProjectsStore((s) => s.setPreferences)
  // Keep panel defaults stable while dragging. Updating defaultSize on every
  // resize event can make react-resizable-panels rebuild the layout mid-drag.
  const leftSidebarDefaultRef = useRef(leftSidebarWidth)
  const rightSidebarDefaultRef = useRef(rightSidebarWidth)
  const sidebarDefaultsHydratedRef = useRef(false)
  const leftPanelRef = usePanelRef()
  const rightPanelRef = usePanelRef()
  const leftSidebarSaveTimerRef = useRef<number | null>(null)
  const rightSidebarSaveTimerRef = useRef<number | null>(null)
  const leftSidebarLayoutReadyRef = useRef(false)
  const rightSidebarLayoutReadyRef = useRef(false)
  const leftSidebarResizeActiveRef = useRef(false)
  const rightSidebarResizeActiveRef = useRef(false)
  const windowHiddenRef = useRef(false)
  const leftPanelElementRef = useRef<HTMLDivElement>(null)
  const rightPanelElementRef = useRef<HTMLDivElement>(null)

  // Hydration completes before the panels mount. Capture the persisted widths
  // on that render so their first layout does not fall back to store defaults.
  if (hydrated && !sidebarDefaultsHydratedRef.current) {
    leftSidebarDefaultRef.current = leftSidebarWidth
    rightSidebarDefaultRef.current = rightSidebarWidth
    sidebarDefaultsHydratedRef.current = true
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

  // Dragging a separator until the sidebar collapses gives it `pointer-events: none`, so
  // its own pointerup never fires and the flag would stay on for the rest of the session —
  // after which any reflow that momentarily reports 0px is persisted as "user closed it".
  useEffect(() => {
    const clearResizeFlags = () => {
      leftSidebarResizeActiveRef.current = false
      rightSidebarResizeActiveRef.current = false
    }
    const markHidden = () => {
      windowHiddenRef.current = true
      clearResizeFlags()
    }
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') markHidden()
      else windowHiddenRef.current = false
    }
    window.addEventListener('pointerup', clearResizeFlags)
    window.addEventListener('pointercancel', clearResizeFlags)
    window.addEventListener('blur', clearResizeFlags)
    window.addEventListener('beforeunload', markHidden)
    window.addEventListener('pagehide', markHidden)
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      window.removeEventListener('pointerup', clearResizeFlags)
      window.removeEventListener('pointercancel', clearResizeFlags)
      window.removeEventListener('blur', clearResizeFlags)
      window.removeEventListener('beforeunload', markHidden)
      window.removeEventListener('pagehide', markHidden)
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [])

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
      if (wantLeft && leftPanelRef.current?.isCollapsed()) leftPanelRef.current.expand()
      if (wantRight && rightPanelRef.current?.isCollapsed()) rightPanelRef.current.expand()
    }
    const schedule = () => {
      if (timer !== null) window.clearTimeout(timer)
      timer = window.setTimeout(reconcile, 240)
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
    leftPanelRef,
    rightPanelRef,
    leftSidebarVisible,
    rightSidebarVisible,
    rightPanelEnabled,
  ])

  useEffect(() => {
    if (!hydrated) return
    leftSidebarLayoutReadyRef.current = false
    const element = leftPanelElementRef.current
    if (element) element.style.transition = 'flex-grow 180ms ease, flex-basis 180ms ease'
    const frame = window.requestAnimationFrame(() => {
      if (leftSidebarVisible) leftPanelRef.current?.expand()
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
  }, [hydrated, leftPanelRef, leftSidebarVisible])

  useEffect(() => {
    if (!hydrated) return
    rightSidebarLayoutReadyRef.current = false
    const element = rightPanelElementRef.current
    if (element) element.style.transition = 'flex-grow 180ms ease, flex-basis 180ms ease'
    const frame = window.requestAnimationFrame(() => {
      if (rightPanelEnabled && rightSidebarVisible) rightPanelRef.current?.expand()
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
  }, [hydrated, rightPanelRef, rightSidebarVisible, rightPanelEnabled])

  useAppStartupTasks(hydrated)

  useEffect(
    () => () => {
      if (leftSidebarSaveTimerRef.current !== null)
        window.clearTimeout(leftSidebarSaveTimerRef.current)
      if (rightSidebarSaveTimerRef.current !== null)
        window.clearTimeout(rightSidebarSaveTimerRef.current)
    },
    [],
  )

  if (!hydrated) {
    // Persisted preferences are not known yet, so keep startup decorative motion static.
    return <LoadingScreen reducedMotion />
  }

  return (
    <>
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
            defaultSize={leftSidebarVisible ? `${leftSidebarDefaultRef.current}px` : '0px'}
            minSize={`${LEFT_SIDEBAR_MIN_PX}px`}
            maxSize={`${LEFT_SIDEBAR_MAX_PX}px`}
            collapsedSize="0px"
            collapsible
            groupResizeBehavior="preserve-pixel-size"
            onResize={(size, _id, previous) => {
              const currentVisible = useProjectsStore.getState().preferences.leftSidebarVisible
              const nextVisible = visibilityFromPanelResize(
                leftSidebarLayoutReadyRef.current,
                leftSidebarResizeActiveRef.current,
                windowHiddenRef.current,
                size,
                previous,
                currentVisible,
              )
              if (nextVisible !== null) setPreferences({ leftSidebarVisible: nextVisible })
              const nextWidth = widthFromPanelResize(
                leftSidebarLayoutReadyRef.current,
                leftSidebarResizeActiveRef.current,
                windowHiddenRef.current,
                size,
                previous,
                LEFT_SIDEBAR_MIN_PX,
                LEFT_SIDEBAR_MAX_PX,
              )
              if (nextWidth !== null) {
                if (leftSidebarSaveTimerRef.current !== null)
                  window.clearTimeout(leftSidebarSaveTimerRef.current)
                leftSidebarSaveTimerRef.current = window.setTimeout(() => {
                  leftSidebarSaveTimerRef.current = null
                  leftSidebarDefaultRef.current = nextWidth
                  setPreferences({ leftSidebarWidth: nextWidth })
                }, 180)
              }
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
            onPointerDown={() => {
              leftSidebarResizeActiveRef.current = true
            }}
            onPointerUp={() => {
              leftSidebarResizeActiveRef.current = false
            }}
            onPointerCancel={() => {
              leftSidebarResizeActiveRef.current = false
            }}
            onLostPointerCapture={() => {
              leftSidebarResizeActiveRef.current = false
            }}
            onKeyDown={() => {
              leftSidebarResizeActiveRef.current = true
            }}
            onKeyUp={() => {
              leftSidebarResizeActiveRef.current = false
            }}
            onBlur={() => {
              leftSidebarResizeActiveRef.current = false
            }}
          />

          <Panel id="alethe-main" minSize="360px">
            <main className={styles.mainView}>
              <ErrorBoundary label="view">
                <Suspense fallback={null}>
                  {activeView === 'home' ? (
                    <HomeView />
                  ) : activeView === 'agentSandbox' && AGENT_SANDBOX_ENABLED ? (
                    <AgentSandbox />
                  ) : activeView === 'chat' ? (
                    <ChatView />
                  ) : activeView === 'whatsNew' ? (
                    <WhatsNewView />
                  ) : (
                    <WorkspaceView />
                  )}
                </Suspense>
              </ErrorBoundary>
            </main>
          </Panel>

          {rightPanelEnabled ? (
            <>
              <Separator
                className={`${styles.shellSeparator} ${rightSidebarVisible ? '' : styles.shellSeparatorHidden}`}
                onPointerDown={() => {
                  rightSidebarResizeActiveRef.current = true
                }}
                onPointerUp={() => {
                  rightSidebarResizeActiveRef.current = false
                }}
                onPointerCancel={() => {
                  rightSidebarResizeActiveRef.current = false
                }}
                onLostPointerCapture={() => {
                  rightSidebarResizeActiveRef.current = false
                }}
                onKeyDown={() => {
                  rightSidebarResizeActiveRef.current = true
                }}
                onKeyUp={() => {
                  rightSidebarResizeActiveRef.current = false
                }}
                onBlur={() => {
                  rightSidebarResizeActiveRef.current = false
                }}
              />
              <Panel
                id="alethe-todo-sidebar"
                panelRef={rightPanelRef}
                elementRef={rightPanelElementRef}
                defaultSize={rightSidebarVisible ? `${rightSidebarDefaultRef.current}px` : '0px'}
                minSize={`${RIGHT_SIDEBAR_MIN_PX}px`}
                maxSize={`${RIGHT_SIDEBAR_MAX_PX}px`}
                collapsedSize="0px"
                collapsible
                groupResizeBehavior="preserve-pixel-size"
                onResize={(size, _id, previous) => {
                  const currentVisible = useProjectsStore.getState().preferences.rightSidebarVisible
                  const nextVisible = visibilityFromPanelResize(
                    rightSidebarLayoutReadyRef.current,
                    rightSidebarResizeActiveRef.current,
                    windowHiddenRef.current,
                    size,
                    previous,
                    currentVisible,
                  )
                  if (nextVisible !== null) setPreferences({ rightSidebarVisible: nextVisible })
                  const nextWidth = widthFromPanelResize(
                    rightSidebarLayoutReadyRef.current,
                    rightSidebarResizeActiveRef.current,
                    windowHiddenRef.current,
                    size,
                    previous,
                    RIGHT_SIDEBAR_MIN_PX,
                    RIGHT_SIDEBAR_MAX_PX,
                  )
                  if (nextWidth !== null) {
                    if (rightSidebarSaveTimerRef.current !== null)
                      window.clearTimeout(rightSidebarSaveTimerRef.current)
                    rightSidebarSaveTimerRef.current = window.setTimeout(() => {
                      rightSidebarSaveTimerRef.current = null
                      rightSidebarDefaultRef.current = nextWidth
                      setPreferences({ rightSidebarWidth: nextWidth })
                    }, 180)
                  }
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
