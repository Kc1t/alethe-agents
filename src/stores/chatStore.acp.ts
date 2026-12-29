/** Runs a chat on an agent that speaks the Agent Client Protocol: OpenCode, as `opencode acp`. */
import {
  acpModel,
  acpTool,
  applyAcpModel,
  applyAcpUpdate,
  finishAcpTurn,
  replayAcpUpdate,
  settleAcpDraft,
  titleFromPrompt,
} from '../lib/chat/chatStream'
import { closeTurnAt } from '../lib/chat/chatStream.turns'
import { chatWrite } from '../lib/tauri'
import type { ChatApproval, ChatConversation } from '../lib/types'
import {
  acpFormResult,
  acpModeAllows,
  acpPermissionResult,
  acpQuestions,
} from './chatStore.acpAnswers'
import { approvalDetail, text } from './chatStore.approvals'
import { ACP_GUARD_MISSING, ACP_GUARD_TIMEOUT_MS } from './chatStore.constants'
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
  let confirmGuard: () => void = () => undefined
  const guarded = new Promise<void>((resolve) => {
    confirmGuard = resolve
  })
  return {
    sessionId: null,
    nextRequest: 0,
    waiting: new Map(),
    guarded,
    confirmGuard,
    options: [],
    model: null,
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
        name: text(option.name).slice(text(option.name).indexOf('/') + 1),
      })),
      openCodeEfforts: { ...state.openCodeEfforts, [conv.model]: efforts },
    }))
    const switched = link.inTurn
    update(id, (current, live) => applyAcpModel(current, live, model.name, Date.now(), switched))
  }

  const setOption = async (id: string, configId: string, value: string) => {
    const link = linkOf(id)
    const params = { sessionId: link.sessionId, configId, value }
    const result = await request(id, 'session/set_config_option', params)
    onOptions(id, link, result.configOptions)
  }

  const waitForGuard = (link: AcpLink) =>
    new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(ACP_GUARD_MISSING)), ACP_GUARD_TIMEOUT_MS)
      void link.guarded.then(() => {
        clearTimeout(timer)
        resolve()
      })
    })

  const apply: AcpClient['apply'] = async (conv) => {
    const link = linkOf(conv.id)
    // Without the guard OpenCode would run commands and edit files with nobody asked.
    if (conv.permissionMode !== 'bypassPermissions') await waitForGuard(link)
    const model = conv.model || link.firstModel
    if (model && model !== link.model) {
      await setOption(conv.id, 'model', model)
      link.model = model
    }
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
    update(id, (current, live) => ({ conv: { ...current, sessionId }, live }))
    onOptions(id, link, result.configOptions)
    link.firstModel = currentValue(link, 'model')
    link.model = link.firstModel
    link.firstMode = currentValue(link, 'mode') || BUILD_MODE
    await apply(conv)
  }

  const onCommands = (id: string, link: AcpLink, raw: unknown) => {
    const commands = records(raw).map((item) => ({
      name: text(item.name),
      description: text(item.description),
      argumentHint: text((item.input as Json | null)?.hint),
    }))
    if (commands.some((command) => command.name === GUARD_COMMAND)) link.confirmGuard()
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

  const askPermission = (id: string, requestId: string | number, params: Json) => {
    const conv = conversation(id)
    const call = (params.toolCall ?? {}) as Json
    const tool = acpTool(call)
    if (conv && acpModeAllows(conv.permissionMode, tool, conv.cwd)) {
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

  const onRequest = (id: string, message: Json) => {
    const requestId = message.id as string | number
    const params = (message.params ?? {}) as Json
    if (message.method === 'session/request_permission') askPermission(id, requestId, params)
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
    if (message.method && message.id !== undefined) return onRequest(id, message)
    if (message.method === 'session/update')
      return onUpdate(id, link, (params.update ?? {}) as Json)
    if (message.method === '$/cancel_request') {
      return dropApproval(id, params.requestId as string | number)
    }
    const waiter = typeof message.id === 'number' ? link.waiting.get(message.id) : undefined
    if (!waiter) return
    link.waiting.delete(message.id as number)
    const error = message.error as { message?: string } | undefined
    if (error) waiter.reject(new Error(error.message ?? 'failed'))
    else waiter.resolve((message.result ?? {}) as Json)
  }

  const prompt: AcpClient['prompt'] = async ({ id }, content) => {
    const link = linkOf(id)
    link.inTurn = true
    link.followUp = null
    // The answer only comes when the turn ends, so nothing waits for it here.
    void request(id, 'session/prompt', { sessionId: link.sessionId, prompt: content }).then(
      (result) => {
        link.inTurn = false
        update(id, (conv, live) => finishAcpTurn(conv, live, result, Date.now()))
        const followUp = link.followUp
        link.followUp = null
        if (followUp) void deliverTurn(id, followUp, [])
      },
      (error: Error) => {
        link.inTurn = false
        // A process that ended has already closed the turn.
        if (acpLinks.get(id) !== link) return
        update(id, (conv, live) => settleAcpDraft(conv, live, Date.now()))
        failTurn(id, error.message)
      },
    )
  }

  const steer: AcpClient['steer'] = async ({ id }, content) => {
    const params = { sessionId: linkOf(id).sessionId, prompt: content }
    const { outcome } = await request(id, '_session/steering', params)
    if (outcome !== 'injected') throw new Error('no turn took the message')
  }

  const cancel: AcpClient['cancel'] = async (id) => {
    const { sessionId } = linkOf(id)
    if (!sessionId) throw new Error('no turn to interrupt')
    for (const { requestId, questions } of get().approvals[id] ?? []) {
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
    // A refusal ends the turn and carries no text, so the reason goes as the next message.
    if (decision === 'deny') linkOf(id).followUp = message?.trim() || null
    return reply(id, approval.requestId, acpPermissionResult(decision))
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
