/** What the chat answers an agent on the Agent Client Protocol: permissions and questions. */
import { type AcpTool } from '../lib/chat/chatStream'
import { normalizeCwd } from '../lib/platform/platform'
import type { ChatPermissionMode, ChatQuestion } from '../lib/types'
import { text } from './chatStore.approvals'
import type { ApprovalAnswer } from './chatStore.types'

type Json = Record<string, unknown>

const EDIT_TOOLS = new Set(['Edit', 'Write', 'Patch'])
const CUSTOM_SUFFIX = '_custom'
const PERMISSION_OPTION: Record<ApprovalAnswer['decision'], string> = {
  allow: 'once',
  allowSession: 'always',
  deny: 'reject',
}

function record(value: unknown): Json {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {}
}

/** By name only: `chatEditsInside` then follows the links on disk. */
function isInside(path: string, folder: string): boolean {
  // OpenCode expands `~` when it edits, after it reported the path as one in the project
  if (path.split(/[\\/]/).some((part) => part === '..' || part === '~')) return false
  const inner = normalizeCwd(path).replace(/\\/g, '/')
  return inner.startsWith(`${normalizeCwd(folder).replace(/\\/g, '/')}/`)
}

/**
 * Whether the mode of the chat already answers the request. The agent asks about everything but
 * reading; what the person's own OpenCode rules deny never gets here.
 */
export function acpModeAllows(mode: ChatPermissionMode, tool: AcpTool, cwd: string): boolean {
  if (mode === 'bypassPermissions') return true
  if (mode !== 'acceptEdits' || !EDIT_TOOLS.has(tool.name)) return false
  return tool.paths.length > 0 && tool.paths.every((path) => isInside(path, cwd))
}

export function acpPermissionResult(decision: ApprovalAnswer['decision']): Json {
  return { outcome: { outcome: 'selected', optionId: PERMISSION_OPTION[decision] } }
}

function choicesOf(field: Json): Json[] {
  const choices = field.type === 'array' ? record(field.items).anyOf : field.oneOf
  return Array.isArray(choices) ? choices.map(record) : []
}

/** The questions of a form, or null for one with a field the chat cannot ask. */
export function acpQuestions(schema: unknown): ChatQuestion[] | null {
  const fields = record(record(schema).properties)
  const asked = Object.entries(fields).filter(
    ([id]) => !(id.endsWith(CUSTOM_SUFFIX) && id.slice(0, -CUSTOM_SUFFIX.length) in fields),
  )
  if (asked.length === 0) return null
  const questions: ChatQuestion[] = []
  for (const [id, raw] of asked) {
    const field = record(raw)
    if (field.type !== 'string' && field.type !== 'array') return null
    const options = choicesOf(field).map((choice) => ({
      label: text(choice.title) || text(choice.const),
      description: text(choice.description),
    }))
    questions.push({
      id,
      header: text(field.title),
      question: text(field.description) || text(field.title) || id,
      options,
      multiSelect: field.type === 'array',
      allowOther: options.length === 0 || `${id}${CUSTOM_SUFFIX}` in fields,
    })
  }
  return questions
}

/** The answer to a form: chosen options by their value, anything typed in the free field. */
export function acpFormResult(schema: unknown, answers: Record<string, string[]>): Json {
  const fields = record(record(schema).properties)
  const content: Json = {}
  for (const [id, given] of Object.entries(answers)) {
    const field = record(fields[id])
    const choices = choicesOf(field)
    const chosen: string[] = []
    const typed: string[] = []
    for (const answer of given) {
      const choice = choices.find((item) => (text(item.title) || text(item.const)) === answer)
      if (choice) chosen.push(text(choice.const))
      else typed.push(answer)
    }
    if (choices.length === 0) {
      content[id] = field.type === 'array' ? typed : typed.join(', ')
      continue
    }
    if (chosen.length > 0) content[id] = field.type === 'array' ? chosen : chosen[0]
    if (typed.length > 0) content[`${id}${CUSTOM_SUFFIX}`] = typed.join(', ')
  }
  return { action: 'accept', content }
}
