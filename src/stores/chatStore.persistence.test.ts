import { beforeEach, describe, expect, it, vi } from 'vitest'

import { chatMessagesLoad, chatMessagesSave, chatStoreLoad, chatStoreSave } from '../lib/tauri'
import type { ChatConversation, ChatMessage } from '../lib/types'

vi.mock('../lib/tauri', () => ({
  chatStoreLoad: vi.fn(async () => null),
  chatStoreSave: vi.fn(async () => undefined),
  chatMessagesLoad: vi.fn(async () => null),
  chatMessagesSave: vi.fn(async () => undefined),
}))

type Persistence = typeof import('./chatStore.persistence')

const MESSAGES: ChatMessage[] = [
  { role: 'user', id: 'u1', text: 'hi', at: 1 },
  { role: 'assistant', id: 'a1', startedAt: 2, endedAt: 3, blocks: [] },
]

const listed = (id: string, messageCount: number) => ({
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
  messageCount,
})

const NOBODY = { panes: [], gridPanes: {}, live: {}, queued: {}, approvals: {} }

function savedList(): Array<Record<string, unknown>> {
  const raw = vi.mocked(chatStoreSave).mock.calls.at(-1)?.[0] ?? '{}'
  return (JSON.parse(raw) as { conversations: Array<Record<string, unknown>> }).conversations
}

const writesOf = (id: string) =>
  vi.mocked(chatMessagesSave).mock.calls.filter(([written]) => written === id)

describe('chat store with messages read on demand', () => {
  let store: Persistence
  let conversations: ChatConversation[]

  beforeEach(async () => {
    vi.clearAllMocks()
    vi.resetModules()
    store = await import('./chatStore.persistence')
    vi.mocked(chatStoreLoad).mockResolvedValue(
      JSON.stringify({ version: 2, conversations: [listed('a', 2), listed('b', 0)] }),
    )
    vi.mocked(chatMessagesLoad).mockResolvedValue(JSON.stringify(MESSAGES))
    conversations = await store.loadConversations()
  })

  const read = async (id: string) => {
    const result = store.withMessages(conversations, id, await store.readMessages(id))
    if (result) conversations = result.conversations
  }

  it('keeps queued messages across a restart, dropping ones of deleted chats', async () => {
    const queued = { a: [{ id: 'q1', text: 'next', attachments: [] }], gone: [] }
    await store.saveConversations(
      () => conversations,
      () => queued,
    )
    const raw = vi.mocked(chatStoreSave).mock.calls.at(-1)?.[0] ?? '{}'
    expect(JSON.parse(raw).queued).toEqual({ a: queued.a })

    vi.resetModules()
    const reopened: Persistence = await import('./chatStore.persistence')
    vi.mocked(chatStoreLoad).mockResolvedValue(
      JSON.stringify({
        ...JSON.parse(raw),
        queued: { ...JSON.parse(raw).queued, missing: queued.a },
      }),
    )
    const loaded = await reopened.loadChatStore()
    expect(loaded.queued).toEqual({ a: queued.a })
  })

  it('lists conversations without reading their messages', () => {
    expect(conversations.map((conv) => conv.messages)).toEqual([[], []])
    expect(conversations.map(store.hasMessages)).toEqual([true, false])
    expect(chatMessagesLoad).not.toHaveBeenCalled()
  })

  it('reads a conversation once and saves it again only after it changes', async () => {
    await Promise.all([read('a'), read('a')])
    expect(chatMessagesLoad).toHaveBeenCalledTimes(1)
    expect(conversations[0].messages).toEqual(MESSAGES)

    await store.saveConversations(() => conversations)
    expect(writesOf('a')).toHaveLength(0)
    expect(savedList()[0]).toMatchObject({ id: 'a', messageCount: 2 })
    expect(savedList()[0].messages).toBeUndefined()

    conversations = [{ ...conversations[0], messages: MESSAGES.slice(0, 1) }, conversations[1]]
    await store.saveConversations(() => conversations)
    expect(writesOf('a')).toEqual([['a', JSON.stringify(MESSAGES.slice(0, 1))]])
  })

  it('never writes a conversation whose messages are still on disk', async () => {
    await store.saveConversations(() => conversations)
    expect(chatMessagesSave).not.toHaveBeenCalled()
    expect(savedList()[0]).toMatchObject({ id: 'a', messageCount: 2 })
  })

  it('does not write a read conversation over with the list from before the read', async () => {
    let release = () => {}
    vi.mocked(chatStoreSave).mockImplementationOnce(
      () => new Promise<void>((resolve) => (release = resolve)),
    )
    const first = store.saveConversations(() => conversations)
    const second = store.saveConversations(() => conversations)
    await read('a')
    release()
    await Promise.all([first, second])
    expect(writesOf('a')).toHaveLength(0)
  })

  it('drops saved messages nobody uses and reads them again later', async () => {
    await read('a')
    await store.saveConversations(() => conversations)
    expect(store.withoutSavedMessages({ ...NOBODY, panes: ['a'], conversations })).toBeNull()

    const dropped = store.withoutSavedMessages({ ...NOBODY, conversations })
    conversations = dropped?.conversations ?? conversations
    expect(conversations[0].messages).toEqual([])
    expect(store.hasMessages(conversations[0])).toBe(true)
    expect(store.shownIdsToRead({ ...NOBODY, panes: ['a', null] })).toEqual(['a'])

    await store.saveConversations(() => conversations)
    expect(writesOf('a')).toHaveLength(0)
    expect(savedList()[0]).toMatchObject({ messageCount: 2 })
    await read('a')
    expect(conversations[0].messages).toEqual(MESSAGES)
  })

  it('keeps messages that changed since the last save', async () => {
    await read('a')
    conversations = [{ ...conversations[0], messages: [...MESSAGES] }, conversations[1]]
    expect(store.withoutSavedMessages({ ...NOBODY, conversations })).toBeNull()
  })

  it('deletes the messages of a removed conversation after the chats that stay are saved', async () => {
    const kept: ChatConversation = { ...conversations[1], id: 'c', messages: MESSAGES }
    await store.saveConversations(() => [kept])
    expect(chatMessagesSave).toHaveBeenCalledWith('a', null)
    const order = (mock: { invocationCallOrder: number[] }, index: number) =>
      mock.invocationCallOrder[index]
    const saves = vi.mocked(chatMessagesSave).mock
    const deleted = saves.calls.findIndex(([id]) => id === 'a')
    const saved = saves.calls.findIndex(([id]) => id === 'c')
    expect(order(saves, saved)).toBeLessThan(order(saves, deleted))
    expect(order(vi.mocked(chatStoreSave).mock, 0)).toBeLessThan(order(saves, deleted))
  })

  it('keeps a conversation whose read failed on disk', async () => {
    vi.mocked(chatMessagesLoad).mockRejectedValueOnce(new Error('disk'))
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await read('a')
    expect(store.messagesOnDisk('a')).toBe(true)
    await store.saveConversations(() => conversations)
    expect(chatMessagesSave).not.toHaveBeenCalled()
  })

  it('closes a turn left open when the app quit', async () => {
    vi.mocked(chatMessagesLoad).mockResolvedValueOnce(
      JSON.stringify([{ role: 'assistant', id: 'a2', startedAt: 5, blocks: [] }]),
    )
    await read('a')
    expect(conversations[0].messages[0]).toMatchObject({ endedAt: 5, interrupted: true })
  })
})
