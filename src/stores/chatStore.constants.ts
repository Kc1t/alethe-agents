import type { ChatAgent, ChatPermissionMode } from '../lib/types'

export const API_IMAGE_LIMIT = 5 * 1024 * 1024
export const MAX_PANES = 3
export const WIDE_KEY = 'alethe.chat.wide'
export const AGENT_KEY = 'alethe.chat.agent'
export const THREAD_REQUEST_ID = 2
export const MODEL_LIST_MAX_AGE_MS = 10 * 60_000

export const DEFAULT_MODEL: Record<ChatAgent, string> = { claude: 'opus', codex: '' }

export const CODEX_SANDBOX: Record<ChatPermissionMode, string> = {
  default: 'workspace-write',
  plan: 'read-only',
  acceptEdits: 'workspace-write',
  bypassPermissions: 'danger-full-access',
}

export const PERMISSION_CYCLE: ChatPermissionMode[] = [
  'default',
  'acceptEdits',
  'plan',
  'bypassPermissions',
]

export const CANCELLED = 'chat start cancelled'
