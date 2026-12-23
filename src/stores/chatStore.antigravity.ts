/** Runs Antigravity chats over the Agent Client Protocol (`agy acp`). */
import { sessionAntigravityModels } from '../lib/chat/antigravityModels'
import { aletheAction } from '../lib/chat/chatOrchestration'
import {
  antigravityTool,
  applyAntigravityUpdate,
  finishAntigravityTurn,
  isAntigravityMcpTool,
} from '../lib/chat/chatStream'
import { chatWrite, orchestratorAntigravitySession } from '../lib/tauri'
import type { ChatApproval, ChatConversation, ChatPermissionMode } from '../lib/types'
import { approvalDetail, skipsApproval, text } from './chatStore.approvals'
import type { OutgoingImage } from './chatStore.deliver'
import type { ChatEngine, ChatEngineCtx } from './chatStore.engine'
import { chatPlannerId } from './chatStore.helpers'
import { antigravityLinks } from './chatStore.runtime'
import { isStreamDelta } from './chatStore.streamQueue'
import type { AntigravityLink, AntigravityPermissionOption } from './chatStore.types'
import { useProjectsStore } from './projectsStore'

type Json = Record<string, unknown>

const PROTOCOL_VERSION = 1
const METHOD_NOT_FOUND = -32601

// `auto` still asks before what it judges irreversible; full access answers those by itself
const SESSION_MODES: Record<ChatPermissionMode, string> = {
  default: 'default',
  acceptEdits: 'accept-edits',
  plan: 'plan',
  bypassPermissions: 'auto',
}

function record(value: unknown): Json {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {}
}

function write(id: string, message: Json): Promise<void> {
  return chatWrite(id, { jsonrpc: '2.0', ...message })
}

/** Sends a request. `answer` settles with its response, or fails when the process stops. */
async function request(
  id: string,
  link: AntigravityLink,
  method: string,
  params: Json,
): Promise<{ answer: Promise<Json> }> {
  link.nextRequest += 1
  const requestId = link.nextRequest
  const answer = new Promise<Json>((resolve, reject) =>
    link.waiting.set(requestId, { resolve, reject }),
  )
  answer.catch(() => undefined)
  try {
    await write(id, { id: requestId, method, params })
  } catch (error) {
    link.waiting.delete(requestId)
    throw error
  }
  return { answer }
}

async function call(id: string, link: AntigravityLink, method: string, params: Json) {
  const { answer } = await request(id, link, method, params)
  return answer
}

/** The orchestrator's server and instructions; a plain chat while the feature is off. */
async function plannerParams(conv: ChatConversation): Promise<Json> {
  if (!useProjectsStore.getState().preferences.enabledFeatures.orchestrator)
    return { mcpServers: [] }
  try {
    const { mcpServers, instructions } = await orchestratorAntigravitySession(
      chatPlannerId(conv.id),
      conv.title,
      conv.cwd,
    )
    return { mcpServers, _meta: { antigravity: { systemPrompt: { append: instructions } } } }
  } catch (error) {
    console.warn('[chat] antigravity opened without the orchestrator tools', error)
    return { mcpServers: [] }
  }
}

function replyPermission(
  id: string,
  link: AntigravityLink,
  requestId: string | number,
  allow: boolean,
): Promise<void> {
  const options = link.permissions.get(requestId) ?? []
  link.permissions.delete(requestId)
  const option = options.find((item) => item.kind.startsWith(allow ? 'allow' : 'reject'))
  return write(id, {
    id: requestId,
    result: {
      outcome: option
        ? { outcome: 'selected', optionId: option.optionId }
        : { outcome: 'cancelled' },
    },
  })
}

export async function answerAntigravityApproval(
  id: string,
  approval: ChatApproval,
  decision: 'allow' | 'allowSession' | 'deny',
): Promise<void> {
  const link = antigravityLinks.get(id)
  if (!link) return
  if (decision === 'allowSession') link.allowedTools.add(approval.tool)
  await replyPermission(id, link, approval.requestId, decision !== 'deny')
}

/** Stops the running turn; the pending permission requests must be answered as cancelled. */
export async function cancelAntigravityTurn(id: string): Promise<void> {
  const link = antigravityLinks.get(id)
  if (!link?.sessionId) throw new Error('no turn to interrupt')
  for (const requestId of link.permissions.keys())
    await write(id, { id: requestId, result: { outcome: { outcome: 'cancelled' } } })
  link.permissions.clear()
  await write(id, { method: 'session/cancel', params: { sessionId: link.sessionId } })
}

export type AntigravityEngine = {
  /** Opens or resumes the session of a process that just started. */
  open: (conv: ChatConversation) => Promise<void>
  onMessage: (id: string, message: Json) => void
  deliver: (conv: ChatConversation, prompt: string, images: OutgoingImage[]) => Promise<void>
}

export function createAntigravityEngine({
  set,
  get,
  update,
  updateStream,
  addApproval,
  failTurn,
}: ChatEngineCtx & Pick<ChatEngine, 'addApproval' | 'failTurn'>): AntigravityEngine {
  const open = async (conv: ChatConversation) => {
    const link: AntigravityLink = {
      sessionId: null,
      nextRequest: 0,
      waiting: new Map(),
      permissions: new Map(),
      allowedTools: new Set(),
    }
    antigravityLinks.set(conv.id, link)
    await call(conv.id, link, 'initialize', {
      protocolVersion: PROTOCOL_VERSION,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      clientInfo: { name: 'alethe-chat', title: 'Alethe', version: '1' },
    })
    const session = await call(conv.id, link, conv.sessionId ? 'session/resume' : 'session/new', {
      ...(conv.sessionId ? { sessionId: conv.sessionId } : {}),
      cwd: conv.cwd,
      ...(await plannerParams(conv)),
    })
    const sessionId = text(session.sessionId) || conv.sessionId
    if (!sessionId) throw new Error('antigravity did not return a session')
    link.sessionId = sessionId
    await call(conv.id, link, 'session/set_mode', {
      sessionId,
      modeId: SESSION_MODES[conv.permissionMode],
    })
    let configOptions = session.configOptions
    const configure = async (configId: string, value: string | undefined) => {
      if (!value) return
      const applied = await call(conv.id, link, 'session/set_config_option', {
        sessionId,
        configId,
        value,
      })
      configOptions = applied.configOptions ?? configOptions
    }
    await configure('model', conv.model)
    await configure('thought_level', conv.effort)
    const { models, current } = sessionAntigravityModels(configOptions, get().antigravityModels)
    if (models.length > 0) set({ antigravityModels: models })
    update(conv.id, (stored, live) => ({
      conv: { ...stored, sessionId, resolvedModel: current ?? stored.resolvedModel },
      live,
    }))
  }

  const onPermission = (
    id: string,
    link: AntigravityLink,
    requestId: string | number,
    raw: Json,
  ) => {
    const toolCall = record(raw.toolCall)
    const { name, input } = antigravityTool(toolCall)
    const options = (Array.isArray(raw.options) ? raw.options : []).map(
      (option): AntigravityPermissionOption => ({
        optionId: text(record(option).optionId),
        kind: text(record(option).kind),
      }),
    )
    link.permissions.set(requestId, options)
    const mode = get().conversations.find((item) => item.id === id)?.permissionMode
    // The offer only shows a card the person answers, so asking first would ask twice
    const allowed =
      aletheAction(name) === 'offer_chat' ||
      skipsApproval(mode, name) ||
      link.allowedTools.has(name)
    if (allowed) {
      void replyPermission(id, link, requestId, true).catch(() => undefined)
      return
    }
    addApproval(id, {
      requestId,
      agent: 'antigravity',
      tool: name,
      detail: approvalDetail(input, text(toolCall.title) || name),
      input,
      // A command is a different one each time; an MCP tool is the same, so it can stay allowed
      suggestions: isAntigravityMcpTool(toolCall) ? [name] : undefined,
    })
  }

  const onMessage = (id: string, message: Json) => {
    const link = antigravityLinks.get(id)
    const method = text(message.method)
    const requestId = message.id
    if (message.type === 'stderr') {
      const stderr = text(message.message)
      if (stderr) update(id, (conv, live) => ({ conv, live: { ...live, stderr } }))
      return
    }
    if (method && (typeof requestId === 'string' || typeof requestId === 'number')) {
      if (link && method === 'session/request_permission') {
        onPermission(id, link, requestId, record(message.params))
        return
      }
      void write(id, {
        id: requestId,
        error: { code: METHOD_NOT_FOUND, message: `${method} is not supported in Alethe chat` },
      }).catch(() => undefined)
      return
    }
    if (typeof requestId === 'number') {
      const waiter = link?.waiting.get(requestId)
      link?.waiting.delete(requestId)
      if (message.error)
        waiter?.reject(new Error(text(record(message.error).message) || 'antigravity failed'))
      else waiter?.resolve(record(message.result))
      return
    }
    if (method !== 'session/update') return
    const change = record(record(message.params).update)
    const apply = isStreamDelta('antigravity', message) ? updateStream : update
    apply(id, (conv, live) => applyAntigravityUpdate(conv, live, change, Date.now()))
  }

  const deliver = async (conv: ChatConversation, prompt: string, images: OutgoingImage[]) => {
    const link = antigravityLinks.get(conv.id)
    if (!link?.sessionId) throw new Error('antigravity is not running')
    const { answer } = await request(conv.id, link, 'session/prompt', {
      sessionId: link.sessionId,
      prompt: [
        { type: 'text', text: prompt },
        ...images.flatMap(({ data }) =>
          data ? [{ type: 'image', mimeType: data.mime, data: data.data }] : [],
        ),
      ],
    })
    void answer.then(
      (result) =>
        update(conv.id, (current, live) =>
          finishAntigravityTurn(current, live, result, Date.now()),
        ),
      (error: Error) => {
        // A stopped process already closed the turn
        if (antigravityLinks.get(conv.id) === link) failTurn(conv.id, error.message)
      },
    )
  }

  return { open, onMessage, deliver }
}
