import { closeOpenTurns } from '../lib/chat/chatStream'
import { chatMessagesLoad, chatMessagesSave, chatStoreLoad, chatStoreSave } from '../lib/tauri'
import type { ChatAttachment, ChatConversation, ChatMessage } from '../lib/types'

/**
 * The chat store on disk: a list of conversations, and each conversation's messages in a file of
 * its own that is read only once a pane shows it. Messages of a conversation nobody is looking at
 * are dropped from memory once saved, and read again when it is opened.
 */
const STORE_VERSION = 2

/** Only these ids can name a messages file; any other conversation keeps its messages in the list. */
const FILE_SAFE_ID = /^[\w-]+$/

export type StoredQueue = Record<
  string,
  { id: string; text: string; attachments: ChatAttachment[] }[]
>

type StoredConversation = Omit<ChatConversation, 'messages'> & {
  messages?: ChatMessage[]
  messageCount?: number
}

/** What decides whether a conversation is in use, so its messages stay in memory. */
export type ChatUseState = {
  panes: (string | null)[]
  gridPanes: Record<string, string | null>
  live: Record<string, { busy: boolean }>
  queued: Record<string, unknown[]>
  approvals: Record<string, unknown[]>
}

/** Conversations whose messages are only on disk, with how many there are; in memory, none. */
const onDisk = new Map<string, number>()
/** The messages last written for each conversation, so unchanged ones are not written again. */
const written = new Map<string, ChatMessage[]>()
const reads = new Map<string, Promise<ChatMessage[] | null>>()
let saving: Promise<void> = Promise.resolve()

export function messagesOnDisk(id: string): boolean {
  return onDisk.has(id)
}

/** Whether a conversation has messages, read from disk or not. */
export function hasMessages(conv: ChatConversation): boolean {
  return conv.messages.length > 0 || onDisk.has(conv.id)
}

function readQueue(value: unknown, ids: ReadonlySet<string>): StoredQueue {
  if (!value || typeof value !== 'object') return {}
  const queue: StoredQueue = {}
  for (const [id, items] of Object.entries(value)) {
    if (!ids.has(id) || !Array.isArray(items)) continue
    const kept = items.filter(
      (item): item is StoredQueue[string][number] =>
        typeof item?.id === 'string' &&
        typeof item.text === 'string' &&
        Array.isArray(item.attachments),
    )
    if (kept.length > 0) queue[id] = kept
  }
  return queue
}

export async function loadChatStore(): Promise<{
  conversations: ChatConversation[]
  queued: StoredQueue
}> {
  const raw = await chatStoreLoad()
  const parsed = raw
    ? (JSON.parse(raw) as { conversations?: StoredConversation[]; queued?: unknown })
    : null
  if (!Array.isArray(parsed?.conversations)) return { conversations: [], queued: {} }
  const conversations = parsed.conversations.map(({ messages, messageCount, ...conv }) => {
    if (messages) return closeOpenTurns({ ...conv, messages })
    if (messageCount) onDisk.set(conv.id, messageCount)
    return { ...conv, messages: [] }
  })
  const queued = readQueue(parsed.queued, new Set(conversations.map((conv) => conv.id)))
  return { conversations, queued }
}

export async function loadConversations(): Promise<ChatConversation[]> {
  return (await loadChatStore()).conversations
}

/** Reads a conversation's messages, once however often it is asked; null when there is nothing. */
export function readMessages(id: string): Promise<ChatMessage[] | null> {
  if (!onDisk.has(id)) return Promise.resolve(null)
  let read = reads.get(id)
  if (!read) {
    read = chatMessagesLoad(id)
      .then((raw) => (raw ? (JSON.parse(raw) as ChatMessage[]) : []))
      .catch((error: unknown) => {
        console.warn('[chat] messages unavailable', error)
        return null
      })
      .finally(() => reads.delete(id))
    reads.set(id, read)
  }
  return read
}

/** The ids a pane shows whose messages still have to be read. */
export function shownIdsToRead(state: ChatUseState): string[] {
  return [...state.panes, ...Object.values(state.gridPanes)].filter(
    (id): id is string => id !== null && onDisk.has(id) && !reads.has(id),
  )
}

/** The conversation list with `id`'s messages in place, or null when they are already there. */
export function withMessages(
  conversations: ChatConversation[],
  id: string,
  messages: ChatMessage[] | null,
): { conversations: ChatConversation[] } | null {
  if (!messages || !onDisk.has(id)) return null
  onDisk.delete(id)
  written.set(id, messages)
  return {
    conversations: conversations.map((conv) =>
      conv.id === id ? closeOpenTurns({ ...conv, messages }) : conv,
    ),
  }
}

/**
 * Reads messages into the store: `show` for one conversation, `showShown` for every one a pane
 * shows. Pass it the store's `set`.
 */
export function messagesLoader<S extends { conversations: ChatConversation[] }>(
  set: (change: (state: S) => S | Pick<S, 'conversations'>) => void,
) {
  const show = (id: string): Promise<void> =>
    readMessages(id).then((messages) =>
      set((state) => withMessages(state.conversations, id, messages) ?? state),
    )
  const showShown = (state: ChatUseState) => {
    for (const id of shownIdsToRead(state)) void show(id)
  }
  return { show, showShown }
}

function inUse(state: ChatUseState, id: string): boolean {
  return (
    state.panes.includes(id) ||
    Object.values(state.gridPanes).includes(id) ||
    Boolean(state.live[id]?.busy) ||
    Boolean(state.queued[id]?.length) ||
    Boolean(state.approvals[id]?.length)
  )
}

/**
 * The conversation list without the messages of saved conversations that are not in use, or null
 * when there are none to drop.
 */
export function withoutSavedMessages(
  state: ChatUseState & { conversations: ChatConversation[] },
): { conversations: ChatConversation[] } | null {
  let dropped = false
  const conversations = state.conversations.map((conv) => {
    if (conv.messages.length === 0 || written.get(conv.id) !== conv.messages) return conv
    if (inUse(state, conv.id)) return conv
    dropped = true
    onDisk.set(conv.id, conv.messages.length)
    written.delete(conv.id)
    return { ...conv, messages: [] }
  })
  return dropped ? { conversations } : null
}

function listEntry(conv: ChatConversation): StoredConversation {
  if (!FILE_SAFE_ID.test(conv.id)) return conv
  const { messages, ...rest } = conv
  return { ...rest, messageCount: onDisk.get(conv.id) ?? messages.length }
}

/**
 * Writes the conversations as they are when the write starts. Everything is decided before the
 * first await, while the list and what is on disk still agree: a conversation read from disk in the
 * meantime must not be written over with the empty stub it had before.
 */
async function writeStore(conversations: ChatConversation[], queue: StoredQueue): Promise<void> {
  const ids = new Set(conversations.map((conv) => conv.id))
  const gone = [...written.keys(), ...onDisk.keys()].filter((id) => !ids.has(id))
  const changed = conversations.filter(
    (conv) =>
      !onDisk.has(conv.id) &&
      FILE_SAFE_ID.test(conv.id) &&
      written.get(conv.id) !== conv.messages &&
      (conv.messages.length > 0 || written.has(conv.id)),
  )
  const queued = Object.fromEntries(
    Object.entries(queue).filter(([id, items]) => items.length > 0 && ids.has(id)),
  )
  const list = JSON.stringify({
    version: STORE_VERSION,
    conversations: conversations.map(listEntry),
    ...(Object.keys(queued).length > 0 ? { queued } : {}),
  })
  for (const id of gone) {
    written.delete(id)
    onDisk.delete(id)
  }
  for (const conv of changed) {
    await chatMessagesSave(conv.id, JSON.stringify(conv.messages))
    written.set(conv.id, conv.messages)
  }
  await chatStoreSave(list)
  // Deleted last: deleting one also deletes its scratch folder and attachments unless a chat
  // still on disk uses them, so every chat that stays has to be on disk first.
  for (const id of gone) await chatMessagesSave(id, null)
}

/** Saves the conversations once any save still running is done; changed messages only. */
export function saveConversations(
  current: () => ChatConversation[],
  queue: () => StoredQueue = () => ({}),
): Promise<void> {
  saving = saving
    .then(() => writeStore(current(), queue()))
    .catch((error: unknown) => console.warn('[chat] save failed', error))
  return saving
}
