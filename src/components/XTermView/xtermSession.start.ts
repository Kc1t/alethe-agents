import {
  acquireAgentCompletionMonitor,
  armAgentSubmit,
} from '../../lib/agents/agentCompletionMonitor'
import { beginCodexInitialPrompt } from '../../lib/agents/agentPromptDelivery'
import { resolveAgentCliCommand } from '../../lib/agents/agentProviders'
import { onAgentHook } from '../../lib/events/agentHookEvents'
import { getLocale, translate } from '../../lib/i18n'
import { recordClaudeLaunch } from '../../lib/mcp/claudeMcpConfigs'
import { isOrchestratorShellPty } from '../../lib/orchestrator/orchestratorShells'
import { claudeSessionFromHook, shortSessionId } from '../../lib/sessions/claudeSessionTracking'
import {
  forgetCodexPaneInput,
  noteCodexPaneInput,
  onCodexSessionAdopted,
} from '../../lib/sessions/codexSessionTracking'
import { claimDiscoveredSession, registerSessionClaim } from '../../lib/sessions/sessionDiscovery'
import { startSessionDiscoveryPolling } from '../../lib/sessions/sessionDiscoveryPolling'
import { buildAgentLaunch } from '../../lib/sessions/sessionLaunch'
import { removeSession } from '../../lib/sessions/sessionResume'
import {
  attachPty,
  killPty,
  listenPtyExit,
  ptyExists,
  readGsdChildSession,
  recordAppEvent,
  setPtyVisible,
  snapshotAntigravitySessions,
  snapshotOpenCodeSessions,
  spawnPty,
} from '../../lib/tauri'
import {
  CommandNotFoundError,
  endLaunch,
  launchAttached,
  launchFailed,
  launchStarted,
  messageForSpawn,
} from '../../lib/terminals/agentLaunches'
import { acquireSpawnSlot, releaseSpawnSlot } from '../../lib/terminals/spawnQueue'
import { isShellAgentType } from '../../lib/types'
import { useProjectsStore } from '../../stores/projectsStore'
import { useTerminalsStore } from '../../stores/terminalsStore'
import { agentExitAction, agentExitNotice } from './agentExit'
import { noteLaunchFailure, noteUnavailableCwd, unavailableCwdOf } from './launchFailure'
import { resetTerminalModes } from './terminalModes'
import type { XtermAttach } from './xtermSession.attach'
import { RESUMABLE_AGENTS } from './xtermSession.constants'
import type { XtermSessionIdentity } from './xtermSession.identity'
import { sendInitialInput } from './xtermSession.initialInput'
import {
  prepareAgentLaunch,
  resolveAgentLauncher,
  resolveResumeId,
} from './xtermSession.launchPrep'
import type { XtermOutputQueue } from './xtermSession.output'
import type { XtermResize } from './xtermSession.resize'
import type { XtermStreamSync } from './xtermSession.sync'
import type { XtermSessionScope } from './xtermSession.types'

// Codex reports a resume conflict while it boots; after this long from its first output, stop looking.
const CODEX_RESUME_CONFLICT_WINDOW_MS = 15_000

export type XtermSessionStartDeps = XtermSessionIdentity &
  XtermAttach &
  Pick<XtermStreamSync, 'registerPtyStreamListeners'> &
  Pick<XtermOutputQueue, 'afterQueuedWrites' | 'queueTerminalWriteAndWait'> &
  Pick<XtermResize, 'scheduleResize'> & {
    memoryWaitListener: Promise<() => void>
    spawnQueueAbort: AbortController
  }

/** Attaches to the pane's live PTY, or resolves, spawns and wires up a new one. */
export function createXtermSessionStart(
  scope: XtermSessionScope,
  deps: XtermSessionStartDeps,
): () => Promise<void> {
  const {
    ptyId,
    command,
    cwd,
    runAsAdmin,
    initialInput,
    sessionId,
    readOnly,
    sessionPersistenceKey,
    ptyIdRef,
    spawnedAtRef,
    usedResumeRef,
    earlyExitRetriedRef,
    forceFreshRef,
    onSpawnedRef,
    onExitRef,
    onLaunchErrorRef,
    onAgentCompleteRef,
    setBootPhase,
    setMemoryWait,
    setCommandNotFound,
    setRetryKey,
  } = scope.params
  const { container, terminal, fitAddon, state, emitSessionId, isPanelVisibleRef } = scope
  const {
    memoryWaitListener,
    spawnQueueAbort,
    adoptSession,
    persistAttachedSession,
    recordSessionDrop,
    registerAgentInputFor,
    attachExistingPty,
    readVisibleScreenText,
    deliverCodexInitialPrompt,
    registerPtyStreamListeners,
    afterQueuedWrites,
    queueTerminalWriteAndWait,
    scheduleResize,
  } = deps
  let resumeErrorBuffer = ''

  async function start() {
    try {
      // Subscribe before either spawning or attaching. A SessionStart can arrive
      // before spawnPty resolves, and remounting a live PTY must restore tracking.
      if (command === 'claude' && !readOnly) {
        const off = await onAgentHook((payload) => {
          if (payload.plannerId !== state.attachedPtyId) return
          const reported = claudeSessionFromHook(payload)
          if (reported) adoptSession(reported)
        })
        if (state.disposed) {
          off()
          return
        }
        state.unlistenSessionHook = off
      }
      if (command === 'codex' && !readOnly) {
        state.unlistenSessionHook = onCodexSessionAdopted((adoptedPtyId, adoptedSessionId) => {
          if (adoptedPtyId === state.attachedPtyId) adoptSession(adoptedSessionId)
        })
      }
      // Skip zero-sized panes; the observer retries after layout settles.
      try {
        const rect = container?.getBoundingClientRect()
        if (rect && rect.width >= 50 && rect.height >= 30) fitAddon.fit()
      } catch {
        /* Resize observation will retry fitting after layout settles. */
      }
      setCommandNotFound(null)
      setBootPhase('preparing')
      setMemoryWait?.(null)
      await memoryWaitListener.catch(() => undefined)

      const existingRuntime = useTerminalsStore.getState().byPtyId[ptyId]
      if (
        (existingRuntime?.alive && !existingRuntime.parked) ||
        (await ptyExists(ptyId).catch(() => false))
      ) {
        await attachExistingPty(ptyId)
        launchAttached(sessionPersistenceKey)
        return
      }

      // Only the board starts an orchestrator shell. A view that outlived it, such as one left
      // open across an app restart, must not spawn an empty shell under its id.
      if (isOrchestratorShellPty(ptyId)) {
        terminal.write(`\r\n${translate(getLocale(), 'orchestrator.shell.viewGone')}\r\n`)
        setBootPhase('ready')
        return
      }

      const resolvedLauncher = await resolveAgentLauncher(scope)
      if (!resolvedLauncher) {
        launchFailed(sessionPersistenceKey, new CommandNotFoundError(command ?? 'shell'))
        return
      }
      const { launcherOverride, wslTarget } = resolvedLauncher

      const resolvedResume = await resolveResumeId(scope, recordSessionDrop)
      if (!resolvedResume) return
      const { resumeId, savedConversationId } = resolvedResume
      const preparedLaunch = await prepareAgentLaunch(scope, wslTarget)
      if (!preparedLaunch) return
      const {
        preparedRuntime,
        router9Args,
        router9KeyEnv,
        repoConfigArgs,
        launchEnv,
        mcpConfigPaths,
        hooksSettingsPath,
        claudeExtras,
      } = preparedLaunch

      const launch = command
        ? buildAgentLaunch(
            command,
            preparedRuntime.args,
            resumeId,
            undefined,
            mcpConfigPaths,
            hooksSettingsPath,
          )
        : { args: preparedRuntime.args, sessionId: undefined, createdSession: false }
      const launchArgs = [...launch.args, ...router9Args, ...repoConfigArgs]
      const spawnArgs = launchArgs.length > 0 ? launchArgs : undefined
      state.attachedSessionId = launch.sessionId
      if (command && command !== 'shell') {
        console.info(
          `[pty-launch] ${command} args=${JSON.stringify(spawnArgs ?? [])} resumeId=${resumeId ?? '—'} launcherOverride=${launcherOverride ?? '(auto/PATH)'}`,
        )
      }
      if (launch.sessionId && launch.sessionId !== sessionId) {
        emitSessionId?.(launch.sessionId)
      }
      if (command && cwd) {
        registerSessionClaim(command, cwd, launch.sessionId, sessionPersistenceKey)
      }
      if (command && RESUMABLE_AGENTS.includes(command)) {
        const source = !resumeId ? 'none' : resumeId === savedConversationId ? 'saved' : 'tab'
        void recordAppEvent(
          'session.resume',
          `agent=${command} mode=${resumeId ? 'resume' : 'fresh'} source=${source} id=${shortSessionId(launch.sessionId)}`,
        )
      }

      // Claude reports identity through its hooks and Codex through the session watcher.
      // Shared-directory timestamps cannot tell which pane created or resumed a conversation.
      const discoveredSessionsBeforePromise =
        cwd && !launch.sessionId
          ? command === 'antigravity'
            ? snapshotAntigravitySessions(cwd).catch(() => [])
            : command === 'opencode'
              ? snapshotOpenCodeSessions(cwd).catch(() => [])
              : null
          : null

      // Too many parallel PTY spawns can stall the app.
      setBootPhase('queued')
      const acquiredSpawnSlot = await acquireSpawnSlot(spawnQueueAbort.signal)
      if (!acquiredSpawnSlot) return
      if (state.disposed) {
        releaseSpawnSlot()
        return
      }
      setBootPhase('spawning')
      // A pty that is still alive is reattached, not relaunched: its process keeps whatever it
      // was launched with, so only a real launch is recorded.
      const launchesClaude = claudeExtras ? !(await ptyExists(ptyId).catch(() => true)) : false
      const firstMessage = messageForSpawn(sessionPersistenceKey)
      let response: Awaited<ReturnType<typeof spawnPty>>
      try {
        response = await spawnPty({
          cols: terminal.cols,
          rows: terminal.rows,
          id: ptyId,
          command: command ? resolveAgentCliCommand(command) : undefined,
          cwd: cwd ?? undefined,
          extraArgs: spawnArgs,
          runAsAdmin: !command && runAsAdmin,
          launcherOverride,
          env: launchEnv,
          router9KeyEnv: router9KeyEnv.length > 0 ? router9KeyEnv : undefined,
          firstMessage,
          trustedFolders: useProjectsStore.getState().preferences.orchestration.trustedFolders,
        })
      } finally {
        releaseSpawnSlot()
      }
      launchStarted(sessionPersistenceKey)
      console.info(`[pty-launch] ${command ?? 'shell'} spawn OK id=${response.id}`)
      if (claudeExtras && launchesClaude) recordClaudeLaunch(response.id, claudeExtras.orchestrator)
      spawnedAtRef.current = Date.now()
      usedResumeRef.current = Boolean(resumeId)
      if (state.disposed) return
      setBootPhase('attaching')
      state.attachedPtyId = response.id
      ptyIdRef.current = response.id
      if (command === 'codex') forgetCodexPaneInput(response.id)
      useTerminalsStore.getState().registerPty(response.id)
      registerAgentInputFor(response.id)
      onSpawnedRef.current?.(response.id)

      // Apply visibility before the first output batch.

      void setPtyVisible(response.id, isPanelVisibleRef.current).catch(() => {})
      if (command && cwd && state.attachedSessionId) {
        // Owned by the tab as well as the PTY: the PTY id changes on every
        // respawn, and a claim only reachable through a dead PTY id would make
        // the tab treat its own conversation as taken and start a fresh one.
        registerSessionClaim(command, cwd, state.attachedSessionId, sessionPersistenceKey)
        registerSessionClaim(command, cwd, state.attachedSessionId, response.id)
      }

      if (command && !isShellAgentType(command)) {
        state.completionMonitor = acquireAgentCompletionMonitor({
          ptyId: response.id,
          agent: command,
          label: command,
          cwd,
          onStatusChange: (status) => useTerminalsStore.getState().setStatus(response.id, status),
          onComplete: () => onAgentCompleteRef.current?.(),
        })
        if (firstMessage) {
          armAgentSubmit(response.id, firstMessage)
          if (command === 'codex') noteCodexPaneInput(response.id)
        }
      }

      // Preserve the latest identity, including hooks received during spawn.
      if (command && RESUMABLE_AGENTS.includes(command)) {
        persistAttachedSession()

        if (
          (command === 'antigravity' || command === 'opencode') &&
          cwd &&
          discoveredSessionsBeforePromise
        ) {
          const beforePromise = discoveredSessionsBeforePromise.then((sessions) => {
            const before = new Set(sessions.map((s) => s.id))
            if (launch.sessionId) before.add(launch.sessionId)
            return before
          })
          // Each scan runs the agent's CLI: bounded, paused while the pane is hidden, and woken
          // again by a submitted prompt (see onData), which is what creates the conversation.
          state.sessionDiscovery = startSessionDiscoveryPolling({
            isActive: () => isPanelVisibleRef.current && document.visibilityState !== 'hidden',
            check: async () => {
              if (state.disposed) return true
              const before = await beforePromise
              const sessions =
                command === 'antigravity'
                  ? await snapshotAntigravitySessions(cwd).catch(() => [])
                  : await snapshotOpenCodeSessions(cwd).catch(() => [])

              // Same filtering as the resume block above.
              let filteredSessions = sessions
              if (command === 'opencode') {
                const gsdChildId = await readGsdChildSession(cwd).catch(() => null)
                if (gsdChildId) filteredSessions = sessions.filter((s) => s.id !== gsdChildId)
              }

              if (state.disposed) return true
              const newSession = claimDiscoveredSession(
                command,
                cwd,
                before,
                filteredSessions,
                sessionPersistenceKey,
              )
              if (!newSession) return false
              adoptSession(newSession.id)
              return true
            },
          })
        }
      }

      let resumeConflictHandled = false
      const handleResumeConflict = () => {
        resumeConflictHandled = true
        earlyExitRetriedRef.current = true
        forceFreshRef.current = true
        recordSessionDrop('resume_conflict', state.attachedSessionId)
        removeSession(sessionPersistenceKey)
        emitSessionId?.(undefined)
        terminal.write(
          '\r\n\x1b[33m[alethe] Codex session is busy — opening a fresh session…\x1b[0m\r\n',
        )
        void killPty(response.id).catch(() => {})
        setRetryKey((value) => value + 1)
      }

      // Codex writes the bootstrap error and exits before the stream listeners below
      // exist, so a hidden pane would never see it: it does not read the replay, and by
      // the time it is shown the process is long gone. `attach_pty` only reads the
      // scrollback, so asking for it early costs nothing and consumes nothing.
      if (command === 'codex' && usedResumeRef.current && !isPanelVisibleRef.current) {
        const early = await attachPty(response.id).catch(() => '')
        if (state.disposed) return
        if (early && /already has an active writer|thread\/resume failed/i.test(early)) {
          handleResumeConflict()
          return
        }
      }

      // Inspect the initial replay before registering live stream listeners.
      if (isPanelVisibleRef.current) {
        const replay = await attachPty(response.id)
        if (state.disposed) return
        if (
          replay &&
          command === 'codex' &&
          usedResumeRef.current &&
          /already has an active writer|thread\/resume failed/i.test(replay)
        ) {
          handleResumeConflict()
          return
        }
        if (replay) await queueTerminalWriteAndWait(replay)
        if (state.disposed) return
      }

      let resumeCheckUntil: number | null = null
      const inspectResumeConflict = (chunk: string) => {
        if (command !== 'codex' || !usedResumeRef.current || resumeConflictHandled) return
        resumeCheckUntil ??= Date.now() + CODEX_RESUME_CONFLICT_WINDOW_MS
        if (Date.now() > resumeCheckUntil) {
          resumeErrorBuffer = '' // Booted cleanly: stop scanning every chunk.
          return
        }
        // Chunks can split the error, so match a bounded rolling buffer.
        resumeErrorBuffer = `${resumeErrorBuffer}${chunk}`.slice(-8192)
        if (/already has an active writer|thread\/resume failed/i.test(resumeErrorBuffer)) {
          handleResumeConflict()
        }
      }
      if (!(await registerPtyStreamListeners(response.id, inspectResumeConflict))) return

      const exitUnlisten = await listenPtyExit(response.id, (payload) => {
        if (state.disposed) return
        console.info(
          `[pty-launch] ${command ?? 'shell'} EXIT id=${response.id} code=${payload.code ?? '—'} reason=${payload.reason ?? '—'}`,
        )
        if (payload.reason === 'shutdown') return
        if (payload.reason === 'restarted') {
          useTerminalsStore.getState().markExited(response.id)
          return
        }
        if (payload.reason === 'suspended') {
          useTerminalsStore.getState().markSuspended(response.id)
          state.completionMonitor?.dispose()
          state.completionMonitor = null
          return
        }
        const elapsed = Date.now() - spawnedAtRef.current
        // A missing CLI keeps the saved conversation (see agentExit): restarting resumes it.
        const action = agentExitAction({
          command,
          resumable: command ? RESUMABLE_AGENTS.includes(command) : false,
          elapsedMs: elapsed,
          usedResume: usedResumeRef.current,
          alreadyRetried: earlyExitRetriedRef.current,
          launcherResolved: response.launcherResolved,
          code: payload.code,
        })
        if (action !== 'exited') {
          console.warn(`[pty-launch] ${command} exited after ${elapsed}ms → ${action}`)
        }
        const notice = agentExitNotice(action, command ?? 'shell', payload.code, getLocale())
        if (action === 'retryFresh') {
          earlyExitRetriedRef.current = true
          forceFreshRef.current = true
          useTerminalsStore.getState().markExited(response.id)
          state.completionMonitor?.dispose()
          state.completionMonitor = null
          recordSessionDrop('early_exit', state.attachedSessionId)
          removeSession(sessionPersistenceKey)
          emitSessionId?.(undefined)
          if (notice) terminal.write(notice)
          setRetryKey((v) => v + 1)
          return
        }
        if (notice) terminal.write(notice)
        useTerminalsStore.getState().markExited(response.id)
        afterQueuedWrites(() => {
          // Checked once the output is in: a restart may have revived the pane meanwhile.
          if (useTerminalsStore.getState().byPtyId[response.id]?.alive === false) {
            resetTerminalModes(terminal)
          }
        })
        state.completionMonitor?.dispose()
        state.completionMonitor = null

        if (action !== 'cliMissing') removeSession(sessionPersistenceKey)
        onExitRef.current?.(payload.code)
      })
      if (state.disposed) {
        exitUnlisten()
        return
      }
      state.unlistenExit = exitUnlisten

      const prompt = initialInput?.trim()
      if (prompt && command === 'codex' && !readOnly) beginCodexInitialPrompt(response.id)
      if (prompt) {
        state.initialInputInFlight = true
        void sendInitialInput(
          scope,
          { readVisibleScreenText, deliverCodexInitialPrompt },
          response,
          prompt,
        ).finally(() => {
          state.initialInputInFlight = false
          if (!state.disposed) endLaunch(sessionPersistenceKey)
        })
      } else {
        endLaunch(sessionPersistenceKey)
      }

      scheduleResize()
      if (!state.disposed) {
        setMemoryWait?.(null)
        setBootPhase('ready')
      }
    } catch (err) {
      const missingCwd = unavailableCwdOf(err)
      const failureText =
        missingCwd === null
          ? noteLaunchFailure(command, err)
          : noteUnavailableCwd(command, missingCwd)
      launchFailed(sessionPersistenceKey, err)
      onLaunchErrorRef.current?.(err)
      if (!state.disposed) terminal.writeln(failureText)
      if (!state.disposed) {
        setMemoryWait?.(null)
        setBootPhase('ready')
      }
    }
  }
  return start
}
