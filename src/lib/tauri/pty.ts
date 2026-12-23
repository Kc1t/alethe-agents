import { invoke } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'

import { isOrchestratorShellPty, shellIdOfPty } from '../orchestrator/orchestratorShells'
import { onPtyForgotten } from '../pty/ptyForgetters'
import { dropCutReplayStart } from '../pty/replayStart'
import { listenPtyOutput } from './ptyOutput'
import { nextPtyVisibilityStamp } from './ptyVisibilityStamp'

export type SpawnPtyArgs = {
  cols: number
  rows: number
  id?: string
  command?: string
  cwd?: string
  extraArgs?: string[]
  runAsAdmin?: boolean
  /** Absolute path to the launcher (overrides auto-detection). */
  launcherOverride?: string

  env?: Record<string, string>
  /**
   * One line for the shell to run, ending the PTY with it. Use this instead of typing a command
   * into an interactive shell: the exit is deterministic, so a caller can wait for `pty://exit`
   * rather than guessing when the work finished.
   */
  commandLine?: string
  /** Env var names the backend fills with the remote 9router key from the OS keychain. */
  router9KeyEnv?: string[]
  /**
   * What a Claude or Codex agent starts working on, passed to it as an argument. Typing it would
   * put an Enter into whatever question the CLI opens with.
   */
  firstMessage?: string
  /**
   * The person's list of trusted folders. Pass it for every agent: one that starts inside them does
   * not ask whether they are trusted.
   */
  trustedFolders?: string[]
}

export type SpawnPtyResponse = {
  id: string
  /**
   * False when the command's CLI could not be found, so the PTY runs a launch that fails at once.
   * Missing from a backend that predates it.
   */
  launcherResolved?: boolean
}

export async function spawnPty(args: SpawnPtyArgs): Promise<SpawnPtyResponse> {
  return invoke<SpawnPtyResponse>('spawn_pty', {
    cols: args.cols,
    rows: args.rows,
    id: args.id,
    command: args.command,
    cwd: args.cwd,
    extraArgs: args.extraArgs,
    runAsAdmin: args.runAsAdmin,
    launcherOverride: args.launcherOverride,
    env: args.env,
    commandLine: args.commandLine,
    router9KeyEnv: args.router9KeyEnv,
    firstMessage: args.firstMessage,
    trustedFolders: args.trustedFolders,
  })
}

export async function ptyExists(id: string): Promise<boolean> {
  return invoke<boolean>('pty_exists', { id })
}

export async function attachPty(id: string, maxBytes = 512 * 1024): Promise<string> {
  return dropCutReplayStart(await invoke<string>('attach_pty', { id, maxBytes }), maxBytes)
}

export async function clearPtyScrollback(id: string): Promise<void> {
  await invoke('clear_pty_scrollback', { id })
}

/**
 * A piece of what Alethe types for an agent. The first one is refused while the person is typing in
 * that terminal, or left text there.
 */
export type TypedByAgent = 'start' | 'rest'

export async function writePty(id: string, data: string, byAgent?: TypedByAgent): Promise<void> {
  await invoke('write_pty', { id, data, byAgent })
}

const ptySizes = new Map<string, { cols: number; rows: number }>()
onPtyForgotten((ptyId) => ptySizes.delete(ptyId))

export function lastPtySize(id: string): { cols: number; rows: number } | null {
  return ptySizes.get(id) ?? null
}

export async function resizePty(id: string, cols: number, rows: number): Promise<void> {
  await invoke('resize_pty', { id, cols, rows })
  ptySizes.set(id, { cols, rows })
}

export async function killPty(id: string): Promise<void> {
  await invoke('kill_pty', { id })
  ptySizes.delete(id)
}

export async function killPtys(ids: string[]): Promise<string[]> {
  const killed = await invoke<string[]>('kill_ptys', { ids })
  for (const id of ids) ptySizes.delete(id)
  return killed
}

export async function setPtyReadState(id: string, active: boolean): Promise<void> {
  await invoke('set_pty_read_state', { id, active })
}

/** Resolves false when the PTY was not registered yet, so the output gate kept its old value. */
export async function setPtyVisible(id: string, visible: boolean): Promise<boolean> {
  return invoke<boolean>('set_pty_visible', { id, visible, stamp: nextPtyVisibilityStamp() })
}

export async function resumePtyOutput(id: string): Promise<string | null> {
  return invoke<string | null>('resume_pty_output', { id, stamp: nextPtyVisibilityStamp() })
}

export async function setPtyPriority(id: string, active: boolean): Promise<void> {
  await invoke('set_pty_priority', { id, active })
}

export type PtyTreeInfo = {
  pty_id: string
  root_pid: number | null
  descendants: number[]
  alive: boolean
}

export async function getPtyTreeInfo(ptyId: string): Promise<PtyTreeInfo> {
  return invoke<PtyTreeInfo>('get_pty_tree_info', { ptyId })
}

export async function killPtyTree(ptyId: string): Promise<number[]> {
  return invoke<number[]>('kill_pty_tree_cmd', { ptyId })
}

export type LeftoverProcess = {
  pid: number
  name: string
  command: string
  cwd: string | null
  startedAtSecs: number
  uptimeSecs: number
  memoryMb: number
  processCount: number
}

export async function listLeftoverProcesses(): Promise<LeftoverProcess[]> {
  return invoke<LeftoverProcess[]>('list_leftover_processes')
}

export async function killLeftoverProcess(pid: number, startedAtSecs: number): Promise<number[]> {
  return invoke<number[]>('kill_leftover_process', { pid, startedAtSecs })
}

export async function restartPty(args: SpawnPtyArgs & { id: string }): Promise<{ id: string }> {
  // A view of an orchestrator shell restarts the service itself, so its command runs again rather
  // than an empty interactive shell taking over its id.
  if (isOrchestratorShellPty(args.id)) {
    await invoke('orchestrator_shell_restart', { shellId: shellIdOfPty(args.id) })
    return { id: args.id }
  }

  return invoke<{ id: string }>('restart_pty', {
    id: args.id,
    command: args.command,
    cwd: args.cwd,
    extraArgs: args.extraArgs,
    runAsAdmin: args.runAsAdmin,
    launcherOverride: args.launcherOverride,
    env: args.env,
    trustedFolders: args.trustedFolders,
  })
}

export async function getPtyCwd(id: string): Promise<string | null> {
  return invoke<string | null>('get_pty_cwd', { id })
}

export type PtyProcessSnapshot = {
  id: string
  pid: number | null
  command: string | null
  cwd: string | null
  process_name: string | null
  cmdline: string | null
  memory_mb: number
  alive: boolean
}

export async function listPtyProcesses(): Promise<PtyProcessSnapshot[]> {
  return invoke<PtyProcessSnapshot[]>('list_pty_processes')
}

export function listenPtyData(id: string, handler: (chunk: string) => void): Promise<UnlistenFn> {
  return listenPtyOutput(id, handler)
}

export function listenPtyActivity(
  id: string,
  handler: (chunk: string) => void,
): Promise<UnlistenFn> {
  return listen<string>(`pty://activity/${id}`, (event) => handler(event.payload))
}

export function listenPtyExit(
  id: string,
  handler: (payload: PtyExitPayload) => void,
): Promise<UnlistenFn> {
  return listen<PtyExitPayload>(`pty://exit/${id}`, (event) => handler(event.payload))
}

export type PtyExitReason = 'exited' | 'killed' | 'suspended' | 'restarted' | 'shutdown'

export type PtyExitPayload = {
  code: number | null
  reason: PtyExitReason
}
