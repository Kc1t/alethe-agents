import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useChatStore } from '../../stores/chatStore'
import { ChatQueue } from './ChatQueue'

const message = (id: string, text: string) => ({ id, text, attachments: [] })

describe('ChatQueue', () => {
  beforeEach(() => useChatStore.setState({ steering: {} }))

  it('sends the chosen message while the agent works', () => {
    const onSend = vi.fn()
    const queued = [message('q-1', 'first'), message('q-2', 'second')]
    render(<ChatQueue queued={queued} busy onUnqueue={vi.fn()} onSendQueued={onSend} />)
    fireEvent.click(screen.getAllByRole('button', { name: /send now/i })[1])
    expect(onSend).toHaveBeenCalledWith('q-2')
  })

  it('offers it for a slash command only once the turn ended', () => {
    const props = {
      queued: [message('q-1', '/compact')],
      onUnqueue: vi.fn(),
      onSendQueued: vi.fn(),
    }
    const { rerender } = render(<ChatQueue {...props} busy />)
    expect(screen.queryByRole('button', { name: /send now/i })).toBeNull()
    rerender(<ChatQueue {...props} busy={false} />)
    expect(screen.getByRole('button', { name: /send now/i })).toBeInTheDocument()
  })

  it('cannot be sent or removed again once handed to the turn', () => {
    useChatStore.setState({ steering: { 'q-1': 'uuid' } })
    render(
      <ChatQueue
        queued={[message('q-1', 'first')]}
        busy
        onUnqueue={vi.fn()}
        onSendQueued={vi.fn()}
      />,
    )
    expect(screen.queryAllByRole('button')).toHaveLength(0)
  })
})
