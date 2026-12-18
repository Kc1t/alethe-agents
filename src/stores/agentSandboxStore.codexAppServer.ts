/** Codex app-server event handling for a sandbox worker that runs on a persistent thread. */
import type { UnlistenFn } from '@tauri-apps/api/event'
import { nanoid } from 'nanoid'
import type { StoreApi } from 'zustand'

import { codexApprovalAnswer, codexTurnStartParams } from '../lib/agents/experimentalAgentPolicy'
import { getLocale, translate } from '../lib/i18n'
import { codexAppServerSend, listenCodexAppServer } from '../lib/tauri'
import type { ExperimentalAgentPermissionMode } from '../lib/types'
import { writeAgentMessage } from './agentSandboxStore.helpers'
import type { AgentSandboxState, SandboxNode } from './agentSandboxStore.types'

/** Listens to the worker's app-server events; resolves to the listener's cleanup. */
export function listenToCodexAppServerWorker(
  set: StoreApi<AgentSandboxState>['setState'],
  get: () => AgentSandboxState,
  node: SandboxNode,
  appServerId: string,
  task: string | undefined,
  permissionMode: ExperimentalAgentPermissionMode,
): Promise<UnlistenFn> {
  let turnOutput = ''
  let nextRequestId = 10
  let activeTurnId: string | null = null
  let initialTurnRequested = false
  // Set when an approval request of the running turn was declined; cleared by the next turn.
  let approvalDeclined = false
  return listenCodexAppServer(appServerId, (event) => {
    const method = typeof event.method === 'string' ? event.method : ''
    const params =
      event.params && typeof event.params === 'object'
        ? (event.params as Record<string, unknown>)
        : {}
    const result =
      event.result && typeof event.result === 'object'
        ? (event.result as Record<string, unknown>)
        : {}
    const thread =
      result.thread && typeof result.thread === 'object'
        ? (result.thread as Record<string, unknown>)
        : null
    const threadId =
      typeof thread?.id === 'string'
        ? thread.id
        : typeof params.threadId === 'string'
          ? params.threadId
          : null
    if (threadId)
      set((state) => ({
        nodes: state.nodes.map((item) => (item.id === node.id ? { ...item, threadId } : item)),
      }))
    if (method === 'item/agentMessage/delta') {
      const delta = typeof params.delta === 'string' ? params.delta : ''
      turnOutput += delta
      set((state) => ({
        nodes: state.nodes.map((item) =>
          item.id === node.id
            ? {
                ...item,
                status: approvalDeclined ? 'blocked' : 'working',
                lastMessage: delta || item.lastMessage,
                output: `${item.output ?? ''}${delta}`.slice(-16000),
              }
            : item,
        ),
      }))
    }
    if (method === 'turn/started') {
      approvalDeclined = false
      const turn =
        params.turn && typeof params.turn === 'object'
          ? (params.turn as Record<string, unknown>)
          : null
      const startedTurnId = typeof turn?.id === 'string' ? turn.id : null
      if (startedTurnId) {
        activeTurnId = startedTurnId
        set((state) => ({
          nodes: state.nodes.map((item) =>
            item.id === node.id ? { ...item, turnId: startedTurnId, status: 'working' } : item,
          ),
        }))
      }
    }
    if (method === 'turn/completed') {
      const completedTurn =
        params.turn && typeof params.turn === 'object'
          ? (params.turn as Record<string, unknown>)
          : null
      const completedTurnId = typeof completedTurn?.id === 'string' ? completedTurn.id : null
      if (activeTurnId && completedTurnId && completedTurnId !== activeTurnId) return
      const reply = turnOutput.trim()
      const parent = get().nodes.find((item) => item.id === node.parentId)
      if (reply && parent?.ptyId) {
        const relay = `[Alethe reply from ${node.label}] ${reply}`
        void writeAgentMessage(parent.ptyId, relay).catch((error) =>
          console.error('[sandbox] worker reply relay failed', error),
        )
        set((state) => ({
          messages: [
            ...state.messages,
            {
              id: nanoid(),
              from: node.id,
              to: parent.id,
              text: reply,
              createdAt: Date.now(),
              state: 'delivered' as const,
            },
          ].slice(-80),
        }))
      }
      turnOutput = ''
      activeTurnId = null
      set((state) => ({
        nodes: state.nodes.map((item) =>
          item.id === node.id
            ? {
                ...item,
                status: approvalDeclined ? 'blocked' : 'idle',
                output: `${item.output ?? ''}\n\n[Alethe] Turn completed. Ready for another message.\n`,
              }
            : item,
        ),
      }))
    }
    // This node has no UI to answer an approval, so the policy answers: bypass accepts,
    // ask declines and leaves the worker visibly blocked.
    const approval = codexApprovalAnswer(method, permissionMode)
    if (approval) {
      const requestId = event.id
      if (requestId !== undefined)
        void codexAppServerSend(appServerId, {
          id: requestId,
          result: { decision: approval.decision },
        }).catch((error) =>
          console.error('[sandbox] failed to answer Codex approval request', error),
        )
      if (approval.decision === 'decline') {
        approvalDeclined = true
        const notice = translate(
          getLocale(),
          approval.kind === 'command'
            ? 'sandbox.approvalDeclinedCommand'
            : 'sandbox.approvalDeclinedFileChange',
        )
        set((state) => ({
          nodes: state.nodes.map((item) =>
            item.id === node.id
              ? {
                  ...item,
                  status: 'blocked',
                  lastMessage: notice,
                  output: `${item.output ?? ''}\n\n[Alethe] ${notice}\n`,
                }
              : item,
          ),
        }))
      }
    }
    if (event.id === 2 && threadId && task && !initialTurnRequested) {
      initialTurnRequested = true
      const requestId = nextRequestId++
      void codexAppServerSend(appServerId, {
        id: requestId,
        method: 'turn/start',
        params: codexTurnStartParams(threadId, task, permissionMode),
      }).catch((error) => console.error('[sandbox] app-server turn failed', error))
    }
    if (event.type === 'transport_error' || event.type === 'transport_closed') {
      set((state) => ({
        nodes: state.nodes.map((item) =>
          item.id === node.id
            ? {
                ...item,
                status: 'error',
                lastMessage: 'Codex app-server connection closed',
                output: `${item.output ?? ''}\n\n[Alethe] Codex connection closed.\n`,
              }
            : item,
        ),
      }))
    }
  })
}
