import { create } from 'zustand'

import { basename } from '../lib/platform/paths'
import { onPtyForgotten } from '../lib/pty/ptyForgetters'
import { installCanvasNodePruning } from './agentCanvasStore.prune'
import { withoutNodes } from './agentCanvasStore.retention'
import { useNodeCostStore } from './nodeCostStore'

export type AgentHookPayload = {
  hook_event_name?: string
  session_id?: string
  source?: string
  /** The terminal (ptyId) this fired from, tagged by the backend (agent_events.rs). */
  plannerId?: string
  /** Which CLI's own subagent mechanism fired this — 'claude' or 'codex' (agent_events.rs). */
  sourceAgent?: 'claude' | 'codex'
  agent_id?: string
  agent_type?: string
  tool_name?: string
  tool_input?: Record<string, unknown>
  tool_response?: Record<string, unknown>
  tool_use_id?: string
  /** UserPromptSubmit: what was submitted, including Claude's own task notifications. */
  prompt?: string
  /** Stop: the shells and subagents still running when the main agent's turn ends. */
  background_tasks?: Array<{ id?: string; type?: string; status?: string }>
  stop_hook_active?: boolean
  last_assistant_message?: string
  agent_transcript_path?: string
  /** Eventos de team (Fase 4). */
  task_id?: string
  task_subject?: string
  task_description?: string
  teammate_name?: string
  team_name?: string
}

export type ToolEvent = {
  toolUseId: string
  toolName: string
  summary: string
  ts: number
}

export type AgentNode = {
  id: string
  agentType: string
  kind: 'subagent' | 'teammate' | 'background'
  /** The terminal this node belongs to; null when the source hook carried none. */
  plannerId: string | null
  /** Which CLI spawned this subagent — decides the icon on the orchestrator canvas. */
  sourceAgent: 'claude' | 'codex'
  /** Team name, for teammates only. */
  team: string | null
  /** Number of teammate turns represented by this node. */
  turns: number
  /** Prompt from the Agent tool call that created this node. */
  prompt: string | null
  status: 'running' | 'idle' | 'done'
  startedAt: number
  endedAt: number | null
  result: string | null
  transcriptPath: string | null
  feed: ToolEvent[]
}

export type TeamTask = {
  id: string
  subject: string
  description: string
  status: 'pending' | 'in_progress' | 'completed'
  owner: string | null
}

const FEED_CAP = 300

const SPAWNER_TOOLS = new Set(['Agent', 'Task'])

function str(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

const TASK_NOTIFICATION = /<task-notification>([\s\S]*?)<\/task-notification>/g
const FINAL_TASK_STATUSES = new Set(['completed', 'failed', 'killed'])

function notificationTag(block: string, name: string): string | null {
  return str(block.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`))?.[1]?.trim())
}

/**
 * Background tasks a prompt reports as finished. Claude Code submits a `<task-notification>` block
 * as a prompt of its own when a background task ends, whether it completed, failed or was killed.
 * Only a prompt that is itself a notification counts: one quoting it among other text is a user's.
 */
function finishedBackgroundTasks(
  prompt: string | undefined,
): Array<{ id: string; summary: string | null }> {
  if (!prompt?.trimStart().startsWith('<task-notification>')) return []
  return [...prompt.matchAll(TASK_NOTIFICATION)].flatMap(([, block]) => {
    const id = notificationTag(block, 'task-id')
    const status = notificationTag(block, 'status')
    if (!id || !status || !FINAL_TASK_STATUSES.has(status)) return []
    return [{ id, summary: notificationTag(block, 'summary') }]
  })
}

export function summarizeTool(toolName: string, input?: Record<string, unknown>): string {
  if (!input) return ''
  const clip = (s: string, n = 80) => (s.length > n ? `${s.slice(0, n)}…` : s)

  const filePath = str(input.file_path) ?? str(input.notebook_path)
  if (filePath) return basename(filePath)

  switch (toolName) {
    case 'Bash':
    case 'PowerShell':
      return clip(str(input.command) ?? '')
    case 'Grep':
      return clip(str(input.pattern) ?? '')
    case 'Glob':
      return clip(str(input.pattern) ?? '')
    case 'WebFetch':
      return clip(str(input.url) ?? '')
    case 'WebSearch':
      return clip(str(input.query) ?? '')
    case 'Agent':
    case 'Task':
      return clip(str(input.description) ?? '')
    default: {
      const firstString = Object.values(input).find((v) => typeof v === 'string' && v.length > 0)
      return firstString ? clip(firstString as string) : ''
    }
  }
}

type PendingPrompt = { description: string | null; prompt: string | null }

type AgentCanvasState = {
  nodes: AgentNode[]
  selectedId: string | null
  lastEventAt: number | null

  pendingPrompts: Record<string, PendingPrompt[]>
  /** Active team name from the lead's TeamCreate event. */
  teamName: string | null
  /** Shared team tasks indexed by task ID. */
  tasks: Record<string, TeamTask>
  /** Maps each teammate incarnation ID to its aggregate node. */
  incarnations: Record<string, string>

  ingest: (raw: AgentHookPayload) => void
  select: (id: string | null) => void
  forgetNodes: (nodeIds: readonly string[]) => void
  forgetPlanner: (plannerId: string) => void
  clear: () => void
}

export const useAgentCanvasStore = create<AgentCanvasState>((set, get) => ({
  nodes: [],
  selectedId: null,
  lastEventAt: null,
  pendingPrompts: {},
  teamName: null,
  tasks: {},
  incarnations: {},

  ingest: (raw) => {
    const event = raw.hook_event_name
    set({ lastEventAt: Date.now() })

    // The only signal a background shell that ends on its own ever sends: without it, the node
    // stays running until the agent happens to stop the task itself (#239).
    if (event === 'UserPromptSubmit') {
      const finished = finishedBackgroundTasks(raw.prompt)
      if (finished.length === 0) return
      const plannerId = raw.plannerId ?? null
      set((s) => ({
        nodes: s.nodes.map((node) => {
          if (node.kind !== 'background' || node.plannerId !== plannerId) return node
          const task = finished.find((entry) => node.id === `background:${entry.id}`)
          if (!task) return node
          // The end of the turn can close the shell a moment before its notification arrives.
          if (node.status !== 'running') {
            return node.result ? node : { ...node, result: task.summary ?? null }
          }
          return {
            ...node,
            status: 'done',
            endedAt: Date.now(),
            result: task.summary ?? node.result,
          }
        }),
      }))
      return
    }

    // The end of the main agent's turn lists what it still has running. A shell or subagent of
    // this planner missing from that list has ended, even when its own stop event never came (a
    // subagent interrupted mid-run). Teammates outlive a turn, and a CLI that sends no list says
    // nothing about what ended, so both are left alone.
    if (event === 'Stop') {
      if (raw.agent_id || !Array.isArray(raw.background_tasks)) return
      const running = new Set(raw.background_tasks.map((task) => task?.id))
      const plannerId = raw.plannerId ?? null
      const sourceAgent = raw.sourceAgent ?? 'claude'
      set((s) => ({
        nodes: s.nodes.map((node) => {
          if (node.status !== 'running' || node.plannerId !== plannerId) return node
          if (node.sourceAgent !== sourceAgent) return node
          const taskId =
            node.kind === 'background'
              ? node.id.slice('background:'.length)
              : node.kind === 'subagent'
                ? node.id
                : null
          if (!taskId || running.has(taskId)) return node
          return { ...node, status: 'done', endedAt: Date.now() }
        }),
      }))
      return
    }

    if (event === 'SubagentStart') {
      const id = raw.agent_id
      if (!id) {
        console.warn('[agentCanvasStore] SubagentStart sem agent_id, ignorado:', raw)
        return
      }
      set((s) => {
        if (s.nodes.some((n) => n.id === id)) return s
        const agentType = raw.agent_type ?? 'unknown'

        const teammateIdx = s.nodes.findIndex(
          (n) => n.kind === 'teammate' && n.agentType === agentType,
        )
        if (teammateIdx !== -1) {
          console.log(`[agentCanvasStore] teammate incarnation ${agentType}: ${id}`)
          const nodes = [...s.nodes]
          nodes[teammateIdx] = {
            ...nodes[teammateIdx],
            status: 'running',
            turns: nodes[teammateIdx].turns + 1,
          }
          return {
            nodes,
            incarnations: { ...s.incarnations, [id]: nodes[teammateIdx].id },
          }
        }

        // Consome o prompt pendente mais antigo desse tipo (FIFO).
        const queue = s.pendingPrompts[agentType] ?? []
        const pending = queue[0] ?? null
        console.log(
          `[agentCanvasStore] node criado id=${id} type=${agentType} prompt=${pending?.description ?? '(sem)'}`,
        )
        return {
          nodes: [
            ...s.nodes,
            {
              id,
              agentType,
              kind: 'subagent',
              plannerId: raw.plannerId ?? null,
              sourceAgent: raw.sourceAgent ?? 'claude',
              team: null,
              turns: 0,
              prompt: pending?.description ?? pending?.prompt ?? null,
              status: 'running',
              startedAt: Date.now(),
              endedAt: null,
              result: null,
              transcriptPath: null,
              feed: [],
            },
          ],
          pendingPrompts: pending
            ? { ...s.pendingPrompts, [agentType]: queue.slice(1) }
            : s.pendingPrompts,
        }
      })
      return
    }

    if (event === 'SubagentStop') {
      const id = raw.agent_id
      if (!id) return
      set((s) => {
        const teammateNodeId = s.incarnations[id]
        const idx = s.nodes.findIndex((n) => n.id === (teammateNodeId ?? id))
        if (idx === -1) {
          console.warn('[agentCanvasStore] orphan SubagentStop:', id)
          return s
        }
        const isTeammate = s.nodes[idx].kind === 'teammate'
        console.log(`[agentCanvasStore] ${isTeammate ? 'teammate idle' : 'node done'} id=${id}`)
        const nodes = [...s.nodes]
        nodes[idx] = {
          ...nodes[idx],
          status: isTeammate ? 'idle' : 'done',
          endedAt: Date.now(),
          result: raw.last_assistant_message ?? nodes[idx].result,
          transcriptPath: raw.agent_transcript_path ?? nodes[idx].transcriptPath,
        }
        if (s.incarnations[id] === undefined) return { nodes }
        const incarnations = { ...s.incarnations }
        delete incarnations[id]
        return { nodes, incarnations }
      })
      return
    }

    if (event === 'PostToolUse' && !raw.agent_id) {
      const input = raw.tool_input ?? {}
      const response = raw.tool_response ?? {}

      // A shell backgrounded by the main agent (`run_in_background`) never gets its own
      // SubagentStart/Stop — it is still a process left running on its own, so it gets the same
      // "still running until told otherwise" treatment via the id the tool call returns.
      if (raw.tool_name === 'Bash' && input.run_in_background === true) {
        const taskId = str(response.backgroundTaskId)
        if (taskId) {
          const id = `background:${taskId}`
          set((s) => {
            if (s.nodes.some((n) => n.id === id)) return s
            return {
              nodes: [
                ...s.nodes,
                {
                  id,
                  agentType: 'Bash',
                  kind: 'background',
                  plannerId: raw.plannerId ?? null,
                  sourceAgent: raw.sourceAgent ?? 'claude',
                  team: null,
                  turns: 0,
                  prompt: str(input.description) ?? str(input.command),
                  status: 'running',
                  startedAt: Date.now(),
                  endedAt: null,
                  result: null,
                  transcriptPath: null,
                  feed: [],
                },
              ],
            }
          })
        }
        return
      }

      // The counterpart: whatever tool the agent used to stop a background task it started.
      if (raw.tool_name === 'TaskStop' || raw.tool_name === 'KillShell') {
        const taskId = str(input.task_id) ?? str(input.shell_id)
        if (!taskId) return
        const id = `background:${taskId}`
        set((s) => {
          const idx = s.nodes.findIndex((n) => n.id === id)
          if (idx === -1) return s
          const nodes = [...s.nodes]
          nodes[idx] = {
            ...nodes[idx],
            status: 'done',
            endedAt: Date.now(),
            result: str(response.message) ?? nodes[idx].result,
          }
          return { nodes }
        })
        return
      }
      return
    }

    if (event === 'PreToolUse') {
      const agentId = raw.agent_id
      const input = raw.tool_input ?? {}

      if (raw.tool_name === 'TaskUpdate') {
        const taskId = str(input.taskId) ?? str(input.task_id)
        if (taskId) {
          set((s) => {
            const prev = s.tasks[taskId]
            const status =
              (str(input.status) as TeamTask['status'] | null) ?? prev?.status ?? 'pending'
            return {
              tasks: {
                ...s.tasks,
                [taskId]: {
                  id: taskId,
                  subject: prev?.subject ?? str(input.subject) ?? `task ${taskId}`,
                  description: prev?.description ?? '',
                  status,
                  owner: str(input.owner) ?? prev?.owner ?? null,
                },
              },
            }
          })
        }
      }

      if (!agentId) {
        if (raw.tool_name === 'TeamCreate') {
          const teamName = str(input.team_name)
          console.log('[agentCanvasStore] TeamCreate:', teamName)
          if (teamName) set({ teamName })
          return
        }
        if (raw.tool_name && SPAWNER_TOOLS.has(raw.tool_name)) {
          const teammateName = str(input.name)
          const teamName = str(input.team_name)
          if (teammateName && teamName) {
            // Spawn de TEAMMATE (tool_input tem name+team_name; subagent comum

            const nodeId = `teammate:${teammateName}`
            console.log(`[agentCanvasStore] teammate spawnado: ${teammateName} (${teamName})`)
            set((s) => {
              if (s.nodes.some((n) => n.id === nodeId)) return s
              return {
                teamName: s.teamName ?? teamName,
                nodes: [
                  ...s.nodes,
                  {
                    id: nodeId,
                    agentType: teammateName,
                    kind: 'teammate',
                    plannerId: raw.plannerId ?? null,
                    sourceAgent: raw.sourceAgent ?? 'claude',
                    team: teamName,
                    turns: 0,
                    prompt: str(input.prompt) ?? str(input.description),
                    status: 'running',
                    startedAt: Date.now(),
                    endedAt: null,
                    result: null,
                    transcriptPath: null,
                    feed: [],
                  },
                ],
              }
            })
            return
          }

          const subagentType = str(input.subagent_type) ?? 'general-purpose'
          set((s) => ({
            pendingPrompts: {
              ...s.pendingPrompts,

              [subagentType]: [
                ...(s.pendingPrompts[subagentType] ?? []),
                { description: str(input.description), prompt: str(input.prompt) },
              ].slice(-32),
            },
          }))
        }
        return
      }

      const toolEvent: ToolEvent = {
        toolUseId: raw.tool_use_id ?? `${Date.now()}-${Math.random()}`,
        toolName: raw.tool_name ?? '?',
        summary: summarizeTool(raw.tool_name ?? '', raw.tool_input),
        ts: Date.now(),
      }
      set((s) => {
        const targetId = s.incarnations[agentId] ?? agentId
        const idx = s.nodes.findIndex((n) => n.id === targetId)
        if (idx === -1) {
          console.warn(
            `[agentCanvasStore] PreToolUse sem node, criando via ensureNode id=${agentId}`,
          )
          return {
            nodes: [
              ...s.nodes,
              {
                id: agentId,
                agentType: raw.agent_type ?? 'unknown',
                kind: 'subagent',
                plannerId: raw.plannerId ?? null,
                sourceAgent: raw.sourceAgent ?? 'claude',
                team: null,
                turns: 0,
                prompt: null,
                status: 'running',
                startedAt: Date.now(),
                endedAt: null,
                result: null,
                transcriptPath: null,
                feed: [toolEvent],
              },
            ],
          }
        }
        const nodes = [...s.nodes]
        const feed = [...nodes[idx].feed, toolEvent].slice(-FEED_CAP)
        nodes[idx] = { ...nodes[idx], feed }
        return { nodes }
      })
      return
    }

    if (event === 'TeammateIdle') {
      const name = raw.teammate_name
      if (!name) return
      set((s) => {
        const idx = s.nodes.findIndex((n) => n.kind === 'teammate' && n.agentType === name)
        if (idx === -1) return s
        if (s.nodes[idx].status === 'idle') return s
        console.log(`[agentCanvasStore] TeammateIdle: ${name}`)
        const nodes = [...s.nodes]
        nodes[idx] = { ...nodes[idx], status: 'idle' }
        return { nodes }
      })
      return
    }

    if (event === 'TaskCreated') {
      const id = raw.task_id
      if (!id) return
      console.log(`[agentCanvasStore] TaskCreated #${id}: ${raw.task_subject}`)
      set((s) => ({
        tasks: {
          ...s.tasks,
          [id]: {
            id,
            subject: raw.task_subject ?? `task ${id}`,
            description: raw.task_description ?? '',
            status: s.tasks[id]?.status ?? 'pending',
            owner: s.tasks[id]?.owner ?? null,
          },
        },
      }))
      return
    }

    if (event === 'TaskCompleted') {
      const id = raw.task_id
      if (!id) return
      // Dispara repetido (3x por task no smoke test) — upsert dedupa sozinho.
      set((s) => {
        if (s.tasks[id]?.status === 'completed') return s
        console.log(`[agentCanvasStore] TaskCompleted #${id} por ${raw.teammate_name}`)
        return {
          tasks: {
            ...s.tasks,
            [id]: {
              id,
              subject: raw.task_subject ?? s.tasks[id]?.subject ?? `task ${id}`,
              description: raw.task_description ?? s.tasks[id]?.description ?? '',
              status: 'completed',
              owner: raw.teammate_name ?? s.tasks[id]?.owner ?? null,
            },
          },
        }
      })
      return
    }
  },

  select: (id) => {
    if (id && !get().nodes.some((n) => n.id === id)) return
    set({ selectedId: id })
  },

  forgetNodes: (nodeIds) => {
    if (nodeIds.length === 0) return
    set((s) => withoutNodes(s, new Set(nodeIds)))
    useNodeCostStore.getState().forget(nodeIds)
  },

  forgetPlanner: (plannerId) =>
    get().forgetNodes(
      get()
        .nodes.filter((node) => node.plannerId === plannerId)
        .map((node) => node.id),
    ),

  clear: () =>
    set({
      nodes: [],
      selectedId: null,
      lastEventAt: null,
      pendingPrompts: {},
      teamName: null,
      tasks: {},
      incarnations: {},
    }),
}))

installCanvasNodePruning(useAgentCanvasStore)
onPtyForgotten((ptyId) => useAgentCanvasStore.getState().forgetPlanner(ptyId))
