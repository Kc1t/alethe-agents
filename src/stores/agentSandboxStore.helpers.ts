/** Demo-node setup and PTY message helpers of the agent sandbox. */
import { interactivePermissionArgs } from '../lib/agents/experimentalAgentPolicy'
import { writePty } from '../lib/tauri'
import type { ExperimentalAgentPermissionMode } from '../lib/types'
import type { SandboxNode } from './agentSandboxStore.types'
import { useProjectsStore } from './projectsStore'

const SPAWN_BRIDGE_PROMPT = `You are the Planner Claude inside Alethe. You are the parent orchestrator. When the user asks you to delegate work, create a real Codex worker through Alethe's local bridge instead of doing the work yourself. Use a short self-contained task and include parent_id='lead'. Example: $body=@{agent='codex';task='Create worker-proof.txt containing READY';cwd=(pwd).Path;parent_id='lead'}|ConvertTo-Json -Compress; Invoke-RestMethod "$env:ALETHE_AGENT_HOOKS_ENDPOINT/spawn" -Method Post -Headers @{'X-Alethe-Token'=$env:ALETHE_AGENT_HOOKS_TOKEN} -ContentType 'application/json' -Body $body. Keep task under 300 characters. Alethe injects the worker's completed response back into your terminal, so review it and send follow-up work through the same bridge or composer. Never claim a worker completed work until its response arrives. If a worker exists, do not perform its delegated task yourself or edit its files.`

/** Read at each launch so a mode change applies to the next worker. */
export function currentPermissionMode(): ExperimentalAgentPermissionMode {
  return useProjectsStore.getState().preferences.experimentalAgentPermissionMode
}

export function demoNodes(
  mode: ExperimentalAgentPermissionMode,
): Omit<SandboxNode, 'ptyId' | 'status' | 'lastMessage'>[] {
  return [
    {
      id: 'lead',
      label: mode === 'bypass' ? 'Planner Claude · Haiku · YOLO' : 'Planner Claude · Haiku',
      role: 'planner',
      command: 'claude',
      extraArgs: [
        '--model',
        'haiku',
        ...interactivePermissionArgs('claude', mode),
        '--append-system-prompt',
        SPAWN_BRIDGE_PROMPT,
      ],
      permissionMode: mode,
      x: 90,
      y: 24,
      width: 420,
      height: 300,
      color: 'var(--agent-claude)',
    },
  ]
}

export function normalizeSandboxPath(path: string): string {
  return path
    .replace(/[\\/]+$/, '')
    .replace(/\\/g, '/')
    .toLowerCase()
}

export function shellLine(text: string): string {
  const safeText = text.replace(/[\r\n]+/g, ' ').replace(/'/g, "''")
  return `Write-Output '[sandbox] ${safeText}'\r`
}

export function hookSummary(payload: Record<string, unknown>): string {
  const eventName =
    typeof payload.hook_event_name === 'string' ? payload.hook_event_name : 'agent event'
  const tool = typeof payload.tool_name === 'string' ? ` ${payload.tool_name}` : ''
  const detailSource = payload.tool_response ?? payload.tool_input ?? payload.message
  const detail =
    typeof detailSource === 'string'
      ? detailSource
      : detailSource && typeof detailSource === 'object'
        ? JSON.stringify(detailSource)
        : ''
  return `[Alethe hook] ${eventName}${tool}${detail ? `: ${detail.replace(/[\r\n]+/g, ' ').slice(0, 420)}` : ''}`
}

export async function writeAgentMessage(ptyId: string, text: string): Promise<void> {
  const open = '\x1b[200~'
  const close = '\x1b[201~'
  const chunkSize = 900
  await writePty(ptyId, open)
  for (let index = 0; index < text.length; index += chunkSize) {
    await writePty(ptyId, text.slice(index, index + chunkSize))
    await new Promise((resolve) => window.setTimeout(resolve, 8))
  }
  await writePty(ptyId, `${close}\r`)
}

export function agentInput(command: SandboxNode['command'], from: string, text: string): string {
  const message = `[Alethe message from ${from}] ${text.trim()}`
  return command === 'shell' ? shellLine(message) : `${message}\r`
}
