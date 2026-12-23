import { cliPathMatchesAgent } from '../../lib/agents/agentCliPath'
import { resolveAgentCliCommand, resolveCustomAgentArgs } from '../../lib/agents/agentProviders'
import {
  type PreparedRuntimeLaunch,
  preparePtyRuntimeLaunch,
} from '../../lib/agents/agentRuntimeAdapter'
import { getLocale, translate } from '../../lib/i18n'
import { antigravityPlannerArgs } from '../../lib/mcp/antigravityPlanner'
import type { ClaudeLaunchExtras } from '../../lib/mcp/claudeMcpConfigs'
import { claudeLaunchExtras } from '../../lib/mcp/claudeMcpConfigs'
import { wslTargetFor, type WslUncPath } from '../../lib/platform/wsl'
import { ptyLaunchTarget } from '../../lib/pty/ptyLaunchTarget'
import { router9ArgsFor, router9EnvFor, router9KeyEnvFor } from '../../lib/router9'
import { shortSessionId } from '../../lib/sessions/claudeSessionTracking'
import {
  claimMostRecentSession,
  isSessionClaimed,
  registerSessionClaim,
} from '../../lib/sessions/sessionDiscovery'
import { firstUnclaimedSession } from '../../lib/sessions/sessionLineage'
import {
  peekSession,
  removeSession,
  savedConversationIdFor,
} from '../../lib/sessions/sessionResume'
import {
  antigravitySessionExists,
  cachedCliLauncher,
  claudeSessionExists,
  createCursorChat,
  findWslCli,
  gsdOpenCodePluginWrite,
  readGsdChildSession,
  recordAppEvent,
  snapshotCodexSessions,
  snapshotOpenCodeSessions,
} from '../../lib/tauri'
import { isShellAgentType } from '../../lib/types'
import { useProjectsStore } from '../../stores/projectsStore'
import { useTerminalsStore } from '../../stores/terminalsStore'
import { useUiStore } from '../../stores/uiStore'
import { writeRepoAgentConfigs } from './repoAgentConfigs'
import { RESUMABLE_AGENTS, SESSION_FALLBACK_EVENT } from './xtermSession.constants'
import type { XtermSessionIdentity } from './xtermSession.identity'
import type { XtermSessionScope } from './xtermSession.types'

let aiMemoryMissingWarned = false

/** Warns once per session that AI memory is on but its CLI is not installed. */
function warnAiMemoryMissing(): void {
  if (aiMemoryMissingWarned) return
  aiMemoryMissingWarned = true
  useUiStore.getState().pushToast({
    title: translate(getLocale(), 'aiMemory.notInstalledTitle'),
    body: translate(getLocale(), 'aiMemory.notInstalledBody'),
  })
}

export type ResolvedAgentLauncher = {
  launcherOverride: string | undefined
  wslTarget: WslUncPath | null
}

/** Finds the CLI to launch, or shows the not-found overlay and returns null. */
export async function resolveAgentLauncher(
  scope: XtermSessionScope,
): Promise<ResolvedAgentLauncher | null> {
  const { ptyId, command, cwd, cliPathOverride, setCommandNotFound } = scope.params
  let launcherOverride: string | undefined
  const wslTarget = wslTargetFor(cwd, useProjectsStore.getState().preferences.enabledFeatures.wsl)
  // A plain WSL tab is a shell there too: the backend opens the distro's login shell.
  if (command && !isShellAgentType(command) && wslTarget) {
    const auto = await findWslCli(wslTarget.distro, resolveAgentCliCommand(command) ?? command)
    console.info(
      `[pty-launch] ${command} findWslCli(${wslTarget.distro}) → ${auto ?? 'null (NOT FOUND)'}`,
    )
    if (!auto) {
      console.warn(
        `[pty-launch] ${command} unresolved — showing the not-found overlay and staying offline`,
      )
      setCommandNotFound(command)
      useTerminalsStore.getState().setStatus(ptyId, 'offline')
      return null
    }
  } else if (command && command !== 'shell') {
    if (cliPathOverride) {
      if (cliPathMatchesAgent(command, cliPathOverride)) {
        launcherOverride = cliPathOverride
        console.info(`[pty-launch] ${command} using override: ${cliPathOverride}`)
      } else {
        useProjectsStore.getState().setCliPath(command, null)
        useUiStore.getState().pushToast({
          title: translate(getLocale(), 'prefs.cliPathMismatch'),
          body: translate(getLocale(), 'prefs.cliPathMismatchBody', {
            agent: command,
            command: resolveAgentCliCommand(command) ?? command,
          }),
        })
      }
    }
    if (!launcherOverride) {
      const auto = await cachedCliLauncher(resolveAgentCliCommand(command) ?? command)
      console.info(`[pty-launch] ${command} cachedCliLauncher → ${auto ?? 'null (NOT FOUND)'}`)
      if (!auto) {
        console.warn(
          `[pty-launch] ${command} unresolved — showing the not-found overlay and staying offline`,
        )
        setCommandNotFound(command)
        useTerminalsStore.getState().setStatus(ptyId, 'offline')
        return null
      }
    }
  } else {
    launcherOverride = ptyLaunchTarget(command).launcherOverride
    if (launcherOverride) {
      console.info(`[pty-launch] shell using override: ${launcherOverride}`)
    }
  }
  return { launcherOverride, wslTarget }
}

export type ResolvedResumeId = {
  resumeId: string | undefined
  savedConversationId: string | undefined
}

/** Picks the conversation to resume, dropping one that is claimed or gone; null when unmounted. */
export async function resolveResumeId(
  scope: XtermSessionScope,
  recordSessionDrop: XtermSessionIdentity['recordSessionDrop'],
): Promise<ResolvedResumeId | null> {
  const {
    command,
    cwd,
    sessionId,
    trustSessionId,
    sessionPersistenceKey,
    forceFreshRef,
    previousSessionIdsRef,
  } = scope.params
  const { state, emitSessionId } = scope
  const savedSession =
    command && RESUMABLE_AGENTS.includes(command) ? peekSession(sessionPersistenceKey) : null
  const savedConversationId = savedConversationIdFor(savedSession, command, cwd)
  // The synchronous session record may be newer than projects.json after closing.
  let resumeId = trustSessionId
    ? (sessionId ?? savedConversationId)
    : (savedConversationId ?? sessionId)
  // Retry an unavailable resumed conversation with a fresh session.

  if (forceFreshRef.current) {
    console.warn(`[pty-launch] ${command} reopening without resume (early-exit fallback)`)
    resumeId = undefined
  }
  if (
    resumeId &&
    cwd &&
    command &&
    isSessionClaimed(command, cwd, resumeId, sessionPersistenceKey)
  ) {
    recordSessionDrop('claimed', resumeId)
    // Another pane holds this chat (e.g. after /resume): reopen this tab's own previous chat.
    const claimedCwd = cwd
    const claimedCommand = command
    const fallbackId = firstUnclaimedSession(previousSessionIdsRef.current, (id) =>
      isSessionClaimed(claimedCommand, claimedCwd, id, sessionPersistenceKey),
    )
    console.warn(
      `[pty-launch] ${command} session ${resumeId} is already claimed; ${fallbackId ? `resuming previous ${fallbackId}` : 'starting a fresh writer'}`,
    )
    if (fallbackId) {
      void recordAppEvent(
        SESSION_FALLBACK_EVENT,
        `agent=${command} from=${shortSessionId(resumeId)} to=${shortSessionId(fallbackId)}`,
      )
    } else {
      removeSession(sessionPersistenceKey)
    }
    resumeId = fallbackId
    emitSessionId?.(fallbackId)
  }
  // Reserve the resume ID before creating the PTY. Without this early
  // claim, two panes can pass the check above at the same time and both
  // launch `codex resume`, which makes Codex reject one writer.
  if (resumeId && cwd && command) {
    registerSessionClaim(command, cwd, resumeId, sessionPersistenceKey)
  }

  // Trusted session IDs can precede their transcript appearing in a snapshot.
  if (
    !trustSessionId &&
    (command === 'claude' ||
      command === 'codex' ||
      command === 'antigravity' ||
      command === 'opencode') &&
    resumeId &&
    cwd
  ) {
    try {
      const knownId = resumeId
      const listed =
        command === 'claude'
          ? await claudeSessionExists(cwd, knownId)
          : command === 'antigravity'
            ? await antigravitySessionExists(cwd, knownId)
            : (command === 'codex'
                ? await snapshotCodexSessions(cwd)
                : await snapshotOpenCodeSessions(cwd)
              ).some((session) => session.id === knownId)

      if (!listed && command !== 'opencode') {
        console.warn(`[pty-launch] ${command} ignoring orphaned session ${resumeId}`)
        recordSessionDrop('orphaned', resumeId)
        resumeId = undefined
        removeSession(sessionPersistenceKey)
        emitSessionId?.(undefined)
      }
    } catch {
      /* A failed snapshot must not discard a known conversation. */
    }
    if (state.disposed) return null
  }

  // Cursor keeps its chats in an opaque store, so there is nothing to scan for afterwards:
  // the pane asks the CLI for a chat up front and holds that ID for every later relaunch.
  if (command === 'cursor' && !resumeId && cwd) {
    resumeId = (await createCursorChat(cwd).catch(() => undefined)) || undefined
    if (state.disposed) return null
  }

  if (command === 'opencode' && !resumeId && cwd && !forceFreshRef.current) {
    try {
      const sessions = await snapshotOpenCodeSessions(cwd)

      // Exclude the GSD child session from parent-session discovery.

      const gsdChildId = await readGsdChildSession(cwd).catch(() => null)
      const candidates = gsdChildId ? sessions.filter((s) => s.id !== gsdChildId) : sessions
      const claimed = claimMostRecentSession('opencode', cwd, candidates)
      if (claimed) resumeId = claimed.id
    } catch {
      /* Discovery is optional when no previous OpenCode session is available. */
    }
    if (state.disposed) return null
  }
  return { resumeId, savedConversationId }
}

export type PreparedAgentLaunch = {
  preparedRuntime: PreparedRuntimeLaunch
  router9Args: string[]
  router9KeyEnv: string[]
  launchEnv: Record<string, string>
  mcpConfigPaths: string[]
  hooksSettingsPath: string | undefined
  claudeExtras: ClaudeLaunchExtras | undefined
}

/** Builds the launch arguments and environment and writes the agent's configs; null when unmounted. */
export async function prepareAgentLaunch(
  scope: XtermSessionScope,
  wslTarget: WslUncPath | null,
): Promise<PreparedAgentLaunch | null> {
  const {
    ptyId,
    command,
    cwd,
    extraArgs,
    env,
    graphifyRepo,
    gsdWatcherEnabled,
    runtimeProfile,
    useRouter9,
  } = scope.params
  const { state } = scope
  const customDefaultArgs = command ? resolveCustomAgentArgs(command) : []
  const preparedRuntime = command
    ? preparePtyRuntimeLaunch(
        command,
        runtimeProfile,
        [...customDefaultArgs, ...(extraArgs ?? [])],
        env,
        {
          claudeFullscreen: useProjectsStore.getState().preferences.claudeFullscreen,
        },
      )
    : { args: extraArgs ?? [], env }

  // Read at spawn time rather than through a selector: the PTY environment is fixed when the
  // process starts, so turning 9router off only ever affects terminals opened afterwards.
  const router9Config = useProjectsStore.getState().preferences.router9
  const routeThroughRouter9 = Boolean(useRouter9 && command && router9Config?.enabled)
  const router9Env = routeThroughRouter9 && command ? router9EnvFor(command, router9Config) : {}
  const router9Args = routeThroughRouter9 && command ? router9ArgsFor(command, router9Config) : []
  // The backend fills these from the keychain and fails the launch when no key is saved.
  const router9KeyEnv =
    routeThroughRouter9 && command ? router9KeyEnvFor(command, router9Config) : []
  // The Codex hook forwarder and MCP bridge are shared per port, so they read the terminal
  // they belong to from here instead of from a path Codex would ask to trust again.
  const launchEnv = {
    ...(preparedRuntime.env ?? {}),
    ...router9Env,
    ALETHE_PLANNER: ptyId,
  }

  // Prepare optional integrations before spawning.
  const mcpConfigPaths: string[] = []
  let hooksSettingsPath: string | undefined
  let claudeExtras: ClaudeLaunchExtras | undefined

  // Claude takes its MCP servers and hooks as launch arguments; every relaunch of this pane
  // rebuilds them the same way (see claudeMcpConfigs and agentRelaunch).
  if (command === 'claude') {
    claudeExtras = await claudeLaunchExtras({
      ptyId,
      cwd,
      graphifyRepo,
      onAiMemoryMissing: warnAiMemoryMissing,
    })
    mcpConfigPaths.push(...claudeExtras.mcpConfigPaths)
    hooksSettingsPath = claudeExtras.hooksSettingsPath
    if (state.disposed) return null
  }

  const plannerArgs = await antigravityPlannerArgs({ agent: command, ptyId, cwd })
  if (state.disposed) return null

  // Codex and OpenCode read in-repo config files instead, written once here.
  const configsWritten = await writeRepoAgentConfigs({
    command,
    cwd,
    ptyId,
    graphifyRepo,
    inWsl: Boolean(wslTarget),
    isDisposed: () => state.disposed,
    onAiMemoryMissing: warnAiMemoryMissing,
  })
  if (!configsWritten) return null

  const { preferences } = useProjectsStore.getState()
  if (
    command === 'opencode' &&
    cwd &&
    !wslTarget &&
    gsdWatcherEnabled &&
    preferences.enabledFeatures.gsdSync
  ) {
    const modelChain = preferences.gsdSyncModelChain ?? []

    await gsdOpenCodePluginWrite(cwd, modelChain).catch((error) => {
      console.error(`[pty-launch] gsdOpenCodePluginWrite failed for ${cwd}:`, error)
    })
    if (state.disposed) return null
  }
  return {
    preparedRuntime: {
      ...preparedRuntime,
      args: [...preparedRuntime.args, ...plannerArgs],
    },
    router9Args,
    router9KeyEnv,
    launchEnv,
    mcpConfigPaths,
    hooksSettingsPath,
    claudeExtras,
  }
}
