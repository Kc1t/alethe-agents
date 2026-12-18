import { describe, expect, it, vi } from 'vitest'

import { chatMessagesLoad, chatMessagesSave, chatStoreLoad } from '../lib/tauri'
import { useChatStore } from './chatStore'

vi.mock('../lib/tauri', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/tauri')>()),
  chatStoreLoad: vi.fn(async () => null),
  chatStoreSave: vi.fn(async () => undefined),
  chatMessagesLoad: vi.fn(async () => null),
  chatMessagesSave: vi.fn(async () => undefined),
}))

const MESSAGES = [{ role: 'user', id: 'u1', text: 'hi', at: 1 }]

const listed = (id: string) => ({
  id,
  agent: 'claude',
  title: id,
  cwd: '/repo',
  projectId: null,
  model: 'opus',
  permissionMode: 'default',
  sessionId: null,
  createdAt: 1,
  updatedAt: 1,
  messageCount: 1,
})

const conversation = (id: string) =>
  useChatStore.getState().conversations.find((conv) => conv.id === id)

// Its own file: the store and what it has read from disk last for the module.
describe('chat messages read when a conversation is opened', () => {
  it('reads messages only for an opened conversation, and before changing one', async () => {
    vi.mocked(chatStoreLoad).mockResolvedValue(
      JSON.stringify({ version: 2, conversations: [listed('open'), listed('other')] }),
    )
    vi.mocked(chatMessagesLoad).mockResolvedValue(JSON.stringify(MESSAGES))
    await useChatStore.getState().load()
    expect(chatMessagesLoad).not.toHaveBeenCalled()

    useChatStore.getState().bindGridPane('grid-1', 'open')
    await vi.waitFor(() => expect(conversation('open')?.messages).toEqual(MESSAGES))
    expect(chatMessagesLoad).toHaveBeenCalledWith('open')
    expect(conversation('other')?.messages).toEqual([])

    // A change to a conversation nobody opened waits for its messages instead of saving it empty.
    useChatStore.getState().rename('other', 'Renamed')
    await vi.waitFor(() => expect(conversation('other')?.title).toBe('Renamed'))
    expect(conversation('other')?.messages).toEqual(MESSAGES)
    await new Promise((resolve) => setTimeout(resolve, 700))
    expect(chatMessagesSave).not.toHaveBeenCalledWith('other', '[]')
  })
})
