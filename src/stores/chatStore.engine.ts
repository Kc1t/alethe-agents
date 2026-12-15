/** Turn delivery and agent-process engine of the chat store, built once inside its closure. */
import type { StoreApi } from 'zustand'

import { agentLabel } from '../lib/agents/agentProviders'
import { aletheAction } from '../lib/chat/chatOrchestration'
import { isShellInput, shellRunsBefore, withShellContext } from '../lib/chat/chatShell'
import {
  applyClaudeEvent,
  applyCodexEvent,
  applyProcessExit,
  type ChatLive,
  codexCommandText,
  codexTurnsToMessages,
  IDLE_LIVE,
  titleFromPrompt,
} from '../lib/chat/chatStream'
import { getLocale, translate } from '../lib/i18n'
import { notifyAgentDone } from '../lib/platform/notifications'
import {
  type ChatExit,
  chatReadImage,
  chatSend,
  chatStart,
  chatStop,
  chatWrite,
  listenChatEvents,
  listenChatExit,
} from '../lib/tauri'
import type { ChatApproval, ChatAttachment, ChatConversation } from '../lib/types'
import { loadClaudeUsage } from '../lib/usage/claudeUsageCache'
import {
  approvalDetail,
  claudeQuestions,
  codexQuestions,
  skipsApproval,
  switchesLive,
  text,
} from './chatStore.approvals'
import { API_IMAGE_LIMIT, CANCELLED, THREAD_REQUEST_ID } from './chatStore.constants'
import {
  chatHooksSettings,
  chatMcpConfigs,
  codexApprovalPolicy,
  codexPlanner,
  codexThreadParams,
  liveOf,
  mentionedSkills,
  newCodexLink,
} from './chatStore.helpers'
import { codexLinks, detach, listeners, processes, starting } from './chatStore.runtime'
import { createShellRunner } from './chatStore.shell'
import { isStreamDelta, type StreamQueue } from './chatStore.streamQueue'
import type { ChatPaneKey, ChatState } from './chatStore.types'
import { useUiStore } from './uiStore'

/** Store closure mutators the chat engine and the action slices run on. */
export type ChatEngineCtx = {
  set: StoreApi<ChatState>['setState']
  get: () => ChatState
  update: StreamQueue<ChatConversation, ChatLive>['update']
  updateStream: StreamQueue<ChatConversation, ChatLive>['push']
}

/** Turn delivery, approvals and agent-process plumbing shared by the chat actions. */
export type ChatEngine = {
  deliverTurn: (
    conversationId: string,
    prompt: string,
    attachments: ChatAttachment[],
    pane?: ChatPaneKey | null,
  ) => Promise<void>
  paneShowing: (id: string) => ChatPaneKey | null
  isWatching: (id: string) => boolean
  notifyTurnDone: (id: string) => void
  addApproval: (id: string, approval: ChatApproval) => void
  dropApproval: (id: string, requestId: string | number) => void
  syncCommands: (cwd: string, raw: unknown) => void
  claudeControl: (id: string, request: Record<string, unknown>) => Promise<boolean>
  flushQueue: (id: string) => void
  failTurn: (id: string, reason: string) => void
  setPaneError: (pane: ChatPaneKey, error: string | null) => void
  openInFocused: (id: string | null) => void
  onCodexMessage: (id: string, message: Record<string, unknown>) => void
  ensureProcess: (conv: ChatConversation) => Promise<void>
  deliver: (conv: ChatConversation, prompt: string, attachments: ChatAttachment[]) => Promise<void>
}

/** Everything an action slice reaches through the store closure. */
export type ChatSliceCtx = ChatEngineCtx & ChatEngine & { scheduleSave: () => void }

export function createChatEngine({ set, get, update, updateStream }: ChatEngineCtx): ChatEngine {
  const runShell = createShellRunner({ get, update })
  const deliverTurn = async (
    conversationId: string,
    prompt: string,
    attachments: ChatAttachment[],
    pane: ChatPaneKey | null = null,
  ) => {
    if (isShellInput(prompt)) return runShell(conversationId, prompt)
    const now = Date.now()
    update(conversationId, (conv) => ({
      conv: {
        ...conv,
        ...(conv.untitled ? { title: titleFromPrompt(prompt), untitled: undefined } : {}),
        updatedAt: now,
        openedInTerminalAt: undefined,
        messages: [
          ...conv.messages,
          {
            role: 'user',
            id: `u-${now}`,
            text: prompt,
            at: now,
            attachments: attachments.length > 0 ? attachments : undefined,
          },
          {
            role: 'assistant',
            id: `a-${now}`,
            blocks: [],
            model: conv.resolvedModel,
            startedAt: now,
          },
        ],
      },
      live: { ...IDLE_LIVE, busy: true },
    }))
    const conv = get().conversations.find((item) => item.id === conversationId)
    if (!conv) return
    try {
      await ensureProcess(conv)
      const handoff = conv.handoff && !conv.handoff.delivered ? conv.handoff : null
      const asked = withShellContext(prompt, shellRunsBefore(conv.messages, `u-${now}`))
      const outgoing = handoff ? `${handoff.context}\n\n---\n\n${asked}` : asked
      await deliver(conv, outgoing, attachments)
      if (handoff) {
        update(conversationId, (current, live) => ({
          conv: current.handoff
            ? { ...current, handoff: { ...current.handoff, delivered: true } }
            : current,
          live,
        }))
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (message === CANCELLED) return
      const errorPane = pane ?? paneShowing(conversationId)
      if (errorPane !== null) setPaneError(errorPane, message)
      failTurn(conversationId, message)
    }
  }

  const paneShowing = (id: string): ChatPaneKey | null => {
    const index = get().panes.indexOf(id)
    if (index >= 0) return index
    return Object.keys(get().gridPanes).find((key) => get().gridPanes[key] === id) ?? null
  }

  const isWatching = (id: string) =>
    ((useUiStore.getState().activeView === 'chat' && get().panes.includes(id)) ||
      (useUiStore.getState().activeView === 'workspace' &&
        Object.values(get().gridPanes).includes(id))) &&
    document.visibilityState === 'visible' &&
    document.hasFocus()

  const notifyTurnDone = (id: string) => {
    const conv = get().conversations.find((item) => item.id === id)
    const last = conv?.messages.at(-1)
    if (!conv || last?.role !== 'assistant' || last.interrupted) return
    if (isWatching(id)) return
    const locale = getLocale()
    const reply = last.blocks
      .filter((block) => block.kind === 'text')
      .map((block) => (block.kind === 'text' ? block.text : ''))
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim()
    const body = last.error
      ? `${conv.title} · ${last.error}`
      : reply
        ? `${conv.title} · ${reply.slice(0, 140)}`
        : conv.title
    void notifyAgentDone(
      translate(locale, 'notif.agentDoneTitle', { agent: agentLabel(conv.agent) }),
      body,
      { agent: conv.agent },
    )
  }

  const addApproval = (id: string, approval: ChatApproval) => {
    set((state) => ({
      approvals: {
        ...state.approvals,
        [id]: [...(state.approvals[id] ?? []), { ...approval, at: approval.at ?? Date.now() }],
      },
    }))
    const conv = get().conversations.find((item) => item.id === id)
    if (!conv || isWatching(id)) return
    const locale = getLocale()
    void notifyAgentDone(
      translate(locale, 'chatMode.approval.asks', {
        agent: agentLabel(approval.agent),
        tool: approval.tool,
      }),
      `${conv.title} · ${approval.detail.slice(0, 140)}`,
      { agent: approval.agent },
    )
  }

  const dropApproval = (id: string, requestId: string | number) =>
    set((state) => ({
      approvals: {
        ...state.approvals,
        [id]: (state.approvals[id] ?? []).filter((item) => item.requestId !== requestId),
      },
    }))

  const syncCommands = (cwd: string, raw: unknown) => {
    const catalog = get().catalogs[cwd]
    if (!catalog || typeof catalog === 'string' || !Array.isArray(raw)) return
    const commands = raw.flatMap((item) => {
      const record = (item ?? {}) as Record<string, unknown>
      const name = text(record.name)
      return name
        ? [{ name, description: text(record.description), argumentHint: text(record.argumentHint) }]
        : []
    })
    if (commands.length === 0) return
    set((state) => ({ catalogs: { ...state.catalogs, [cwd]: { ...catalog, commands } } }))
  }

  const claudeControl = async (id: string, request: Record<string, unknown>) => {
    const running = processes.get(id)
    const conv = get().conversations.find((item) => item.id === id)
    if (!running || conv?.agent !== 'claude') return false
    try {
      await chatWrite(id, {
        type: 'control_request',
        request_id: `ctl-${Date.now().toString(36)}`,
        request,
      })
      return true
    } catch {
      return false
    }
  }

  const flushQueue = (id: string) => {
    const [first, ...rest] = get().queued[id] ?? []
    if (!first || liveOf(get(), id).busy) return
    const last = get()
      .conversations.find((item) => item.id === id)
      ?.messages.at(-1)
    if (last?.role === 'assistant' ? last.interrupted : last?.shell?.status === 'cancelled') return
    set((state) => ({ queued: { ...state.queued, [id]: rest } }))
    void deliverTurn(id, first.text, first.attachments)
  }

  const failTurn = (id: string, reason: string) =>
    update(id, (conv, live) =>
      applyProcessExit(conv, { ...live, stderr: reason }, null, Date.now()),
    )

  const setPaneError = (pane: ChatPaneKey, error: string | null) =>
    set((state) => ({ errors: { ...state.errors, [pane]: error } }))

  const openInFocused = (id: string | null) =>
    set((state) => {
      const focused = state.focusedPane
      if (typeof focused === 'string') {
        if (id === null) return state
        return {
          gridPanes: { ...state.gridPanes, [focused]: id },
          errors: { ...state.errors, [focused]: null },
        }
      }
      if (id !== null) {
        const already = state.panes.indexOf(id)
        if (already >= 0) return { focusedPane: already }
      }
      const panes = [...state.panes]
      panes[focused] = id
      return { panes, errors: { ...state.errors, [focused]: null } }
    })

  const onCodexMessage = (id: string, message: Record<string, unknown>) => {
    const link = codexLinks.get(id)
    const requestId = message.id
    const method = typeof message.method === 'string' ? message.method : null
    if (requestId !== undefined && method) {
      const conv = get().conversations.find((item) => item.id === id)
      const params = (message.params ?? {}) as Record<string, unknown>
      const approvable =
        method === 'item/commandExecution/requestApproval' ||
        method === 'item/fileChange/requestApproval'
      if (method === 'item/tool/requestUserInput') {
        const questions = codexQuestions(params)
        addApproval(id, {
          requestId: requestId as string | number,
          agent: 'codex',
          tool: 'AskUserQuestion',
          detail: questions.map((question) => question.question).join('\n'),
          input: params,
          questions,
        })
        return
      }
      if (approvable && conv?.permissionMode === 'default') {
        const isCommand = method.includes('commandExecution')
        const command = codexCommandText(params.command)
        addApproval(id, {
          requestId: requestId as string | number,
          agent: 'codex',
          tool: isCommand ? 'Bash' : 'Edit',
          detail: command || text(params.reason) || text(params.grantRoot) || method,
          input: params,
        })
        return
      }
      if (approvable) {
        const decision = conv?.permissionMode === 'bypassPermissions' ? 'accept' : 'decline'
        void chatWrite(id, { id: requestId, result: { decision } })
        return
      }
      void chatWrite(id, {
        id: requestId,
        error: { code: -32601, message: `${method} is not supported in Alethe chat` },
      })
      return
    }
    if (requestId === THREAD_REQUEST_ID && link) {
      const error = message.error as { message?: string } | undefined
      if (error) {
        link.reject(new Error(error.message ?? 'codex did not open the thread'))
        return
      }
      const result = (message.result ?? {}) as {
        thread?: { id?: string; turns?: unknown[]; name?: string | null; preview?: string }
        model?: string
      }
      const threadId = result.thread?.id
      if (!threadId) {
        link.reject(new Error('codex did not return a thread'))
        return
      }
      link.threadId = threadId
      update(id, (conv, live) => {
        const resumed = {
          ...conv,
          sessionId: threadId,
          resolvedModel: result.model ?? conv.resolvedModel,
        }
        const turns = result.thread?.turns ?? []
        if (conv.messages.length > 0 || turns.length === 0) return { conv: resumed, live }
        const history = { ...resumed, ...codexTurnsToMessages(resumed, turns) }
        const firstPrompt = history.messages.find((item) => item.role === 'user')
        const untitled = conv.title === conv.sessionId?.slice(0, 8)
        const title =
          untitled && (result.thread?.name || firstPrompt)
            ? (result.thread?.name ??
              titleFromPrompt(firstPrompt?.role === 'user' ? firstPrompt.text : ''))
            : conv.title
        return { conv: { ...history, title }, live }
      })
      link.resolve(threadId)
      return
    }
    const waiter =
      typeof requestId === 'number' && !method ? link?.waiting.get(requestId) : undefined
    if (waiter && typeof requestId === 'number') {
      link?.waiting.delete(requestId)
      if (message.error) {
        waiter.reject(new Error((message.error as { message?: string }).message ?? 'failed'))
      } else {
        waiter.resolve()
      }
      return
    }
    if (typeof requestId === 'number' && !method && message.error) {
      const error = message.error as { message?: string }
      failTurn(id, error.message ?? 'codex refused the turn')
      return
    }
    const apply = isStreamDelta('codex', message) ? updateStream : update
    apply(id, (current, live) => applyCodexEvent(current, live, message, Date.now()))
  }

  const ensureProcess = async (conv: ChatConversation) => {
    const running = processes.get(conv.id)
    if (
      running &&
      running.model === conv.model &&
      running.permissionMode === conv.permissionMode &&
      (conv.agent === 'codex' || running.effort === (conv.effort ?? ''))
    )
      return
    const token = { cancelled: false }
    starting.set(conv.id, token)
    if (running) {
      detach(conv.id)
      await chatStop(conv.id)
    }
    const isCodex = conv.agent === 'codex'
    if (isCodex) codexLinks.set(conv.id, newCodexLink())
    let pid: number | null = null
    let earlyExit: ChatExit | null = null
    const onExit = ({ code }: ChatExit) => {
      detach(conv.id)
      update(conv.id, (current, live) => applyProcessExit(current, live, code, Date.now()))
    }
    const unlistenEvent = await listenChatEvents(conv.id, (event) => {
      if (isCodex) {
        onCodexMessage(conv.id, event)
        return
      }
      if (event.type === 'control_request') {
        const request = (event.request ?? {}) as Record<string, unknown>
        if (request.subtype === 'can_use_tool') {
          const input = (request.input ?? {}) as Record<string, unknown>
          const tool = text(request.tool_name) || 'Tool'
          const mode = get().conversations.find((item) => item.id === conv.id)?.permissionMode
          // The offer only shows a card the person answers, so asking first would ask twice
          if (aletheAction(tool) === 'offer_chat' || skipsApproval(mode, tool)) {
            void chatWrite(conv.id, {
              type: 'control_response',
              response: {
                subtype: 'success',
                request_id: text(event.request_id),
                response: { behavior: 'allow', updatedInput: input },
              },
            }).catch(() => undefined)
            return
          }
          addApproval(conv.id, {
            requestId: text(event.request_id),
            agent: 'claude',
            tool,
            detail: approvalDetail(input, text(request.description) || tool),
            input,
            suggestions: Array.isArray(request.permission_suggestions)
              ? request.permission_suggestions
              : undefined,
            questions: tool === 'AskUserQuestion' ? claudeQuestions(input) : undefined,
          })
        }
        return
      }
      if (event.type === 'control_cancel_request') {
        dropApproval(conv.id, text(event.request_id))
        return
      }
      if (event.type === 'system' && event.subtype === 'commands_changed') {
        syncCommands(conv.cwd, event.commands)
        return
      }
      const wasBusy = liveOf(get(), conv.id).busy
      const apply = isStreamDelta('claude', event) ? updateStream : update
      apply(conv.id, (current, live) => applyClaudeEvent(current, live, event, Date.now()))
      const running = processes.get(conv.id)
      const mode = get().conversations.find((item) => item.id === conv.id)?.permissionMode
      if (running && mode && switchesLive(mode) && event.type === 'system')
        running.permissionMode = mode
      if (wasBusy && event.type === 'result') void loadClaudeUsage(true)
    })
    // A restarted chat reuses the event names, so a late exit from the old process must not count
    const unlistenExit = await listenChatExit(conv.id, (payload) => {
      if (pid === null) earlyExit = payload
      else if (payload.pid === undefined || payload.pid === pid) onExit(payload)
    })
    listeners.set(conv.id, [unlistenEvent, unlistenExit])
    try {
      pid = await chatStart({
        id: conv.id,
        agent: conv.agent,
        cwd: conv.cwd,
        model: conv.model || null,
        permissionMode: conv.permissionMode,
        resumeSessionId: isCodex ? null : conv.sessionId,
        resumeAt: isCodex ? null : (conv.resumeAt ?? null),
        effort: isCodex ? null : conv.effort || null,
        mcpConfigs: isCodex ? [] : await chatMcpConfigs(conv),
        plannerId: isCodex ? await codexPlanner(conv) : null,
        settingsPath: isCodex ? null : await chatHooksSettings(conv),
      })
      const exited = earlyExit as ChatExit | null
      if (exited && (exited.pid === undefined || exited.pid === pid)) {
        onExit(exited)
        throw new Error('process ended')
      }
      if (token.cancelled) throw new Error(CANCELLED)
      if (isCodex) {
        await chatWrite(conv.id, {
          id: 1,
          method: 'initialize',
          params: {
            clientInfo: { name: 'alethe-chat', title: 'Alethe', version: '1' },
            capabilities: { experimentalApi: true },
          },
        })
        await chatWrite(conv.id, { method: 'initialized' })
        await chatWrite(conv.id, {
          id: THREAD_REQUEST_ID,
          method: conv.sessionId ? 'thread/resume' : 'thread/start',
          params: codexThreadParams(conv),
        })
      }
    } catch (error) {
      detach(conv.id)
      if (token.cancelled) void chatStop(conv.id)
      throw error
    } finally {
      if (starting.get(conv.id) === token) starting.delete(conv.id)
    }
    processes.set(conv.id, {
      model: conv.model,
      permissionMode: conv.permissionMode,
      effort: conv.effort ?? '',
    })
  }

  const deliver = async (conv: ChatConversation, prompt: string, attachments: ChatAttachment[]) => {
    const images: { attachment: ChatAttachment; data?: { mime: string; data: string } }[] = []
    const listed: ChatAttachment[] = []
    for (const attachment of attachments) {
      if (!attachment.image) continue
      if (conv.agent === 'codex') {
        images.push({ attachment })
        continue
      }
      try {
        const data = await chatReadImage(attachment.path)
        // The API caps an image at 5 MB of base64; bigger ones go as a path the agent reads itself
        if (data.data.length > API_IMAGE_LIMIT) listed.push(attachment)
        else images.push({ attachment, data })
      } catch {
        listed.push(attachment)
      }
    }
    const paths = [...attachments.filter((item) => !item.image), ...listed].map((item) => item.path)
    const text =
      paths.length > 0
        ? `${prompt}\n\nAttached files (read them from disk):\n${paths.map((path) => `- ${path}`).join('\n')}`
        : prompt
    if (conv.agent !== 'codex') {
      await chatSend(conv.id, [
        { type: 'text', text },
        ...images.flatMap(({ data }) =>
          data
            ? [
                {
                  type: 'image',
                  source: { type: 'base64', media_type: data.mime, data: data.data },
                },
              ]
            : [],
        ),
      ])
      return
    }
    const link = codexLinks.get(conv.id)
    if (!link) throw new Error('codex is not running')
    const threadId = await link.ready
    link.nextRequest += 1
    await chatWrite(conv.id, {
      id: link.nextRequest,
      method: 'turn/start',
      params: {
        threadId,
        input: [
          { type: 'text', text },
          ...images.map(({ attachment }) => ({ type: 'localImage', path: attachment.path })),
          ...mentionedSkills(prompt, get().codexSkills ?? []).map((skill) => ({
            type: 'skill',
            name: skill.name,
            path: skill.path,
          })),
        ],
        approvalPolicy: codexApprovalPolicy(conv),
        ...(conv.effort ? { effort: conv.effort } : {}),
      },
    })
  }

  return {
    deliverTurn,
    paneShowing,
    isWatching,
    notifyTurnDone,
    addApproval,
    dropApproval,
    syncCommands,
    claudeControl,
    flushQueue,
    failTurn,
    setPaneError,
    openInFocused,
    onCodexMessage,
    ensureProcess,
    deliver,
  }
}
