import type { ChatConversation, ChatTextBlock, ChatToolBlock } from '../types'
import { userMessageText } from './chatShell'
import { asString } from './chatStream.shared'

const HANDOFF_LIMIT = 12_000
const HANDOFF_REPLY_LIMIT = 1_500

function toolLine(block: ChatToolBlock): string {
  const input = block.input
  const target =
    asString(input.command) ??
    asString(input.file_path) ??
    asString(input.pattern) ??
    asString(input.query) ??
    asString(input.description) ??
    ''
  const firstLine = target.split('\n')[0].slice(0, 120)
  const status = block.isError ? ' (failed)' : ''
  return `${block.name}${firstLine ? ` ${firstLine}` : ''}${status}`
}

export function conversationMarkdown(
  conv: ChatConversation,
  labels: { user: string; agent: string },
): string {
  const lines = [`# ${conv.title}`, '', `\`${conv.cwd}\``]
  for (const message of conv.messages) {
    lines.push('')
    if (message.role === 'user') {
      lines.push(`## ${labels.user}`, '', userMessageText(message))
      for (const attachment of message.attachments ?? []) lines.push(`- ${attachment.path}`)
      continue
    }
    lines.push(`## ${labels.agent}`)
    for (const block of message.blocks) {
      if (block.kind === 'text') lines.push('', block.text)
      else if (block.kind === 'tool') lines.push('', `> ${toolLine(block)}`)
    }
    if (message.error) lines.push('', `> ${message.error}`)
  }
  return `${lines.join('\n').trimEnd()}\n`
}

export function handoffContext(conv: ChatConversation, agentLabel: string): string {
  const entries: string[] = []
  for (const message of conv.messages) {
    if (message.role === 'user') {
      entries.push(`User: ${userMessageText(message).trim()}`)
      continue
    }
    const text = message.blocks
      .filter((block): block is ChatTextBlock => block.kind === 'text')
      .map((block) => block.text.trim())
      .join('\n\n')
    const tools = message.blocks
      .filter((block): block is ChatToolBlock => block.kind === 'tool')
      .map(toolLine)
    const reply =
      text.length > HANDOFF_REPLY_LIMIT ? `${text.slice(0, HANDOFF_REPLY_LIMIT)}…` : text
    const parts = [
      tools.length > 0 ? `[tools: ${tools.join('; ')}]` : '',
      reply,
      message.error ? `[error: ${message.error}]` : '',
    ].filter(Boolean)
    if (parts.length > 0) entries.push(`Assistant: ${parts.join('\n')}`)
  }
  const kept: string[] = []
  let size = 0
  for (const entry of [...entries].reverse()) {
    if (size + entry.length > HANDOFF_LIMIT && kept.length > 0) break
    kept.unshift(entry)
    size += entry.length
  }
  const header = [
    `This conversation continues one started with ${agentLabel} in ${conv.cwd}.`,
    kept.length < entries.length
      ? 'Earlier messages were left out; the most recent ones follow.'
      : '',
    'Use it as context and pick up where it left off.',
  ]
    .filter(Boolean)
    .join(' ')
  return `${header}\n\n<previous_conversation>\n${kept.join('\n\n')}\n</previous_conversation>`
}

export function titleFromPrompt(text: string): string {
  const line = text.trim().split(/\r?\n/)[0]?.trim() ?? ''
  return line.length > 60 ? `${line.slice(0, 59).trimEnd()}…` : line
}

const MODEL_FAMILY = /claude-(opus|sonnet|haiku|fable)-(\d+)(?:-(\d+))?/i

export function modelLabel(model: string | undefined | null): string {
  if (!model) return ''
  const match = MODEL_FAMILY.exec(model)
  if (!match) {
    // "opencode/hy4-flash-free": the provider says nothing about the model
    const name = model.slice(model.lastIndexOf('/') + 1)
    return name.charAt(0).toUpperCase() + name.slice(1)
  }
  const family = match[1].charAt(0).toUpperCase() + match[1].slice(1).toLowerCase()
  const minor = match[3] && match[3].length <= 2 ? `.${match[3]}` : ''
  return `${family} ${match[2]}${minor}`
}
