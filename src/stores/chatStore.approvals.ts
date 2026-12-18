import type { ChatApproval, ChatPermissionMode, ChatQuestion } from '../lib/types'

const QUESTION_TOOL = 'AskUserQuestion'

export function text(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

export function claudeQuestions(input: Record<string, unknown>): ChatQuestion[] | undefined {
  if (!Array.isArray(input.questions)) return undefined
  return input.questions.flatMap((raw) => {
    const item = (raw ?? {}) as Record<string, unknown>
    const question = text(item.question)
    if (!question) return []
    const options = Array.isArray(item.options) ? item.options : []
    return [
      {
        id: question,
        header: text(item.header),
        question,
        options: options.map((option) => {
          const record = (option ?? {}) as Record<string, unknown>
          return { label: text(record.label), description: text(record.description) }
        }),
        multiSelect: item.multiSelect === true,
        allowOther: true,
      },
    ]
  })
}

export function codexQuestions(params: Record<string, unknown>): ChatQuestion[] {
  const questions = Array.isArray(params.questions) ? params.questions : []
  return questions.flatMap((raw) => {
    const item = (raw ?? {}) as Record<string, unknown>
    const id = text(item.id)
    if (!id) return []
    const options = Array.isArray(item.options) ? item.options : []
    return [
      {
        id,
        header: text(item.header),
        question: text(item.question),
        options: options.map((option) => {
          const record = (option ?? {}) as Record<string, unknown>
          return { label: text(record.label), description: text(record.description) }
        }),
        multiSelect: false,
        allowOther: item.isOther === true || options.length === 0,
      },
    ]
  })
}

export function approvalDetail(input: Record<string, unknown>, fallback: string): string {
  return (
    text(input.command) ||
    text(input.file_path) ||
    text(input.path) ||
    text(input.url) ||
    text(input.pattern) ||
    text(input.description) ||
    (Object.keys(input).length > 0 ? JSON.stringify(input, null, 2).slice(0, 4000) : fallback)
  )
}

export function skipsApproval(mode: ChatPermissionMode | undefined, tool: string): boolean {
  return mode === 'bypassPermissions' && tool !== QUESTION_TOOL
}

export function approvalsSkippedBy(
  mode: ChatPermissionMode,
  approvals: ChatApproval[],
): ChatApproval[] {
  return approvals.filter((approval) => !approval.questions && skipsApproval(mode, approval.tool))
}

// Claude refuses a live switch into bypass unless it was launched with it, so it restarts instead
export function switchesLive(mode: ChatPermissionMode): boolean {
  return mode !== 'bypassPermissions'
}
