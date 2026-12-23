import { describe, expect, it, vi } from 'vitest'

import { chatSend, chatWrite } from '../lib/tauri'
import type { ChatConversation } from '../lib/types'
import { createDeliver } from './chatStore.deliver'
import { newCodexLink } from './chatStore.helpers'
import { codexLinks } from './chatStore.runtime'
import type { ChatState } from './chatStore.types'

vi.mock('../lib/tauri', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/tauri')>()),
  chatWrite: vi.fn(async () => {}),
  chatSend: vi.fn(async () => {}),
}))

const deliver = createDeliver(
  () => ({ codexSkills: [] }) as unknown as ChatState,
  async () => {},
)
const conv = (agent: 'claude' | 'codex') =>
  ({ id: 'c', agent, permissionMode: 'default' }) as ChatConversation

describe('delivering a message inside a running turn', () => {
  it('goes ahead of what Claude is doing', async () => {
    await deliver(conv('claude'), 'hi', [], { uuid: 'u' })
    expect(chatWrite).toHaveBeenCalledWith(
      'c',
      expect.objectContaining({ type: 'user', uuid: 'u', priority: 'now' }),
    )
    expect(chatSend).not.toHaveBeenCalled()
  })

  it('steers the current Codex turn and settles with its answer', async () => {
    const link = newCodexLink()
    link.resolve('thread')
    codexLinks.set('c', link)
    vi.mocked(chatWrite).mockImplementationOnce(async (_id, message) => {
      expect(message).toMatchObject({
        method: 'turn/steer',
        params: { threadId: 'thread', expectedTurnId: 't' },
      })
      link.waiting.get(message.id as number)?.reject(new Error('no active turn'))
    })
    await expect(deliver(conv('codex'), 'hi', [], { steerTurnId: 't' })).rejects.toThrow(
      'no active turn',
    )
    codexLinks.delete('c')
  })
})
