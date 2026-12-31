import { listen } from '@tauri-apps/api/event'
import { FitAddon } from '@xterm/addon-fit'
import { SearchAddon } from '@xterm/addon-search'
import { Unicode11Addon } from '@xterm/addon-unicode11'
import { Terminal } from '@xterm/xterm'
import { useEffect, useRef } from 'react'

import { isWindows } from '../../lib/platform/platform'
import { ptyLastIoAt } from '../../lib/pty/ptyIoClock'
import { usePtyPanelOnScreen, usePtyPanelVisible } from '../../lib/pty/ptyVisibility'
import { peekSession, savedConversationIdFor } from '../../lib/sessions/sessionResume'
import { setPtyVisible } from '../../lib/tauri'
import { isShellAgentType } from '../../lib/types'
import { useProjectsStore } from '../../stores/projectsStore'
import { mirrorTerminalBackground } from './terminalBackground'
import { keepTerminalTextareaClean } from './terminalComposition'
import { resolveTerminalFontFamily, TERMINAL_FONT_SIZE } from './terminalFont'
import { guardHorizontalScroll } from './terminalHorizontalScroll'
import { getTerminalScrollbackRows } from './terminalInput'
import { detectTerminalLinks, getLogicalTerminalLine, makeXtermLink } from './terminalLinks'
import { createTerminalWebglRenderer, type TerminalWebglRenderer } from './terminalWebgl'
import { attachWelcomeScene, isSampleShell } from './welcomeScene'
import { createXtermAttach } from './xtermSession.attach'
import { createXtermSessionIdentity } from './xtermSession.identity'
import { createXtermInput, listenXtermData } from './xtermSession.input'
import { createXtermOutputQueue } from './xtermSession.output'
import { createXtermResize } from './xtermSession.resize'
import { createXtermSessionStart } from './xtermSession.start'
import { createXtermStreamSync } from './xtermSession.sync'
import type {
  UseXtermSessionParams,
  XtermPanelSync,
  XtermSessionScope,
  XtermSessionState,
} from './xtermSession.types'
import { getMinimumContrastRatio, getXtermTheme } from './xtermThemes'

const PANEL_RESYNC_DEBOUNCE_MS = 80

export function useXtermSession(params: UseXtermSessionParams): void {
  const {
    ptyId,
    command,
    cwd,
    sessionId,
    trustSessionId,
    readOnly,
    terminalTheme,
    sessionPersistenceKey,
    retryKey,
    containerRef,
    terminalRef,
    ptyIdRef,
    linkActionsRef,
    onSessionIdRef,
    setMemoryWait,
    setLinkActions,
    showLinkActionsMenu,
  } = params

  const isPanelVisible = usePtyPanelVisible(ptyId)
  const isPanelVisibleRef = useRef(isPanelVisible)
  const wasPanelVisibleRef = useRef(isPanelVisible)
  // A kept-alive pane streams but is not seen, so it holds no WebGL slot.
  const isPanelOnScreen = usePtyPanelOnScreen(ptyId)
  const isPanelOnScreenRef = useRef(isPanelOnScreen)

  const isFirstVisibilityRunRef = useRef(true)
  /** PTY I/O time captured when the panel went hidden; null until it has been hidden once. */
  const lastIoWhenHiddenRef = useRef<number | null>(null)

  const panelSyncRef = useRef<XtermPanelSync | null>(null)
  const webglRendererRef = useRef<TerminalWebglRenderer | null>(null)

  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    if (import.meta.env.DEV) {
      console.debug('[Alethe][xterm] mount', {
        sessionPersistenceKey,
        retryKey,
        ptyId: ptyIdRef.current,
      })
    }

    // Keep lifecycle callbacks bound to this XTermView instance. The parent updates the refs on
    // every render, but a late async launch result must never write a session into a different tab
    // after the active tab has changed.
    const emitSessionId = onSessionIdRef.current
    const spawnQueueAbort = new AbortController()
    let unlistenMemoryWait: (() => void) | null = null
    const savedAttachedSessionId = savedConversationIdFor(
      peekSession(sessionPersistenceKey),
      command,
      cwd,
    )
    const state: XtermSessionState = {
      disposed: false,
      sessionDiscovery: null,
      unlistenData: null,
      unlistenActivity: null,
      unlistenExit: null,
      unlistenDragDrop: null,
      unlistenSessionHook: null,
      attachedSessionId: trustSessionId
        ? (sessionId ?? savedAttachedSessionId)
        : (savedAttachedSessionId ?? sessionId),
      attachedPtyId: ptyId,
      resizeTimer: null,
      pendingWrites: [],
      pendingWriteLength: 0,
      pendingWriteDrainResolvers: [],
      completionMonitor: null,
      unregisterAgentInput: null,
      queuedInput: '',
      inputWriteChain: Promise.resolve(),
      // True while `sendInitialInput` is typing/confirming/sending Enter for
      // the initial prompt (see `start()` below). Confirmed live: ANY write
      // failure during that window triggered the automatic recovery below
      // (`flushInput`), which restarts the PTY — and restarting right in the
      // middle of delivering the initial prompt kills the just-born process
      // and loses the session it had just started.
      initialInputInFlight: false,
    }
    const memoryWaitListener = listen<{
      available_mb: number
      waited_ms: number
      threshold_mb: number
    }>(`pty://spawn-wait/${ptyId}`, (event) => {
      setMemoryWait?.({
        availableMb: event.payload.available_mb,
        waitedMs: event.payload.waited_ms,
        thresholdMb: event.payload.threshold_mb,
      })
    })
    void memoryWaitListener.then((off) => {
      if (state.disposed) off()
      else unlistenMemoryWait = off
    })
    let linkProviderDisposable: { dispose: () => void } | null = null
    let linkScrollDisposable: { dispose: () => void } | null = null

    const preferences = useProjectsStore.getState().preferences
    const resourcePolicy = preferences.resourcePolicy
    const terminal = new Terminal({
      cursorBlink: !readOnly,

      disableStdin: Boolean(readOnly),
      convertEol: false,
      allowProposedApi: true,
      scrollback: getTerminalScrollbackRows({
        agent: command != null && !isShellAgentType(command),
        memoryBudgetMb: resourcePolicy.memoryBudgetMb,
      }),

      // Match the Windows ConPTY backend when configuring terminal repaint behavior.

      ...(isWindows() ? { windowsPty: { backend: 'conpty' as const, buildNumber: 22000 } } : {}),
      fontFamily: resolveTerminalFontFamily(preferences.terminalFontFamily),
      fontSize: TERMINAL_FONT_SIZE,
      theme: getXtermTheme(terminalTheme),
      minimumContrastRatio: getMinimumContrastRatio(terminalTheme),
      // OSC 8 links bypass the link provider; xterm's default confirm()/window.open is a no-op in the webview.
      linkHandler: {
        activate: (event, uri) =>
          showLinkActionsMenu(event, {
            text: uri,
            target: uri,
            index: 0,
            displayLength: uri.length,
            kind: 'url',
          }),
      },
    })
    const fitAddon = new FitAddon()
    const searchAddon = new SearchAddon()
    terminal.loadAddon(fitAddon)
    terminal.loadAddon(searchAddon)

    terminal.loadAddon(new Unicode11Addon())
    terminal.unicode.activeVersion = '11'
    terminal.open(container)
    const releaseBackground = mirrorTerminalBackground(container)
    const webglRenderer = createTerminalWebglRenderer(terminal)
    webglRenderer.setActive(isPanelOnScreenRef.current)
    webglRendererRef.current = webglRenderer
    const releaseTextareaClean = terminal.textarea
      ? keepTerminalTextareaClean(terminal.textarea)
      : () => {}
    terminalRef.current = terminal
    const horizontalScroll = guardHorizontalScroll(container)
    linkProviderDisposable = terminal.registerLinkProvider({
      provideLinks: (bufferLineNumber, callback) => {
        const logicalLine = getLogicalTerminalLine(terminal.buffer.active, bufferLineNumber)
        if (!logicalLine?.text) {
          callback(undefined)
          return
        }
        const links = detectTerminalLinks(logicalLine.text).map((link) =>
          makeXtermLink(logicalLine.startLine, terminal.cols, link, {
            openMenu: showLinkActionsMenu,
          }),
        )
        callback(links.length > 0 ? links : undefined)
      },
    })

    linkScrollDisposable = terminal.onScroll(() => {
      if (linkActionsRef.current) setLinkActions(null)
    })

    const welcomeScene =
      cwd && isSampleShell(command, cwd) ? attachWelcomeScene(terminal, cwd) : null

    terminal.focus()

    const scope: XtermSessionScope = {
      params,
      container,
      terminal,
      fitAddon,
      horizontalScroll,
      state,
      emitSessionId,
      isPanelVisibleRef,
      isPanelOnScreenRef,
    }
    const identity = createXtermSessionIdentity(scope)
    const output = createXtermOutputQueue(scope)
    const { outputRegistration } = output
    const {
      onWheel,
      focusTerminal,
      rememberTerminalFocus,
      rememberPointerFocusIntent,
      forgetTerminalFocus,
      restoreLastTerminalFocus,
      releasePasteCapture,
      onContextMenu,
      queueInput,
    } = createXtermInput(scope)
    const { scheduleResize, onResizeRequest, ro, onZoomChanged, onFontChanged, initialFitTimer } =
      createXtermResize(scope)
    const sync = createXtermStreamSync(scope, output)
    const { paneRelease, panelSync } = sync
    panelSyncRef.current = panelSync
    const attach = createXtermAttach(scope, {
      registerAgentInputFor: identity.registerAgentInputFor,
      registerPtyStreamListeners: sync.registerPtyStreamListeners,
      afterQueuedWrites: output.afterQueuedWrites,
      scheduleResize,
    })
    listenXtermData(scope, { queueInput, scheduleResize })
    const start = createXtermSessionStart(scope, {
      ...identity,
      ...attach,
      registerPtyStreamListeners: sync.registerPtyStreamListeners,
      afterQueuedWrites: output.afterQueuedWrites,
      queueTerminalWriteAndWait: output.queueTerminalWriteAndWait,
      scheduleResize,
      memoryWaitListener,
      spawnQueueAbort,
    })
    void start()

    return () => {
      if (import.meta.env.DEV) {
        console.debug('[Alethe][xterm] unmount', {
          sessionPersistenceKey,
          retryKey,
          ptyId: ptyIdRef.current,
        })
      }
      state.disposed = true
      state.sessionDiscovery?.stop()
      state.sessionDiscovery = null
      state.unregisterAgentInput?.()
      state.unregisterAgentInput = null
      spawnQueueAbort.abort()
      container.removeEventListener('wheel', onWheel, true)
      container.removeEventListener('pointerdown', focusTerminal, true)
      container.removeEventListener('click', focusTerminal)
      releasePasteCapture()
      releaseTextareaClean()
      releaseBackground()
      container.removeEventListener('focusin', rememberTerminalFocus)
      container.removeEventListener('focusout', forgetTerminalFocus)
      document.removeEventListener('pointerdown', rememberPointerFocusIntent, true)
      window.removeEventListener('focus', restoreLastTerminalFocus)
      document.removeEventListener('visibilitychange', restoreLastTerminalFocus)
      container.removeEventListener('contextmenu', onContextMenu)
      window.removeEventListener('alethe:zoom-changed', onZoomChanged)
      window.removeEventListener('alethe:terminal-font-changed', onFontChanged)
      window.removeEventListener('alethe:terminal-resize-request', onResizeRequest)
      ro.disconnect()
      horizontalScroll.dispose()
      paneRelease.dispose()
      if (state.resizeTimer !== null) window.clearTimeout(state.resizeTimer)
      outputRegistration.dispose()
      state.pendingWrites = []
      state.pendingWriteLength = 0
      state.pendingWriteDrainResolvers = []
      state.queuedInput = ''
      window.clearTimeout(initialFitTimer)
      state.unlistenData?.()
      state.unlistenActivity?.()
      state.unlistenExit?.()
      state.unlistenDragDrop?.()
      state.unlistenSessionHook?.()
      unlistenMemoryWait?.()
      linkProviderDisposable?.dispose()
      linkScrollDisposable?.dispose()
      welcomeScene?.dispose()
      state.completionMonitor?.dispose()
      state.completionMonitor = null
      setLinkActions(null)
      if (terminalRef.current === terminal) terminalRef.current = null
      ptyIdRef.current = null
      if (panelSyncRef.current === panelSync) panelSyncRef.current = null
      if (webglRendererRef.current === webglRenderer) webglRendererRef.current = null
      webglRenderer.dispose()
      terminal.dispose()
    }

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionPersistenceKey, retryKey])

  useEffect(() => {
    isPanelOnScreenRef.current = isPanelOnScreen
    webglRendererRef.current?.setActive(isPanelOnScreen)
  }, [isPanelOnScreen])

  useEffect(() => {
    isPanelVisibleRef.current = isPanelVisible
    const wasVisible = wasPanelVisibleRef.current
    wasPanelVisibleRef.current = isPanelVisible

    if (isFirstVisibilityRunRef.current) {
      isFirstVisibilityRunRef.current = false
      return
    }

    let cancelled = false
    let resyncTimer: number | null = null

    // While hidden the PTY still reports activity, so its I/O clock tells us whether anything was
    // produced. If nothing was, the buffer on screen is already correct and resyncing would only
    // clear the terminal and rewrite identical bytes — a visible flash for no reason.
    const ioAtNow = () => ptyLastIoAt(ptyId) ?? 0
    if (!isPanelVisible) lastIoWhenHiddenRef.current = ioAtNow()

    const panelSync = panelSyncRef.current
    if (!isPanelVisible) panelSync?.hidden()
    if (isPanelVisible && !wasVisible && panelSync) {
      void panelSync.catchUp().then((caughtUp) => {
        if (caughtUp || cancelled) return
        if (lastIoWhenHiddenRef.current !== null && ioAtNow() === lastIoWhenHiddenRef.current)
          return
        resyncTimer = window.setTimeout(() => {
          if (!cancelled) void panelSync.resync()
        }, PANEL_RESYNC_DEBOUNCE_MS)
      })
    } else {
      void setPtyVisible(ptyId, isPanelVisible)
        .catch(() => false)
        .then((applied) => {
          if (!applied && isPanelVisible) {
            console.warn(
              `[pty-visibility] ${ptyId} was not registered when the panel became visible; ` +
                'the resource sampler will reconcile it',
            )
          }
        })
    }

    return () => {
      cancelled = true
      if (resyncTimer !== null) window.clearTimeout(resyncTimer)
    }
  }, [ptyId, isPanelVisible])
}
