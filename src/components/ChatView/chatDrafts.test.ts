import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { scopedStorageKey } from '../../lib/storageNamespace'
import { useChatStore } from '../../stores/chatStore'
import {
  CHAT_DRAFT_SAVE_DEBOUNCE_MS,
  CHAT_DRAFTS_STORAGE_KEY,
  chatDraftId,
  flushChatDrafts,
  MAX_CHAT_DRAFT_CHARS,
  MAX_CHAT_DRAFTS,
  readChatDraft,
  resetChatDraftsForTests,
  saveChatDraft,
} from './chatDrafts'
import { useChatDraft } from './useChatDraft'

const stored = (): Record<string, { text: string }> =>
  JSON.parse(localStorage.getItem(scopedStorageKey(CHAT_DRAFTS_STORAGE_KEY)) ?? '{}')

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
  resetChatDraftsForTests()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('chat drafts', () => {
  it('keys a draft by conversation, or by pane before the chat exists', () => {
    expect(chatDraftId('0:chat-abc')).toBe('chat-abc')
    expect(chatDraftId('grid:chat-pane:chat-abc')).toBe('chat-abc')
    expect(chatDraftId('1:draft')).toBe('1:draft')
  })

  it('saves typing after a pause and survives a reload', () => {
    saveChatDraft('0:chat-a', 'half a')
    saveChatDraft('0:chat-a', 'half a thought')
    expect(stored()).toEqual({})
    vi.advanceTimersByTime(CHAT_DRAFT_SAVE_DEBOUNCE_MS)
    expect(stored()['chat-a'].text).toBe('half a thought')
    resetChatDraftsForTests()
    expect(readChatDraft('1:chat-a')).toBe('half a thought')
  })

  it('clears a sent draft at once', () => {
    saveChatDraft('0:chat-a', 'hello')
    flushChatDrafts()
    saveChatDraft('0:chat-a', '')
    expect(stored()).toEqual({})
  })

  it('caps the size and the number of drafts', () => {
    for (let i = 0; i < MAX_CHAT_DRAFTS + 5; i += 1) {
      vi.setSystemTime(1000 + i)
      saveChatDraft(`0:chat-${i}`, i === MAX_CHAT_DRAFTS + 4 ? 'x'.repeat(30_000) : `t${i}`)
    }
    flushChatDrafts()
    const saved = stored()
    expect(Object.keys(saved)).toHaveLength(MAX_CHAT_DRAFTS)
    expect(saved['chat-0']).toBeUndefined()
    expect(saved[`chat-${MAX_CHAT_DRAFTS + 4}`].text).toHaveLength(MAX_CHAT_DRAFT_CHARS)
  })

  it('drops the draft of a deleted chat', () => {
    useChatStore.setState({ loaded: false, conversations: [] })
    saveChatDraft('0:chat-gone', 'never sent')
    saveChatDraft('0:chat-kept', 'kept')
    saveChatDraft('0:draft', 'new chat')
    const conv = { id: 'chat-kept' } as never
    act(() => useChatStore.setState({ loaded: true, conversations: [conv] }))
    expect(readChatDraft('0:chat-gone')).toBe('')
    expect(readChatDraft('0:draft')).toBe('new chat')
    act(() => useChatStore.setState({ conversations: [] }))
    expect(readChatDraft('0:chat-kept')).toBe('')
  })
})

describe('useChatDraft', () => {
  it('follows the conversation and keeps each one its own text', () => {
    saveChatDraft('0:chat-b', 'for b')
    const { result, rerender } = renderHook(({ k }) => useChatDraft(k), {
      initialProps: { k: '0:chat-a' },
    })
    expect(result.current[0]).toBe('')
    act(() => result.current[1]('for a'))
    rerender({ k: '0:chat-b' })
    expect(result.current[0]).toBe('for b')
    rerender({ k: '0:chat-a' })
    expect(result.current[0]).toBe('for a')
  })
})
