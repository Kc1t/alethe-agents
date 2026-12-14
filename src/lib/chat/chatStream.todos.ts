import type { ChatConversation, ChatPlanStep, ChatToolBlock } from '../types'
import { asRecord, asString } from './chatStream.shared'

export type ChatTodo = { id?: string; text: string; status: ChatPlanStep['status'] }

function todoStatus(value: unknown): ChatPlanStep['status'] {
  if (value === 'completed') return 'completed'
  if (value === 'in_progress' || value === 'inProgress') return 'inProgress'
  return 'pending'
}

function applyTodoTool(todos: ChatTodo[], tool: ChatToolBlock): ChatTodo[] {
  const input = tool.input
  if (tool.name === 'TodoWrite' && Array.isArray(input.todos)) {
    return input.todos.flatMap((raw) => {
      const todo = asRecord(raw)
      const status = todoStatus(todo?.status)
      const text =
        (status === 'inProgress' ? asString(todo?.activeForm) : null) ?? asString(todo?.content)
      return text ? [{ text, status }] : []
    })
  }
  if (tool.name === 'TaskCreate' && !tool.isError) {
    const subject = asString(input.subject)
    if (!subject) return todos
    const id = /#(\w+)/.exec(tool.result ?? '')?.[1]
    return [...todos, { id, text: subject, status: 'pending' }]
  }
  if (tool.name === 'TaskUpdate' && !tool.isError) {
    const id = asString(input.taskId) ?? asString(input.id) ?? String(input.taskId ?? '')
    if (!id) return todos
    if (input.status === 'deleted') return todos.filter((todo) => todo.id !== id)
    return todos.map((todo) =>
      todo.id === id
        ? {
            ...todo,
            text: asString(input.subject) ?? todo.text,
            status: input.status === undefined ? todo.status : todoStatus(input.status),
          }
        : todo,
    )
  }
  return todos
}

export function currentTodos(conv: ChatConversation): ChatTodo[] {
  let todos: ChatTodo[] = []
  for (const message of conv.messages) {
    if (message.role !== 'assistant') continue
    for (const block of message.blocks) {
      if (block.kind === 'plan') {
        todos = block.steps.map((step) => ({ text: step.text, status: step.status }))
      } else if (block.kind === 'tool') {
        todos = applyTodoTool(todos, block)
      }
    }
  }
  return todos
}
