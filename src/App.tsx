import { getCurrentWebview } from '@tauri-apps/api/webview'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { lazy, memo, Suspense, useEffect, useRef } from 'react'
import { Group as PanelGroup, Panel, Separator, usePanelRef } from 'react-resizable-panels'

import styles from './App.module.css'
import homeBackground from './assets/home-bg-right.png'
import { AgentSandbox } from './components/AgentSandbox'
import { ContributedModals } from './components/ContributedModals'
import { ContributedOverlays } from './components/ContributedOverlays'
import { ErrorBoundary } from './components/ErrorBoundary'
import { FocusOverlay } from './components/FocusOverlay'
import { GsdSyncActivityView } from './components/GsdSyncActivityView'
import { InAppNotifications } from './components/InAppNotifications'
import { LinkViewerOverlay } from './components/LinkViewerOverlay'
import { MainMenu } from './components/MainMenu'
import { AddBrowserModal } from './components/modals/AddBrowserModal'
import { AddContentModal } from './components/modals/AddContentModal'
import { AiUsageModal } from './components/modals/AiUsageModal'
import { EditGroupModal } from './components/modals/EditGroupModal'
import { EditProjectModal } from './components/modals/EditProjectModal'
import { FindJumpModal } from './components/modals/FindJumpModal'
import { HandoffModal } from './components/modals/HandoffModal'
import { McpIntroModal } from './components/modals/McpIntroModal'
import { McpManagerModal } from './components/modals/McpManagerModal'
import { NewGroupModal } from './components/modals/NewGroupModal'
import { NewProjectModal } from './components/modals/NewProjectModal'
import { NewSubTabModal } from './components/modals/NewSubTabModal'
import { NewTerminalModal } from './components/modals/NewTerminalModal'
import { OnboardingModal } from './components/modals/OnboardingModal'
import { ProfilesModal } from './components/modals/ProfilesModal'
import { ProjectGridModal } from './components/modals/ProjectGridModal'
import { RecentChatsModal } from './components/modals/RecentChatsModal'
import { ResetCreditModal } from './components/modals/ResetCreditModal'
import { SuspendGroupModal } from './components/modals/SuspendGroupModal'
import { ThemePickerModal } from './components/modals/ThemePickerModal'
import { TopbarSettingsModal } from './components/modals/TopbarSettingsModal'
import { UpdateModal } from './components/modals/UpdateModal'
import { WelcomeModal } from './components/modals/WelcomeModal'
import { ProjectSidebar as ProjectSidebarView } from './components/ProjectSidebar'
import { RightSidebar as RightSidebarView } from './components/RightSidebar'
import { TitleBar as TitleBarView } from './components/TitleBar'
import { AsciiEffect } from './components/ui/ascii-effect'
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
import { useKeybindings } from './hooks/useKeybindings'
import { useOpenRouterUsage } from './hooks/useOpenRouterUsage'
import { useOrchestrationSettingsSync } from './hooks/useOrchestrationSettingsSync'
import { usePlaybooksSync } from './hooks/usePlaybooksSync'
import { useRemoteControlService } from './hooks/useRemoteControlService'
import { useResourceSupervisor } from './hooks/useResourceSupervisor'
import { useRouter9AutoStart } from './hooks/useRouter9AutoStart'
import { WorkersOnScreenBridge } from './hooks/useWorkersOnScreen'
import { startActivityTracker } from './lib/activityTracker'
import { resumeAgentCanvasMirror } from './lib/agentCanvasMirror'
import { APP_SHELL_ID } from './lib/appShell'
import { rememberBootAppearance } from './lib/bootAppearance'
import { AGENT_SANDBOX_ENABLED } from './lib/featureFlags'
import { intlLocale, translate, useT } from './lib/i18n'
import { applyLegacyPluginMigrations } from './lib/plugins'
import { visibilityFromPanelResize, widthFromPanelResize } from './lib/sidebarPanelState'
import { setMaxConcurrentSpawns } from './lib/spawnQueue'
import { setWindowOpacity, setWslIntegrationEnabled } from './lib/tauri'
import {
  getLastCrashReport,
  orchestratorDefaultRuleSets,
  orchestratorSetRuleSets,
} from './lib/tauri'
import { loadThemeIconBytes } from './lib/themeIcons'
import { useAppliedTheme } from './lib/themes'
import { checkForUpdate } from './lib/updater'
import { useSidebarViews } from './lib/viewPlacement'
import { useProjectsStore } from './stores/projectsStore'
import { useUiStore } from './stores/uiStore'

const ChatView = lazy(() =>
  import('./components/ChatView').then((module) => ({ default: module.ChatView })),
)
const HomeView = lazy(() =>
  import('./components/HomeView').then((module) => ({ default: module.HomeView })),
)
const LayoutDesignerModal = lazy(() =>
  import('./components/modals/LayoutDesignerModal').then((module) => ({
    default: module.LayoutDesignerModal,
  })),
)
const MemoryAnalyticsModal = lazy(() =>
  import('./components/modals/MemoryAnalyticsModal').then((module) => ({
    default: module.MemoryAnalyticsModal,
  })),
)
const AuditModal = lazy(() =>
  import('./components/modals/AuditModal').then((module) => ({ default: module.AuditModal })),
)
const FsBrowserModal = lazy(() =>
  import('./components/modals/FsBrowserModal').then((module) => ({
    default: module.FsBrowserModal,
  })),
)
const PluginMarketplaceModal = lazy(() =>
  import('./components/modals/PluginMarketplaceModal').then((module) => ({
    default: module.PluginMarketplaceModal,
  })),
)
const PreferencesModal = lazy(() =>
  import('./components/modals/PreferencesModal').then((module) => ({
    default: module.PreferencesModal,
  })),
)
const RemoteControlModal = lazy(() =>
  import('./components/modals/RemoteControlModal').then((module) => ({
    default: module.RemoteControlModal,
  })),
)
const SyncModal = lazy(() =>
  import('./components/modals/SyncModal').then((module) => ({ default: module.SyncModal })),
)
const WhatsNewModal = lazy(() =>
  import('./components/modals/WhatsNewModal').then((module) => ({ default: module.WhatsNewModal })),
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
  const uiTheme = useProjectsStore((s) => s.preferences.uiTheme)
  const appliedTheme = useAppliedTheme(uiTheme)
  const visualStyle = useProjectsStore((s) => s.preferences.visualStyle ?? 'normal')
  const motionPreference = useProjectsStore((s) => s.preferences.motionPreference)
  const appIconTheme = useProjectsStore((s) => s.preferences.appIconTheme)
  const uiZoom = useProjectsStore((s) => s.preferences.uiZoom)
  const windowOpacity = useProjectsStore((s) => s.preferences.windowOpacity)
  const language = useProjectsStore((s) => s.preferences.language)
  const spawnConcurrency = useProjectsStore((s) => s.preferences.spawnConcurrency)
  const activeView = useUiStore((s) => s.activeView)
  const openModal = useUiStore((s) => s.openModal)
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
  const wslEnabled = useProjectsStore((s) => s.preferences.enabledFeatures.wsl)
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
  useAgentBrowserOffers(playwrightEnabled)
  useAgentHookBridge()
  useCodexSessionBridge()
  useOpenRouterUsage()
  useAgentsSidebarAutoOpen()
  useCliOpenRequests(hydrated)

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

  useEffect(() => {
    // Before hydration the preferences are defaults; keep the boot theme applied.
    if (!hydrated) return
    document.documentElement.dataset.theme = appliedTheme
    document.documentElement.dataset.visualStyle = visualStyle
    rememberBootAppearance({ theme: appliedTheme, visualStyle })
  }, [appliedTheme, hydrated, visualStyle])

  useEffect(() => {
    if (!hydrated) return
    void applyLegacyPluginMigrations()
  }, [hydrated])

  useEffect(() => {
    if (!hydrated) return
    void loadThemeIconBytes(appIconTheme)
      .then((bytes) => getCurrentWindow().setIcon(bytes))
      .catch((error) => {
        console.error('[app-icon] failed to apply window icon', error)
      })
  }, [appIconTheme, hydrated])

  useEffect(() => {
    document.documentElement.lang = intlLocale(language)
  }, [language])

  useEffect(() => {
    setMaxConcurrentSpawns(spawnConcurrency)
  }, [spawnConcurrency])
  useEffect(() => {
    if (!hydrated) return
    void setWslIntegrationEnabled(wslEnabled).catch(() => {})
  }, [hydrated, wslEnabled])

  useEffect(() => {
    if (!hydrated) return
    document.documentElement.dataset.zoom = String(uiZoom)
    void getCurrentWebview()
      .setZoom(uiZoom)
      .catch(() => {
        /* Browser tests may not expose the Tauri permission. */
      })
      .finally(() => {
        window.dispatchEvent(new CustomEvent('alethe:zoom-changed', { detail: { zoom: uiZoom } }))
      })
  }, [hydrated, uiZoom])

  useEffect(() => {
    if (!hydrated) return
    void setWindowOpacity(windowOpacity).catch(() => {
      /* Keep the window opaque where native opacity is unavailable. */
    })
  }, [hydrated, windowOpacity])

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

  useEffect(() => {
    if (!hydrated) return
    const { preferences, setPreferences } = useProjectsStore.getState()
    if (preferences.firstLaunchAt === null) {
      setPreferences({ firstLaunchAt: Date.now() })
    }
    if (preferences.accountCreated && preferences.onboardingDone) {
      useUiStore.getState().openModal_('welcome')
    }
    useUiStore.getState().setActiveView(preferences.alwaysStartOnHome ? 'home' : 'workspace')
  }, [hydrated])

  useEffect(() => {
    if (!hydrated) return
    return startActivityTracker()
  }, [hydrated])

  useEffect(
    () => () => {
      if (leftSidebarSaveTimerRef.current !== null)
        window.clearTimeout(leftSidebarSaveTimerRef.current)
      if (rightSidebarSaveTimerRef.current !== null)
        window.clearTimeout(rightSidebarSaveTimerRef.current)
    },
    [],
  )

  useEffect(() => {
    if (!hydrated) return
    let cancelled = false
    void checkForUpdate()
      .then((info) => {
        if (!cancelled) useUiStore.getState().setUpdateInfo(info)
      })
      .catch((error) => {
        console.error('[update] background check failed:', error)
      })
    return () => {
      cancelled = true
    }
  }, [hydrated])

  const storedRuleSets = useProjectsStore((state) => state.preferences.workerRuleSets)
  const rulesPublishTokenRef = useRef(0)

  // The core composes the block at delegation time, so it needs the person's list — and a fresh one
  // whenever they edit it, not only at startup. Two quick edits can otherwise resolve out of order
  // over IPC, so a monotonic token makes the last one win instead of whichever lands last.
  useEffect(() => {
    if (!hydrated) return
    const token = ++rulesPublishTokenRef.current
    const publish = async () => {
      // Ours are only needed when the person never customized; fetching them otherwise would be a
      // wasted round trip that also widens the window for an out-of-order write.
      const sets = storedRuleSets ?? (await orchestratorDefaultRuleSets())
      // A later edit already published: dropping this one is what keeps the newest list in the core.
      if (rulesPublishTokenRef.current !== token) return
      await orchestratorSetRuleSets(sets)
    }
    void publish().catch((error) =>
      console.error('[rules] could not publish the rule sets:', error),
    )
  }, [hydrated, storedRuleSets])

  useEffect(() => {
    if (!hydrated) return
    void getLastCrashReport()
      .then((report) => {
        if (!report) return
        const { session, orphans_reaped: orphansReaped } = report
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
      })
      .catch(() => {})
  }, [hydrated])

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
              <ProjectSidebar />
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
                <Suspense
                  fallback={<LoadingScreen reducedMotion={motionPreference === 'reduced'} />}
                >
                  {activeView === 'home' ? (
                    <HomeView />
                  ) : activeView === 'agentSandbox' && AGENT_SANDBOX_ENABLED ? (
                    <AgentSandbox />
                  ) : activeView === 'chat' ? (
                    <ChatView />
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
                  <RightSidebar />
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
      <ErrorBoundary label="modals">
        <NewProjectModal />
        <NewGroupModal />
        <EditGroupModal />
        <EditProjectModal />
        {openModal === 'newTerminal' ? <NewTerminalModal /> : null}
        <AddContentModal />
        <AddBrowserModal />
        <NewSubTabModal />
        {openModal === 'preferences' ? (
          <Suspense fallback={null}>
            <PreferencesModal />
          </Suspense>
        ) : null}
        {openModal === 'pluginMarketplace' ? (
          <Suspense fallback={null}>
            <PluginMarketplaceModal />
          </Suspense>
        ) : null}
        {openModal === 'profiles' ? <ProfilesModal /> : null}
        {openModal === 'sync' ? (
          <Suspense fallback={null}>
            <SyncModal />
          </Suspense>
        ) : null}
        {openModal === 'findJump' ? <FindJumpModal /> : null}
        <OnboardingModal />
        <WelcomeModal />
        {openModal === 'layoutDesigner' ? (
          <Suspense fallback={null}>
            <LayoutDesignerModal />
          </Suspense>
        ) : null}
        {openModal === 'suspendGroup' ? <SuspendGroupModal /> : null}
        <ProjectGridModal />
        <ResetCreditModal />
        {openModal === 'memoryAnalytics' ? (
          <Suspense fallback={null}>
            <MemoryAnalyticsModal />
          </Suspense>
        ) : null}
        <ThemePickerModal />
        <TopbarSettingsModal />
        <AiUsageModal />
        <UpdateModal />
        {openModal === 'whatsNew' ? (
          <Suspense fallback={null}>
            <WhatsNewModal />
          </Suspense>
        ) : null}
        {openModal === 'recentChats' ? <RecentChatsModal /> : null}
        {openModal === 'handoff' ? <HandoffModal /> : null}
        <McpManagerModal />
        <ContributedModals />
        <McpIntroModal />
        {openModal === 'remoteControl' ? (
          <Suspense fallback={null}>
            <RemoteControlModal />
          </Suspense>
        ) : null}
        {openModal === 'audit' ? (
          <Suspense fallback={null}>
            <AuditModal />
          </Suspense>
        ) : null}
        {openModal === 'fsBrowser' ? (
          <Suspense fallback={null}>
            <FsBrowserModal />
          </Suspense>
        ) : null}
      </ErrorBoundary>
      <InAppNotifications />
    </>
  )
}
