import { invoke } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'

import type { ChatAgent, ChatPermissionMode } from '../types'

export type ChatStreamEvent = Record<string, unknown>

export async function chatStart(args: {
  id: string
  agent: ChatAgent
  cwd: string
  model: string | null
  permissionMode: ChatPermissionMode
  resumeSessionId: string | null
  resumeAt: string | null
  effort: string | null
  mcpConfigs: string[]
  plannerId: string | null
  settingsPath?: string | null
}): Promise<number> {
  return invoke<number>('chat_start', args)
}

export async function chatSend(id: string, content: Record<string, unknown>[]): Promise<void> {
  await invoke('chat_send', { id, content })
}

export type ChatAttachmentInfo = { path: string; name: string; size: number; mime: string | null }

export async function chatAttachmentInfo(path: string): Promise<ChatAttachmentInfo> {
  return invoke<ChatAttachmentInfo>('chat_attachment_info', { path })
}

export async function chatReadImage(path: string): Promise<{ mime: string; data: string }> {
  return invoke<{ mime: string; data: string }>('chat_read_image', { path })
}

export async function chatSaveAttachment(name: string, data: string): Promise<string> {
  return invoke<string>('chat_save_attachment', { name, data })
}

export type ChatModelInfo = { id: string; name: string }

export async function chatClaudeModels(): Promise<ChatModelInfo[]> {
  return invoke<ChatModelInfo[]>('chat_claude_models')
}

export type ClaudeCatalogCommand = { name: string; description: string; argumentHint?: string }

export type ClaudeCatalogAgent = { name: string; description?: string }

export type ClaudeCatalogModel = {
  value: string
  resolvedModel?: string
  displayName: string
  description?: string
  supportedEffortLevels?: string[]
}

export type ClaudeCatalogMcp = {
  name: string
  status: string
  error: string | null
  source: string | null
  scope: string | null
  transport: string | null
}

export type ClaudeCatalog = {
  commands: ClaudeCatalogCommand[]
  agents: ClaudeCatalogAgent[]
  models: ClaudeCatalogModel[]
  mcpServers: ClaudeCatalogMcp[]
}

export async function chatListFiles(cwd: string): Promise<string[]> {
  return invoke<string[]>('chat_list_files', { cwd })
}

/** Whether every path is really in `cwd`, links followed, and none is configuration that runs code. */
export async function chatEditsInside(cwd: string, paths: string[]): Promise<boolean> {
  return invoke<boolean>('chat_edits_inside', { cwd, paths })
}

export async function chatClaudeCatalog(cwd: string): Promise<ClaudeCatalog> {
  return invoke<ClaudeCatalog>('chat_claude_catalog', { cwd })
}

export async function chatWrite(id: string, message: Record<string, unknown>): Promise<void> {
  await invoke('chat_write', { id, message })
}

export type ChatShellResult = {
  exitCode: number | null
  output: string
  truncated: boolean
  timedOut: boolean
  cancelled: boolean
  durationMs: number
}

/** Runs a `!` command from the chat composer once, in `cwd`, with the user's shell. */
export async function chatShellRun(
  runId: string,
  cwd: string,
  command: string,
): Promise<ChatShellResult> {
  return invoke<ChatShellResult>('chat_shell_run', { runId, cwd, command })
}

/** Stops a running `!` command and what it started; a finished run is ignored. */
export async function chatShellCancel(runId: string): Promise<void> {
  await invoke('chat_shell_cancel', { runId })
}

export async function chatInterrupt(id: string): Promise<void> {
  await invoke('chat_interrupt', { id })
}

export async function chatStop(id: string): Promise<void> {
  await invoke('chat_stop', { id })
}

export async function chatScratchDir(id: string): Promise<string> {
  return invoke<string>('chat_scratch_dir', { id })
}

/** The saved conversation list; each conversation's messages are read with `chatMessagesLoad`. */
export async function chatStoreLoad(): Promise<string | null> {
  return invoke<string | null>('chat_store_load')
}

export async function chatStoreSave(contents: string): Promise<void> {
  await invoke('chat_store_save', { contents })
}

/** One conversation's saved messages, as a JSON array, or null when it has none on disk. */
export async function chatMessagesLoad(id: string): Promise<string | null> {
  return invoke<string | null>('chat_store_load', { id })
}

/** Saves one conversation's messages, or deletes them when given null. */
export async function chatMessagesSave(id: string, contents: string | null): Promise<void> {
  await invoke('chat_store_save', { id, contents })
}

export function listenChatEvents(
  id: string,
  handler: (event: ChatStreamEvent) => void,
): Promise<UnlistenFn> {
  return listen<ChatStreamEvent>(`chat://event/${id}`, (event) => handler(event.payload))
}

export type ChatExit = { code: number | null; pid?: number }

export function listenChatExit(
  id: string,
  handler: (payload: ChatExit) => void,
): Promise<UnlistenFn> {
  return listen<ChatExit>(`chat://exit/${id}`, (event) => handler(event.payload))
}

export async function chatSessionHistory(
  cwd: string,
  sessionId: string,
): Promise<Record<string, unknown>[]> {
  return invoke<Record<string, unknown>[]>('chat_session_history', { cwd, sessionId })
}
