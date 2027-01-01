/** Runs a chat on an agent that speaks the Agent Client Protocol: OpenCode, as `opencode acp`. */
import { aletheAction } from '../lib/chat/chatOrchestration'
import {
  acpModel,
  acpModelName,
  acpTool,
  applyAcpModel,
  applyAcpUpdate,
  finishAcpTurn,
  replayAcpUpdate,
  settleAcpDraft,
  titleFromPrompt,
} from '../lib/chat/chatStream'
import { closeTurnAt } from '../lib/chat/chatStream.turns'
import { comboOf, isCombo, sessionModel } from '../lib/chat/freewayCombo'
import { chatEditsInside, chatWrite } from '../lib/tauri'
import type { ChatApproval, ChatConversation } from '../lib/types'
import {
  acpFormResult,
  acpModeAllows,
  acpPermissionResult,
  acpQuestions,
} from './chatStore.acpAnswers'
import { approvalDetail, text } from './chatStore.approvals'
import { ACP_GUARD_MISSING, ACP_GUARD_TIMEOUT_MS, CANCELLED } from './chatStore.constants'
import type { ChatEngine, ChatEngineCtx } from './chatStore.engine'
import { acpLinks } from './chatStore.runtime'
import type { AcpLink, ApprovalAnswer } from './chatStore.types'

type Json = Record<string, unknown>

/** The command the bridge plugin of Alethe adds once it guards the permissions of the session. */
const GUARD_COMMAND = 'alethe-guard'
const PLAN_MODE = 'plan'
const BUILD_MODE = 'build'
const DEFAULT_EFFORT = 'default'
const METHOD_NOT_FOUND = -32601
const COMBO_TIMEOUT_MS = 2000
const COMBO_POLL_MS = 50
/** Updates that write in the thread, and so belong to a turn. */
const TURN_UPDATES = new Set(['agent_message_chunk', 'agent_thought_chunk', 'tool_call'])

type AcpCtx = ChatEngineCtx &
  Pick<ChatEngine, 'addApproval' | 'dropApproval' | 'failTurn' | 'deliverTurn'>

export type AcpClient = {
  /** Before the process starts, so nothing it says first is lost. */
  begin: (id: string) => void
  /** Opens the session of a process that has just started, and applies the choices of the chat. */
  open: (conv: ChatConversation) => Promise<void>
  /** Brings a running session to the model, effort and mode the chat is on now. */
  apply: (conv: ChatConversation) => Promise<void>
  onMessage: (id: string, message: Json) => void
  prompt: (conv: ChatConversation, content: Json[]) => Promise<void>
  /** Hands a message to the running turn; rejects when no turn took it. */
  steer: (conv: ChatConversation, content: Json[]) => Promise<void>
  cancel: (id: string) => Promise<void>
  answer: (id: string, approval: ChatApproval, answer: ApprovalAnswer) => Promise<void>
}

function records(value: unknown): Json[] {
  return Array.isArray(value) ? value.filter((item) => item && typeof item === 'object') : []
}

export function newAcpLink(): AcpLink {
  return {
    sessionId: null,
    nextRequest: 0,
    waiting: new Map(),
    guarded: false,
    guardWaiters: new Set(),
    checking: new Set(),
    options: [],
    model: null,
    combo: undefined,
    firstModel: '',
    firstMode: BUILD_MODE,
    effortSet: false,
    replaying: false,
    inTurn: false,
    followUp: null,
  }
}

function currentValue(link: AcpLink, option: string): string {
  return text(link.options.find((item) => item.id === option)?.currentValue)
}

function offers(link: AcpLink, option: string, value: string): boolean {
  const item = link.options.find((entry) => entry.id === option)
  return records(item?.options).some((entry) => entry.value === value)
}

export function createAcpClient({
  set,
  get,
  update,
  updateStream,
  addApproval,
  dropApproval,
  failTurn,
  deliverTurn,
}: AcpCtx): AcpClient {
  const conversation = (id: string) => get().conversations.find((item) => item.id === id)

  const linkOf = (id: string): AcpLink => {
    const link = acpLinks.get(id)
    if (!link) throw new Error('chat_not_running')
    return link
  }

  const write = (id: string, message: Json) => chatWrite(id, { jsonrpc: '2.0', ...message })

  const request = (id: string, method: string, params: Json): Promise<Json> => {
    const link = linkOf(id)
    link.nextRequest += 1
    const requestId = link.nextRequest
    return new Promise<Json>((resolve, reject) => {
      link.waiting.set(requestId, { resolve, reject })
      write(id, { id: requestId, method, params }).catch((error) => {
        link.waiting.delete(requestId)
        reject(error instanceof Error ? error : new Error(String(error)))
      })
    })
  }

  const reply = (id: string, requestId: unknown, result: Json) =>
    write(id, { id: requestId, result })

  const onOptions = (id: string, link: AcpLink, raw: unknown) => {
    link.options = records(raw)
    const model = acpModel(link.options)
    const conv = conversation(id)
    if (!model || !conv) return
    const list = link.options.find((option) => option.id === 'model')
    const effort = link.options.find((option) => option.id === 'effort')
    const efforts = records(effort?.options)
      .map((option) => text(option.value))
      .filter((value) => value && value !== DEFAULT_EFFORT)
    set((state) => ({
      openCodeModels: records(list?.options).map((option) => ({
        id: text(option.value),
        name: acpModelName(text(option.name)),
      })),
      openCodeEfforts: { ...state.openCodeEfforts, [conv.model]: efforts },
    }))
    // Freeway swaps it for a real model in a moment
    if (isCombo(model.id)) return
    const change = {
      name: model.name,
      switched: link.inTurn,
      combo: comboOf(conv.model, get().openCodeFreeway)?.name,
    }
    update(id, (current, live) => applyAcpModel(current, live, change, Date.now()))
  }

  const setOption = async (id: string, configId: string, value: string) => {
    const link = linkOf(id)
    const params = { sessionId: link.sessionId, configId, value }
    const result = await request(id, 'session/set_config_option', params)
    onOptions(id, link, result.configOptions)
  }

  const waitForGuard = (link: AcpLink) =>
    new Promise<void>((resolve, reject) => {
      const settle = (done: () => void) => {
        clearTimeout(timer)
        link.guardWaiters.delete(waiter)
        done()
      }
      const waiter = {
        resolve: () => settle(resolve),
        reject: (error: Error) => settle(() => reject(error)),
      }
      const timer = setTimeout(
        () => waiter.reject(new Error(ACP_GUARD_MISSING)),
        ACP_GUARD_TIMEOUT_MS,
      )
      link.guardWaiters.add(waiter)
    })

  /** Without the guard OpenCode runs commands and edits files with nobody asked. */
  const isExposed = (id: string, link: AcpLink) =>
    !link.guarded && conversation(id)?.permissionMode !== 'bypassPermissions'

  const setModel = async (id: string, link: AcpLink, model: string) => {
    // One that has nothing to use is not on offer: the session stays on the model it has, and the
    // next message asks again
    const isSet = await setOption(id, 'model', model).then(
      () => true,
      (error) => {
        if (!isCombo(model)) throw error
        return false
      },
    )
    link.model = isSet ? model : null
    const deadline = Date.now() + COMBO_TIMEOUT_MS
    // Commands such as /compact do not wait for Freeway to pick the real model
    while (isCombo(currentValue(link, 'model')) && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, COMBO_POLL_MS))
    }
  }

  const apply: AcpClient['apply'] = async (conv) => {
    const link = linkOf(conv.id)
    if (isExposed(conv.id, link)) await waitForGuard(link)
    await get().loadOpenCodeFreeway()
    const { openCodeFreeway } = get()
    const model = sessionModel(conv.model, openCodeFreeway) || link.firstModel
    const combo = comboOf(conv.model, openCodeFreeway)
    // A combo that changed is asked for again, or the session could stay on a model it no longer has
    const isSame = model === link.model && JSON.stringify(combo) === JSON.stringify(link.combo)
    link.combo = combo
    if (model && !isSame) await setModel(conv.id, link, model)
    const working = link.firstMode === PLAN_MODE ? BUILD_MODE : link.firstMode
    const mode = conv.permissionMode === 'plan' ? PLAN_MODE : working
    if (mode !== currentValue(link, 'mode')) await setOption(conv.id, 'mode', mode)
    const effort = conv.effort || (link.effortSet ? DEFAULT_EFFORT : '')
    if (effort && effort !== currentValue(link, 'effort') && offers(link, 'effort', effort)) {
      await setOption(conv.id, 'effort', effort)
      link.effortSet = Boolean(conv.effort)
    }
  }

  const finishReplay = (id: string) =>
    update(id, (current, live) => {
      const settled = settleAcpDraft(current, live, Date.now())
      const conv = closeTurnAt(settled.conv, Date.now())
      const first = conv.messages.find((message) => message.role === 'user')
      const unnamed = conv.title === conv.sessionId?.slice(0, 8)
      const title = unnamed && first?.role === 'user' ? titleFromPrompt(first.text) : conv.title
      return { conv: { ...conv, title }, live: settled.live }
    })

  const open: AcpClient['open'] = async (conv) => {
    const { id, cwd } = conv
    const link = linkOf(id)
    await request(id, 'initialize', {
      protocolVersion: 1,
      clientCapabilities: {
        fs: { readTextFile: false, writeTextFile: false },
        terminal: false,
        elicitation: { form: {} },
        session: { compaction: {} },
      },
      clientInfo: { name: 'alethe-chat', title: 'Alethe', version: '1' },
    })
    const params = { cwd, mcpServers: [] }
    let result: Json
    if (conv.sessionId) {
      // The thread is read from the session only when the chat has none of it yet.
      link.replaying = conv.messages.length === 0
      const method = link.replaying ? 'session/load' : 'session/resume'
      result = await request(id, method, { ...params, sessionId: conv.sessionId })
      if (link.replaying) finishReplay(id)
      link.replaying = false
    } else {
      result = await request(id, 'session/new', params)
    }
    const sessionId = conv.sessionId ?? text(result.sessionId)
    if (!sessionId) throw new Error('invalid session id')
    link.sessionId = sessionId
    onOptions(id, link, result.configOptions)
    link.firstModel = currentValue(link, 'model')
    link.model = link.firstModel
    link.firstMode = currentValue(link, 'mode') || BUILD_MODE
    await apply(conv)
    // Not before: one that did not get this far is empty, and the OpenCode of the next try, which
    // may be a newer version, can fail to find it
    update(id, (current, live) => ({ conv: { ...current, sessionId }, live }))
  }

  const onCommands = (id: string, link: AcpLink, raw: unknown) => {
    const commands = records(raw).map((item) => ({
      name: text(item.name),
      description: text(item.description),
      argumentHint: text((item.input as Json | null)?.hint),
    }))
    link.guarded = commands.some((command) => command.name === GUARD_COMMAND)
    if (link.guarded) for (const waiter of [...link.guardWaiters]) waiter.resolve()
    // The plugin left in the middle of a turn; `prompt` says why once OpenCode has stopped
    else if (link.inTurn && isExposed(id, link)) void cancel(id).catch(() => undefined)
    const cwd = conversation(id)?.cwd
    if (cwd === undefined) return
    const shown = commands.filter((command) => command.name && command.name !== GUARD_COMMAND)
    set((state) => ({ openCodeCommands: { ...state.openCodeCommands, [cwd]: shown } }))
  }

  const onUpdate = (id: string, link: AcpLink, change: Json) => {
    const kind = text(change.sessionUpdate)
    if (kind === 'available_commands_update') return onCommands(id, link, change.availableCommands)
    if (kind === 'config_option_update') return onOptions(id, link, change.configOptions)
    const now = Date.now()
    if (link.replaying) {
      update(id, (conv, live) => replayAcpUpdate(conv, live, change, now))
      return
    }
    if (TURN_UPDATES.has(kind) && !link.inTurn) return
    const push = kind.endsWith('_chunk') ? updateStream : update
    push(id, (conv, live) => applyAcpUpdate(conv, live, change, now))
  }

  const askPermission = (id: string, link: AcpLink, requestId: string | number, params: Json) => {
    const call = (params.toolCall ?? {}) as Json
    const tool = acpTool(call)
    const allows = () => {
      const conv = conversation(id)
      return conv ? acpModeAllows(conv.permissionMode, tool, conv.cwd) : false
    }
    const settle = (allowed: boolean) => {
      if (allowed) {
        void reply(id, requestId, acpPermissionResult('allow')).catch(() => undefined)
        return
      }
      addApproval(id, {
        requestId,
        agent: 'opencode',
        tool: tool.name,
        detail: approvalDetail(tool.input, text(call.title) || tool.name),
        input: tool.input,
        diffs: tool.diffs,
      })
    }
    // The offer only shows a card the person answers, so asking first would ask twice
    if (aletheAction(tool.name) === 'offer_chat') return settle(true)
    const conv = conversation(id)
    if (!conv || !allows()) return settle(false)
    if (conv.permissionMode === 'bypassPermissions') return settle(true)
    // Only the disk knows whether a link in the project leads out of it
    link.checking.add(requestId)
    void chatEditsInside(conv.cwd, tool.paths)
      .catch(() => false)
      .then((inside) => {
        // Meanwhile the request may be withdrawn, the process gone or the mode another one
        const isOpen = link.checking.delete(requestId) && acpLinks.get(id) === link
        if (isOpen) settle(inside && allows())
      })
  }

  const askQuestions = (id: string, requestId: string | number, params: Json) => {
    const questions = acpQuestions(params.requestedSchema)
    if (!questions) {
      void reply(id, requestId, { action: 'cancel' }).catch(() => undefined)
      return
    }
    addApproval(id, {
      requestId,
      agent: 'opencode',
      tool: 'AskUserQuestion',
      detail: questions.map((question) => question.question).join('\n'),
      input: params,
      questions,
    })
  }

  const onRequest = (id: string, link: AcpLink, message: Json) => {
    const requestId = message.id as string | number
    const params = (message.params ?? {}) as Json
    if (message.method === 'session/request_permission') askPermission(id, link, requestId, params)
    else if (message.method === 'elicitation/create') askQuestions(id, requestId, params)
    else {
      const error = { code: METHOD_NOT_FOUND, message: `${text(message.method)} is not supported` }
      void write(id, { id: requestId, error }).catch(() => undefined)
    }
  }

  const onMessage: AcpClient['onMessage'] = (id, message) => {
    const link = acpLinks.get(id)
    if (!link) return
    if (message.type === 'stderr') {
      const line = text(message.message)
      if (line) update(id, (conv, live) => ({ conv, live: { ...live, stderr: line } }))
      return
    }
    const params = (message.params ?? {}) as Json
    if (message.method && message.id !== undefined) return onRequest(id, link, message)
    if (message.method === 'session/update')
      return onUpdate(id, link, (params.update ?? {}) as Json)
    if (message.method === '$/cancel_request') {
      link.checking.delete(params.requestId as string | number)
      return dropApproval(id, params.requestId as string | number)
    }
    const waiter = typeof message.id === 'number' ? link.waiting.get(message.id) : undefined
    if (!waiter) return
    link.waiting.delete(message.id as number)
    const error = message.error as { message?: string } | undefined
    if (error) waiter.reject(new Error(error.message ?? 'failed'))
    else waiter.resolve((message.result ?? {}) as Json)
  }

  const sendFollowUp = (id: string, link: AcpLink) => {
    const { followUp } = link
    link.followUp = null
    if (followUp) void deliverTurn(id, followUp, [])
  }

  const prompt: AcpClient['prompt'] = async (conv, content) => {
    const { id } = conv
    const link = linkOf(id)
    // Stopped while the options were applied or the images read: `cancel` closed the reply
    const awaited = conv.messages.at(-1)?.id
    // From the end: ids are made of the time, so two quick turns can share one
    const reply = conversation(id)
      ?.messages.filter((message) => message.id === awaited)
      .at(-1)
    if (reply?.role === 'assistant' && reply.endedAt !== undefined) throw new Error(CANCELLED)
    link.inTurn = true
    link.followUp = null
    update(id, (current, live) => ({ conv: current, live: { ...live, waitingSince: Date.now() } }))
    // The answer only comes when the turn ends, so nothing waits for it here.
    void request(id, 'session/prompt', { sessionId: link.sessionId, prompt: content })
      .then((result) => {
        if (isExposed(id, link)) throw new Error(ACP_GUARD_MISSING)
        return result
      })
      .then(
        (result) => {
          link.inTurn = false
          update(id, (current, live) => finishAcpTurn(current, live, result, Date.now()))
          sendFollowUp(id, link)
        },
        (error: Error) => {
          link.inTurn = false
          // A process that ended has already closed the turn.
          if (acpLinks.get(id) !== link) return
          update(id, (current, live) => settleAcpDraft(current, live, Date.now()))
          failTurn(id, error.message)
        },
      )
  }

  const steer: AcpClient['steer'] = async ({ id }, content) => {
    const link = linkOf(id)
    const params = { sessionId: link.sessionId, prompt: content }
    const { outcome } = await request(id, '_session/steering', params)
    // A turn that ended first leaves the message unread, so it goes again as a prompt
    if (outcome !== 'injected' || !link.inTurn) throw new Error('no turn took the message')
  }

  const cancel: AcpClient['cancel'] = async (id) => {
    const link = linkOf(id)
    const { sessionId, checking } = link
    if (!sessionId) throw new Error('no turn to interrupt')
    if (!link.inTurn) {
      // The prompt has not left yet, and `prompt` does not send it for a reply that is closed
      const stopped = { stopReason: 'cancelled' }
      update(id, (conv, live) => finishAcpTurn(conv, live, stopped, Date.now()))
      return
    }
    link.followUp = null
    const unanswered = [...checking].map((requestId) => ({ requestId, questions: undefined }))
    checking.clear()
    for (const { requestId, questions } of [...unanswered, ...(get().approvals[id] ?? [])]) {
      dropApproval(id, requestId)
      const closed = questions ? { action: 'cancel' } : { outcome: { outcome: 'cancelled' } }
      await reply(id, requestId, closed)
    }
    await write(id, { method: 'session/cancel', params: { sessionId } })
  }

  const answer: AcpClient['answer'] = async (id, approval, { decision, message, answers }) => {
    if (approval.questions) {
      const result =
        decision === 'deny'
          ? { action: 'cancel' }
          : acpFormResult(approval.input.requestedSchema, answers ?? {})
      return reply(id, approval.requestId, result)
    }
    const link = linkOf(id)
    const { inTurn } = link
    // A refusal ends the turn and carries no text, so the reason goes as the next message.
    if (decision === 'deny') link.followUp = message?.trim() || link.followUp
    await reply(id, approval.requestId, acpPermissionResult(decision))
    // A subagent in the background asks also after the turn, and then nothing else would send it
    if (!inTurn) sendFollowUp(id, link)
  }

  return {
    begin: (id) => void acpLinks.set(id, newAcpLink()),
    open,
    apply,
    onMessage,
    prompt,
    steer,
    cancel,
    answer,
  }
}
