/** Sending, approvals, queue, rewind and session actions of the chat store. */

import {
  applyProcessExit,
  IDLE_LIVE,
  titleFromPrompt,
  transcriptToMessages,
} from '../lib/chat/chatStream'
import {
  chatInterrupt,
  chatScratchDir,
  chatSessionHistory,
  chatStop,
  chatWrite,
} from '../lib/tauri'
import type { ChatConversation } from '../lib/types'
import { DEFAULT_MODEL } from './chatStore.constants'
import type { ChatSliceCtx } from './chatStore.engine'
import { liveOf, newId, paneConversation } from './chatStore.helpers'
import { cancelStart, codexLinks, detach, processes, starting } from './chatStore.runtime'
import { cancelShellRun } from './chatStore.shell'
import type { ChatState } from './chatStore.types'

type TurnsSlice = Pick<
  ChatState,
  | 'send'
  | 'answerApproval'
  | 'unqueue'
  | 'sendQueued'
  | 'compactCodex'
  | 'rewind'
  | 'interrupt'
  | 'rename'
  | 'reclaim'
  | 'release'
  | 'continueSession'
>

export function createTurnsSlice({
  set,
  get,
  update,
  scheduleSave,
  deliverTurn,
  dropApproval,
  setPaneError,
  openInFocused,
  ensureProcess,
  flushQueue,
  sendQueuedNow,
  acp,
}: ChatSliceCtx): TurnsSlice {
  return {
    send: async (pane, text, attachments = []) => {
      const prompt = text.trim()
      if (!prompt) return
      setPaneError(pane, null)
      let id = paneConversation(get(), pane)
      if (!id) {
        const target = get().draftTarget
        if (!target || typeof pane === 'string') return
        id = newId()
        const cwd = 'scratch' in target ? await chatScratchDir(id) : target.cwd
        const now = Date.now()
        const conv: ChatConversation = {
          id,
          agent: get().draftAgent,
          title: titleFromPrompt(prompt),
          cwd,
          projectId: 'scratch' in target ? null : target.projectId,
          model: get().draftModel,
          effort: get().draftEffort || undefined,
          permissionMode: get().draftPermissionMode,
          sessionId: null,
          createdAt: now,
          updatedAt: now,
          messages: [],
        }
        const created = id
        const slot = pane
        set((state) => {
          const panes = [...state.panes]
          panes[slot] = created
          return { conversations: [conv, ...state.conversations], panes }
        })
      }
      const waiting = (get().queued[id]?.length ?? 0) > 0
      // A session still being opened writes its history first, so the message comes after it
      const start = starting.get(id)
      const opening = start && !start.cancelled ? start : null
      if (liveOf(get(), id).busy || waiting || opening) {
        const queuedId = id
        set((state) => ({
          queued: {
            ...state.queued,
            [queuedId]: [
              ...(state.queued[queuedId] ?? []),
              { id: `q-${Date.now()}`, text: prompt, attachments },
            ],
          },
        }))
        if (liveOf(get(), id).busy) return
        if (opening) void opening.settled.then(() => flushQueue(queuedId, true))
        else flushQueue(id, true)
        return
      }
      await deliverTurn(id, prompt, attachments, pane)
    },

    answerApproval: async (conversationId, requestId, answer) => {
      const approval = get().approvals[conversationId]?.find((item) => item.requestId === requestId)
      if (!approval) return
      dropApproval(conversationId, requestId)
      const { decision, message, answers, mode } = answer
      try {
        if (approval.agent === 'opencode') {
          await acp.answer(conversationId, approval, answer)
          return
        }
        if (approval.agent === 'codex') {
          if (approval.questions) {
            const result =
              decision === 'deny'
                ? { answers: {} }
                : {
                    answers: Object.fromEntries(
                      Object.entries(answers ?? {}).map(([key, values]) => [
                        key,
                        { answers: values },
                      ]),
                    ),
                  }
            await chatWrite(conversationId, { id: requestId, result })
            return
          }
          const codexDecision =
            decision === 'allow'
              ? 'accept'
              : decision === 'allowSession'
                ? 'acceptForSession'
                : 'decline'
          await chatWrite(conversationId, { id: requestId, result: { decision: codexDecision } })
          return
        }
        const updatedInput = approval.questions
          ? {
              ...approval.input,
              answers: Object.fromEntries(
                Object.entries(answers ?? {}).map(([key, values]) => [key, values.join(', ')]),
              ),
            }
          : approval.input
        const updatedPermissions = mode
          ? [{ type: 'setMode', mode, destination: 'session' }]
          : decision === 'allowSession'
            ? approval.suggestions
            : undefined
        const response =
          decision === 'deny'
            ? { behavior: 'deny', message: message?.trim() || 'The user declined this action.' }
            : {
                behavior: 'allow',
                updatedInput,
                ...(updatedPermissions ? { updatedPermissions } : {}),
              }
        if (mode && decision !== 'deny') {
          const running = processes.get(conversationId)
          if (running) running.permissionMode = mode
          update(conversationId, (conv, live) => ({
            conv: { ...conv, permissionMode: mode },
            live,
          }))
        }
        await chatWrite(conversationId, {
          type: 'control_response',
          response: { subtype: 'success', request_id: requestId, response },
        })
      } catch (error) {
        console.warn('[chat] approval answer failed', error)
      }
    },

    sendQueued: sendQueuedNow,

    unqueue: (conversationId, queuedId) =>
      set((state) => ({
        queued: {
          ...state.queued,
          [conversationId]: (state.queued[conversationId] ?? []).filter(
            (item) => item.id !== queuedId,
          ),
        },
      })),

    compactCodex: async (conversationId) => {
      const conv = get().conversations.find((item) => item.id === conversationId)
      if (!conv || conv.agent !== 'codex' || liveOf(get(), conversationId).busy) return
      if (!codexLinks.get(conversationId)) await ensureProcess(conv)
      const link = codexLinks.get(conversationId)
      if (!link) return
      const threadId = await link.ready
      link.nextRequest += 1
      const request = link.nextRequest
      const done = new Promise<void>((resolve, reject) =>
        link.waiting.set(request, { resolve, reject }),
      )
      await chatWrite(conversationId, {
        id: request,
        method: 'thread/compact/start',
        params: { threadId },
      })
      await done
    },

    rewind: async (conversationId, messageId) => {
      const conv = get().conversations.find((item) => item.id === conversationId)
      if (!conv || conv.agent === 'opencode' || liveOf(get(), conversationId).busy) return null
      const index = conv.messages.findIndex((message) => message.id === messageId)
      const target = conv.messages[index]
      if (index < 0 || target?.role !== 'user') return null
      const kept = conv.messages.slice(0, index)
      if (conv.agent === 'codex') {
        if (!target.turnId) return null
        const link = codexLinks.get(conversationId)
        if (!link) await ensureProcess(conv)
        const ready = codexLinks.get(conversationId)
        if (!ready) return null
        const threadId = await ready.ready
        ready.nextRequest += 1
        const request = ready.nextRequest
        // Trim the UI only once Codex confirms, or the next turn would still see the dropped turns
        const reverted = new Promise<void>((resolve, reject) =>
          ready.waiting.set(request, { resolve, reject }),
        )
        await chatWrite(conversationId, {
          id: request,
          method: 'thread/revert',
          params: { threadId, beforeTurnId: target.turnId },
        })
        await reverted
      } else {
        const previous = [...kept].reverse().find((message) => message.role === 'assistant')
        const resumeAt = previous?.role === 'assistant' ? previous.lastUuid : undefined
        // Shell runs alone never reached the agent: rewinding to them starts a new session
        if (previous && !resumeAt) return null
        if (processes.has(conversationId)) {
          detach(conversationId)
          await chatStop(conversationId)
        }
        update(conversationId, (current, live) => ({
          conv: {
            ...current,
            sessionId: previous ? current.sessionId : null,
            resumeAt,
          },
          live,
        }))
      }
      update(conversationId, (current) => ({
        conv: { ...current, messages: kept, context: undefined, updatedAt: Date.now() },
        live: IDLE_LIVE,
      }))
      set((state) => ({ approvals: { ...state.approvals, [conversationId]: [] } }))
      return target.text
    },

    interrupt: async (id) => {
      if (cancelShellRun(id)) return
      const live = liveOf(get(), id)
      if (!live.busy) return
      if (cancelStart(id)) {
        update(id, (current, state) => applyProcessExit(current, state, null, Date.now()))
        return
      }
      const conv = get().conversations.find((item) => item.id === id)
      try {
        if (conv?.agent === 'codex') {
          const link = codexLinks.get(id)
          if (!link?.threadId || !live.turnId) throw new Error('no turn to interrupt')
          link.nextRequest += 1
          await chatWrite(id, {
            id: link.nextRequest,
            method: 'turn/interrupt',
            params: { threadId: link.threadId, turnId: live.turnId },
          })
        } else {
          update(id, (conv, state) => ({ conv, live: { ...state, interrupting: true } }))
          await (conv?.agent === 'opencode' ? acp.cancel(id) : chatInterrupt(id))
        }
      } catch {
        detach(id)
        await chatStop(id)
        update(id, (current, state) => applyProcessExit(current, state, null, Date.now()))
      }
    },

    rename: (id, title) => {
      const next = title.trim()
      if (!next) return
      update(id, (conv, live) => ({ conv: { ...conv, title: next, untitled: undefined }, live }))
    },

    reclaim: (id) =>
      update(id, (conv, live) => ({ conv: { ...conv, openedInTerminalAt: undefined }, live })),

    release: async (id) => {
      if (processes.has(id)) {
        detach(id)
        await chatStop(id)
      }
      update(id, (conv, live) => ({
        conv: { ...conv, openedInTerminalAt: Date.now() },
        live: { ...IDLE_LIVE, stderr: live.stderr },
      }))
    },

    continueSession: async ({ agent, cwd, projectId, sessionId, title }, show = true) => {
      await get().load()
      const existing = get().conversations.find((conv) => conv.sessionId === sessionId)
      if (existing) {
        if (show) openInFocused(existing.id)
        return existing.id
      }
      const id = newId()
      const now = Date.now()
      const base: ChatConversation = {
        id,
        agent,
        title: title?.trim() || sessionId.slice(0, 8),
        cwd,
        projectId,
        model: DEFAULT_MODEL[agent],
        permissionMode: get().draftPermissionMode,
        sessionId,
        createdAt: now,
        updatedAt: now,
        messages: [],
      }
      if (agent !== 'claude') {
        set((state) => ({ conversations: [base, ...state.conversations] }))
        if (show) openInFocused(id)
        scheduleSave()
        void ensureProcess(base).catch((error) => console.warn('[chat] resume failed', error))
        return id
      }
      let conv = base
      try {
        const lines = await chatSessionHistory(cwd, sessionId)
        conv = { ...base, ...transcriptToMessages(base, lines) }
      } catch (error) {
        console.warn('[chat] session history unavailable', error)
      }
      if (!title) {
        const firstPrompt = conv.messages.find((message) => message.role === 'user')
        if (firstPrompt?.role === 'user')
          conv = { ...conv, title: titleFromPrompt(firstPrompt.text) }
      }
      set((state) => ({ conversations: [conv, ...state.conversations] }))
      if (show) openInFocused(id)
      scheduleSave()
      return id
    },
  }
}
