import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import { nanoid } from 'nanoid'
import { create } from 'zustand'

import { paneLaunchEnv } from '../lib/agents/agentRuntimeAdapter'
import {
  codexThreadStartParams,
  codexTurnStartParams,
  interactivePermissionArgs,
  oneShotArgs,
} from '../lib/agents/experimentalAgentPolicy'
import {
  agentHooksEndpoint,
  agentHooksSettingsPath,
  agentHooksToken,
  codexAppServerSend,
  codexAppServerStart,
  codexAppServerStop,
  killPty,
  listenPtyData,
  listenPtyExit,
  spawnPty,
  writePty,
} from '../lib/tauri'
import { cleanupPtys } from '../lib/terminals/terminalLifecycle'
import { listenToCodexAppServerWorker } from './agentSandboxStore.codexAppServer'
import {
  agentInput,
  currentPermissionMode,
  demoNodes,
  hookSummary,
  normalizeSandboxPath,
  writeAgentMessage,
} from './agentSandboxStore.helpers'
import type {
  AgentSandboxState,
  SandboxMessage,
  SandboxNode,
  SandboxNodeStatus,
  SpawnPayload,
} from './agentSandboxStore.types'
import { useProjectsStore } from './projectsStore'

export type {
  SandboxGroup,
  SandboxMessage,
  SandboxNode,
  SandboxNodeStatus,
} from './agentSandboxStore.types'

const exitCleanups = new Map<string, () => void>()
const outputCleanups = new Map<string, () => void>()
const appServerCleanups = new Map<string, () => void>()
let spawnEventCleanup: UnlistenFn | null = null
let hookEventCleanup: UnlistenFn | null = null
let sandboxGeneration = 0

export const useAgentSandboxStore = create<AgentSandboxState>((set, get) => ({
  active: false,
  cwd: null,
  nodes: [],
  messages: [],
  groups: [],
  runningDemo: false,

  startDemo: async (cwd) => {
    get().stop()
    const generation = ++sandboxGeneration
    // This demo sandbox is never recorded, deliberately: explicit `null` opts it out of capture
    // regardless of the person's actual preference, rather than defaulting to it by accident.
    const [endpoint, token, settingsPath] = await Promise.all([
      agentHooksEndpoint(),
      agentHooksToken(),
      agentHooksSettingsPath('sandbox-demo', true, null),
    ])
    if (generation !== sandboxGeneration) return
    const leadNodes = demoNodes(currentPermissionMode())
    set({
      active: true,
      cwd,
      runningDemo: true,
      messages: [],
      groups: [],
      nodes: leadNodes.map((node) => ({
        ...node,
        ptyId: null,
        status: 'starting',
        lastMessage: null,
        output: '',
        managed: true,
      })),
    })

    const generationCleanup = await listen<SpawnPayload>('agent-spawn', (event) => {
      const payload = event.payload
      if (
        generation !== sandboxGeneration ||
        !payload.agent ||
        (payload.cwd && normalizeSandboxPath(payload.cwd) !== normalizeSandboxPath(cwd))
      )
        return
      const task = payload.task?.trim()
      const permissionMode = currentPermissionMode()
      const isCodexAppServer = payload.agent === 'codex' && payload.mode !== 'interactive'
      const automatedTaskArgs =
        task && payload.mode !== 'interactive'
          ? payload.agent === 'codex'
            ? undefined
            : payload.agent === 'claude'
              ? ['--model', 'haiku', ...(oneShotArgs('claude', task, permissionMode) ?? [])]
              : undefined
          : undefined
      const node: SandboxNode = {
        id: `spawned-${payload.agent}-${nanoid(6)}`,
        label: isCodexAppServer ? 'Codex worker · app-server' : `Spawned ${payload.agent}`,
        role: isCodexAppServer ? 'worker · persistent thread' : 'worker',
        command: payload.agent as SandboxNode['command'],
        x: 90 + get().nodes.length * 32,
        y: 370,
        width: 420,
        height: 300,
        color: payload.agent === 'codex' ? 'var(--agent-codex)' : 'var(--agent-claude)',
        ptyId: null,
        appServerId: isCodexAppServer ? `app-server-${nanoid(8)}` : undefined,
        jobId: isCodexAppServer ? (payload.job_id ?? `sandbox-job-${nanoid(10)}`) : undefined,
        transport: isCodexAppServer ? 'app-server' : 'pty',
        permissionMode,
        parentId: payload.parent_id || 'lead',
        initialInput: task && !automatedTaskArgs && payload.agent !== 'shell' ? task : undefined,
        status: 'starting' as SandboxNodeStatus,
        lastMessage: null,
        output: '',
        managed: true,
      }
      console.info('[sandbox] spawn request accepted', {
        agent: payload.agent,
        cwd: payload.cwd || cwd,
        mode: payload.mode || 'exec',
        taskLength: task?.length ?? 0,
        automatedTask: Boolean(automatedTaskArgs || node.appServerId),
      })
      set((state) => ({ nodes: [...state.nodes, node] }))
      void (async () => {
        const ptyId = node.appServerId ? null : `sandbox-${node.id}`
        try {
          console.info('[sandbox] spawning worker PTY', {
            ptyId,
            agent: node.command,
            cwd: payload.cwd || cwd,
            extraArgs: automatedTaskArgs
              ? automatedTaskArgs.map((arg) => (arg === task ? `<task ${task.length} chars>` : arg))
              : payload.agent === 'claude'
                ? ['--model', 'haiku']
                : [],
          })
          if (ptyId) {
            await spawnPty({
              id: ptyId,
              cols: 88,
              rows: 24,
              cwd: payload.cwd || cwd,
              command: node.command === 'shell' ? undefined : node.command,
              extraArgs: [
                ...(automatedTaskArgs ?? [
                  ...(payload.agent === 'claude' ? ['--model', 'haiku'] : []),
                  ...interactivePermissionArgs(node.command, permissionMode),
                ]),
                ...(payload.agent === 'claude' ? ['--settings', settingsPath] : []),
              ],
              env: paneLaunchEnv(
                node.command,
                useProjectsStore.getState().preferences.claudeFullscreen,
                { ALETHE_AGENT_HOOKS_ENDPOINT: endpoint, ALETHE_AGENT_HOOKS_TOKEN: token },
              ),
              trustedFolders: useProjectsStore.getState().preferences.orchestration.trustedFolders,
            })
          }
          if (generation !== sandboxGeneration) {
            if (ptyId) await killPty(ptyId).catch(() => {})
            console.info('[sandbox] discarded stale worker PTY', { ptyId })
            return
          }
          console.info('[sandbox] worker PTY ready', { ptyId, agent: node.command })
          const unlisten = ptyId
            ? await listenPtyExit(ptyId, () => {
                if (node.appServerId) void codexAppServerStop(node.appServerId).catch(() => {})
                appServerCleanups.get(node.appServerId ?? '')?.()
                appServerCleanups.delete(node.appServerId ?? '')
                outputCleanups.get(ptyId)?.()
                outputCleanups.delete(ptyId)
                set((state) => ({
                  nodes: state.nodes.map((item) =>
                    item.ptyId === ptyId ? { ...item, status: 'done' } : item,
                  ),
                }))
              })
            : null
          if (ptyId && unlisten) exitCleanups.set(ptyId, unlisten)
          set((state) => ({
            nodes: state.nodes.map((item) =>
              item.id === node.id
                ? { ...item, ptyId, cwd: payload.cwd || cwd, status: task ? 'working' : 'idle' }
                : item,
            ),
          }))
          if (ptyId && node.command === 'shell' && task) {
            window.setTimeout(() => {
              void writeAgentMessage(ptyId, task).catch((error) => {
                console.error('[sandbox] shell task relay failed', { ptyId, error })
              })
            }, 2_500)
          }
          if (node.appServerId) {
            const appServerId = node.appServerId
            const cleanup = await listenToCodexAppServerWorker(
              set,
              get,
              node,
              appServerId,
              task,
              permissionMode,
            )
            appServerCleanups.set(appServerId, cleanup)
            await codexAppServerStart(appServerId, payload.cwd || cwd)
            await codexAppServerSend(appServerId, {
              id: 2,
              method: 'thread/start',
              params: codexThreadStartParams(payload.cwd || cwd, permissionMode),
            })
          } else if (automatedTaskArgs && ptyId) {
            let outputUnlisten: UnlistenFn | null = null
            let outputTail = ''
            outputUnlisten = await listenPtyData(ptyId, (chunk) => {
              outputTail = `${outputTail}${chunk}`.slice(-512)
              const failed = /not inside a trusted directory/i.test(outputTail)
              const completed = /tokens used\b/i.test(outputTail)
              if (!failed && !completed) return
              set((state) => ({
                nodes: state.nodes.map((item) =>
                  item.ptyId === ptyId ? { ...item, status: failed ? 'error' : 'done' } : item,
                ),
              }))
              outputUnlisten?.()
              outputCleanups.delete(ptyId)
            })
            outputCleanups.set(ptyId, outputUnlisten)
          }
        } catch (error) {
          console.error('[sandbox] worker PTY failed', { ptyId, agent: node.command, error })
          set((state) => ({
            nodes: state.nodes.map((item) =>
              item.id === node.id ? { ...item, status: 'error' } : item,
            ),
          }))
        }
      })()
    })
    if (generation !== sandboxGeneration) {
      generationCleanup()
      return
    }
    spawnEventCleanup = generationCleanup
    hookEventCleanup = await listen<Record<string, unknown>>('agent-hook', (event) => {
      if (generation !== sandboxGeneration) return
      const payload = event.payload
      const eventCwd = typeof payload.cwd === 'string' ? payload.cwd : ''
      if (!eventCwd) return
      const child = get().nodes.find(
        (node) =>
          node.id !== 'lead' &&
          node.command === 'claude' &&
          Boolean(node.parentId) &&
          Boolean(node.cwd) &&
          normalizeSandboxPath(node.cwd!) === normalizeSandboxPath(eventCwd),
      )
      const parent = child?.parentId
        ? get().nodes.find((node) => node.id === child.parentId)
        : undefined
      if (!child || !parent?.ptyId) return
      void writeAgentMessage(parent.ptyId, hookSummary(payload)).catch((error) => {
        console.error('[sandbox] Claude hook relay failed', { child: child.id, error })
      })
    })

    for (const node of leadNodes) {
      const ptyId = `sandbox-${node.id}-${nanoid(6)}`
      try {
        await spawnPty({
          id: ptyId,
          cols: 88,
          rows: 24,
          cwd,
          command: node.command === 'shell' ? undefined : node.command,
          extraArgs: [...(node.extraArgs ?? []), '--settings', settingsPath],
          env: paneLaunchEnv(
            node.command,
            useProjectsStore.getState().preferences.claudeFullscreen,
            { ALETHE_AGENT_HOOKS_ENDPOINT: endpoint, ALETHE_AGENT_HOOKS_TOKEN: token },
          ),
          trustedFolders: useProjectsStore.getState().preferences.orchestration.trustedFolders,
        })
        if (generation !== sandboxGeneration) {
          await killPty(ptyId).catch(() => {})
          return
        }
        const unlisten = await listenPtyExit(ptyId, () => {
          set((state) => ({
            nodes: state.nodes.map((item) =>
              item.ptyId === ptyId ? { ...item, status: 'done' } : item,
            ),
          }))
        })
        exitCleanups.set(ptyId, unlisten)
        set((state) => ({
          nodes: state.nodes.map((item) =>
            item.id === node.id ? { ...item, ptyId, status: 'idle' } : item,
          ),
        }))
      } catch {
        set((state) => ({
          nodes: state.nodes.map((item) =>
            item.id === node.id ? { ...item, status: 'error' } : item,
          ),
        }))
      }
    }

    set({ runningDemo: false })
  },

  stop: () => {
    sandboxGeneration += 1
    spawnEventCleanup?.()
    spawnEventCleanup = null
    hookEventCleanup?.()
    hookEventCleanup = null
    outputCleanups.forEach((cleanup) => cleanup())
    outputCleanups.clear()
    appServerCleanups.forEach((cleanup) => cleanup())
    appServerCleanups.clear()
    exitCleanups.forEach((cleanup) => cleanup())
    exitCleanups.clear()
    cleanupPtys(get().nodes.map((node) => (node.managed !== false ? node.ptyId : null)))
    get().nodes.forEach((node) => {
      if (node.appServerId) void codexAppServerStop(node.appServerId).catch(() => {})
    })
    set({ active: false, cwd: null, nodes: [], groups: [], messages: [], runningDemo: false })
  },

  moveNode: (id, x, y) =>
    set((state) => ({
      nodes: state.nodes.map((node) => (node.id === id ? { ...node, x, y } : node)),
    })),

  resizeNode: (id, width, height) =>
    set((state) => ({
      nodes: state.nodes.map((node) =>
        node.id === id
          ? { ...node, width: Math.max(220, width), height: Math.max(170, height) }
          : node,
      ),
    })),

  clearInitialInput: (id) =>
    set((state) => ({
      nodes: state.nodes.map((node) =>
        node.id === id ? { ...node, initialInput: undefined } : node,
      ),
    })),

  sendMessage: async (from, to, text) => {
    const source = get().nodes.find((node) => node.id === from)
    const target = get().nodes.find((node) => node.id === to)
    if (
      (!target?.ptyId && !target?.appServerId) ||
      (target.appServerId && !target.threadId) ||
      !text.trim()
    )
      return
    const message: SandboxMessage = {
      id: nanoid(),
      from,
      to,
      text: text.trim(),
      createdAt: Date.now(),
      state: 'sending',
    }
    set((state) => ({
      messages: [...state.messages, message].slice(-80),
      nodes: state.nodes.map((node) =>
        node.id === to ? { ...node, status: 'working', lastMessage: text.trim() } : node,
      ),
    }))
    try {
      if (target.appServerId && target.threadId) {
        await codexAppServerSend(target.appServerId, {
          id: Date.now(),
          method: 'turn/start',
          params: codexTurnStartParams(
            target.threadId,
            `[Message from ${source?.label ?? from}] ${text.trim()}`,
            target.permissionMode ?? 'ask',
          ),
        })
      } else if (target.ptyId) {
        await writePty(target.ptyId, agentInput(target.command, source?.label ?? from, text))
      }
      set((state) => ({
        messages: state.messages.map((item) =>
          item.id === message.id ? { ...item, state: 'delivered' } : item,
        ),
        nodes: state.nodes.map((node) =>
          node.id === to && !node.appServerId ? { ...node, status: 'idle' } : node,
        ),
      }))
    } catch {
      set((state) => ({
        nodes: state.nodes.map((node) => (node.id === to ? { ...node, status: 'error' } : node)),
      }))
    }
  },

  syncProjectTerminals: (terminals) =>
    set((state) => {
      const incomingIds = new Set(terminals.map((terminal) => `terminal-${terminal.id}`))
      const existing = new Map(state.nodes.map((node) => [node.id, node]))
      const managedNodes = state.nodes.filter((node) => node.managed !== false)
      const externalNodes = terminals.map((terminal, index) => {
        const id = `terminal-${terminal.id}`
        const current = existing.get(id)
        return {
          id,
          label: terminal.label,
          role: 'project terminal',
          command: terminal.command,
          ptyId: terminal.ptyId,
          cwd: terminal.cwd,
          status: terminal.ptyId
            ? ('idle' as SandboxNodeStatus)
            : ('starting' as SandboxNodeStatus),
          x: current?.x ?? 90 + index * 32,
          y: current?.y ?? 370,
          width: current?.width ?? 420,
          height: current?.height ?? 300,
          color: current?.color ?? 'var(--accent)',
          lastMessage: current?.lastMessage ?? null,
          managed: false,
        }
      })
      const nextGroups = state.groups
        .map((group) => ({
          ...group,
          nodeIds: group.nodeIds.filter(
            (id) => managedNodes.some((node) => node.id === id) || incomingIds.has(id),
          ),
        }))
        .filter((group) => group.nodeIds.length > 1)
      return { nodes: [...managedNodes, ...externalNodes], groups: nextGroups }
    }),

  groupNodes: (nodeIds) =>
    set((state) => {
      const uniqueIds = [...new Set(nodeIds)].filter((id) =>
        state.nodes.some((node) => node.id === id),
      )
      if (uniqueIds.length < 2) return state
      return {
        groups: [
          ...state.groups,
          {
            id: `group-${nanoid(6)}`,
            label: `Agent group ${state.groups.length + 1}`,
            nodeIds: uniqueIds,
          },
        ],
      }
    }),

  ungroupNodes: (groupId) =>
    set((state) => ({ groups: state.groups.filter((group) => group.id !== groupId) })),
}))
