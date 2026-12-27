import { render } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { type ChatLive, IDLE_LIVE } from '../../lib/chat/chatStream'
import type { ChatAssistantMessage, ChatConversation, ChatMessage } from '../../lib/types'

const markdown = vi.hoisted(() => ({ rendered: [] as string[] }))

vi.mock('./ChatMarkdown', () => ({
  ChatMarkdown: ({ content: text }: { content: string }) => {
    markdown.rendered.push(text)
    return <p>{text}</p>
  },
}))

import { ChatThread } from './ChatThread'

const reply = (id: string, status = 'done'): ChatAssistantMessage =>
  ({
    id,
    role: 'assistant',
    at: 1,
    startedAt: 1,
    status,
    blocks: [{ kind: 'text', text: `reply ${id}` }],
  }) as unknown as ChatAssistantMessage

const conversation = (messages: ChatMessage[]): ChatConversation =>
  ({
    id: 'chat-1',
    agent: 'claude',
    model: 'opus',
    cwd: 'C:/work',
    messages,
  }) as unknown as ChatConversation

const handlers = { onRetry: vi.fn(), onEdit: vi.fn(), onRewind: vi.fn(), onOpenSource: vi.fn() }
const busy: ChatLive = { ...IDLE_LIVE, busy: true }

describe('ChatThread', () => {
  beforeEach(() => {
    markdown.rendered = []
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    )
  })

  it('renders only the message being written when a tool event changes the chat', () => {
    const settled = [reply('one'), reply('two')]
    const view = render(
      <ChatThread conv={conversation([...settled, reply('last')])} live={busy} {...handlers} />,
    )
    expect(new Set(markdown.rendered)).toEqual(new Set(['reply one', 'reply two', 'reply last']))

    markdown.rendered = []
    const last: ChatAssistantMessage = {
      ...reply('last'),
      blocks: [{ kind: 'text', text: 'reply last, longer' }],
    }
    view.rerender(<ChatThread conv={conversation([...settled, last])} live={busy} {...handlers} />)
    expect(new Set(markdown.rendered)).toEqual(new Set(['reply last, longer']))
  })
})
