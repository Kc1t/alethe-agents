import { useMemo } from 'react'

import { graphifyRepoOf } from '../../lib/mcp/claudeMcpConfigs'
import type { SubTab, Terminal as TerminalEntry } from '../../lib/types'
import { useProjectsStore } from '../../stores/projectsStore'
import { XTermView } from '../XTermView'

type TabTerminalProps = {
  projectId: string
  terminal: TerminalEntry
  tab: SubTab
  onSpawned?: () => void
  onLaunchError?: (error: unknown) => void
  onExit?: () => void
}

/** The terminal of one tab, saving what the running agent reports back to the project. */
export function TabTerminal({
  projectId,
  terminal,
  tab,
  onSpawned,
  onLaunchError,
  onExit,
}: TabTerminalProps) {
  const setSubTabPtyId = useProjectsStore((s) => s.setSubTabPtyId)
  const setSubTabSessionId = useProjectsStore((s) => s.setSubTabSessionId)
  const setSubTabInitialInput = useProjectsStore((s) => s.setSubTabInitialInput)
  const setSubTabCompletionUnread = useProjectsStore((s) => s.setSubTabCompletionUnread)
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

  const runtimeExtraArgs = useMemo(() => {
    const args = [...(tab.extraArgs ?? [])]
    // `--add-dir` is a Claude Code flag; Codex rejects it and exits on launch.
    if (tab.handoff && tab.type === 'claude') args.push('--add-dir', tab.handoff.contextDir)
    return args
  }, [tab.extraArgs, tab.handoff, tab.type])

  return (
    <XTermView
      projectId={projectId}
      ptyId={tab.ptyId ?? tab.id}
      sessionKey={tab.id}
      command={tab.type === 'shell' ? null : tab.type}
      cwd={tab.cwd || null}
      extraArgs={runtimeExtraArgs}
      runAsAdmin={tab.type === 'shell' && tab.runAsAdmin}
      initialInput={tab.initialInput}
      runtimeProfile={tab.runtimeProfile}
      useRouter9={tab.useRouter9}
      sessionId={tab.sessionId}
      graphifyRepo={graphifyRepo}
      gsdWatcherEnabled={gsdWatcherEnabled}
      trustSessionId={terminal.gsdSyncViewer}
      readOnly={terminal.gsdSyncViewer}
      terminalTheme={terminalTheme}
      onSpawned={(id) => {
        onSpawned?.()
        if (tab.ptyId !== id) setSubTabPtyId(projectId, terminal.id, tab.id, id)
      }}
      onSessionId={(sessionId) => setSubTabSessionId(projectId, terminal.id, tab.id, sessionId)}
      onInitialInputSent={() => setSubTabInitialInput(projectId, terminal.id, tab.id, undefined)}
      onLaunchError={onLaunchError}
      onExit={onExit}
      onAgentComplete={() => setSubTabCompletionUnread(projectId, terminal.id, tab.id, true)}
    />
  )
}
