import { readScopedStorage, writeScopedStorage } from '../../lib/storageNamespace'
import { useChatStore } from '../../stores/chatStore'

/** Local storage key (scoped per profile) holding every unsent composer text. */
export const CHAT_DRAFTS_STORAGE_KEY = 'chat-drafts'
/** Typing is saved this long after the last keystroke; clearing a draft is saved at once. */
export const CHAT_DRAFT_SAVE_DEBOUNCE_MS = 400
/** Longest draft kept; anything past it is dropped from the saved copy only. */
export const MAX_CHAT_DRAFT_CHARS = 20_000
/** Most drafts kept; the oldest go first. */
export const MAX_CHAT_DRAFTS = 50
/** How long after the last change of a draft the person still counts as typing. */
export const CHAT_TYPING_PAUSE_MS = 5_000

type StoredDraft = { text: string; at: number }

let drafts: Map<string, StoredDraft> | null = null
let saveTimer: ReturnType<typeof setTimeout> | null = null
const changedAt = new Map<string, number>()

/**
 * Composer keys are `<pane>:<conversation id>`, or `<pane>:draft` before the chat exists. A
 * conversation's draft follows it to any pane; a not-yet-started chat keeps one per pane.
 */
export function chatDraftId(composerKey: string): string {
  const conversationId = composerKey.slice(composerKey.lastIndexOf(':') + 1)
  return conversationId && conversationId !== 'draft' ? conversationId : composerKey
}

function parse(raw: string | null): Map<string, StoredDraft> {
  const map = new Map<string, StoredDraft>()
  if (!raw) return map
  try {
    const value: unknown = JSON.parse(raw)
    if (!value || typeof value !== 'object') return map
    for (const [id, entry] of Object.entries(value as Record<string, unknown>)) {
      if (!entry || typeof entry !== 'object') continue
      const { text, at } = entry as Partial<StoredDraft>
      if (typeof text === 'string' && text && typeof at === 'number') map.set(id, { text, at })
    }
  } catch {
    // A damaged copy only costs the unsent text.
  }
  return map
}

function loaded(): Map<string, StoredDraft> {
  if (drafts) return drafts
  let raw: string | null
  try {
    raw = readScopedStorage(CHAT_DRAFTS_STORAGE_KEY)
  } catch {
    raw = null
  }
  drafts = parse(raw)
  watchDeletedChats()
  return drafts
}

/** Writes the drafts now, newest first and within the caps. */
export function flushChatDrafts(): void {
  if (saveTimer !== null) {
    clearTimeout(saveTimer)
    saveTimer = null
  }
  if (!drafts) return
  const kept = [...drafts.entries()]
    .sort(([, a], [, b]) => b.at - a.at)
    .slice(0, MAX_CHAT_DRAFTS)
    .map(([id, draft]) => [id, { ...draft, text: draft.text.slice(0, MAX_CHAT_DRAFT_CHARS) }])
  try {
    writeScopedStorage(CHAT_DRAFTS_STORAGE_KEY, JSON.stringify(Object.fromEntries(kept)))
  } catch (error) {
    console.warn('[chat] draft not saved', error)
  }
}

export function readChatDraft(composerKey: string): string {
  return loaded().get(chatDraftId(composerKey))?.text ?? ''
}

/** Keeps a composer's text; empty text (a send, a cleared box) removes the draft at once. */
export function saveChatDraft(composerKey: string, text: string): void {
  const map = loaded()
  const id = chatDraftId(composerKey)
  if (!text) {
    if (!map.delete(id)) return
    changedAt.set(id, Date.now())
    flushChatDrafts()
    return
  }
  if (map.get(id)?.text === text) return
  changedAt.set(id, Date.now())
  map.set(id, { text, at: Date.now() })
  if (saveTimer !== null) clearTimeout(saveTimer)
  saveTimer = setTimeout(flushChatDrafts, CHAT_DRAFT_SAVE_DEBOUNCE_MS)
}

/** Whether the person is writing in that conversation, or left text there that was not sent. */
export function isTypingInChat(conversationId: string): boolean {
  if (loaded().has(conversationId)) return true
  const at = changedAt.get(conversationId)
  return at !== undefined && Date.now() - at < CHAT_TYPING_PAUSE_MS
}

/** Drops the drafts of conversations that no longer exist. */
export function forgetChatDrafts(conversationIds: Iterable<string>): void {
  const map = loaded()
  let changed = false
  for (const id of conversationIds) {
    changedAt.delete(id)
    changed = map.delete(id) || changed
  }
  if (changed) flushChatDrafts()
}

let watching = false

/** Deleting a chat (or the history pruning old ones) drops its draft with it. */
function watchDeletedChats(): void {
  if (watching) return
  watching = true
  if (typeof window !== 'undefined') window.addEventListener('pagehide', flushChatDrafts)
  useChatStore.subscribe((state, previous) => {
    if (!state.loaded || state.conversations === previous.conversations) return
    const live = new Set(state.conversations.map((conv) => conv.id))
    // On the first load every saved draft is checked; afterwards only the chats that went away.
    const candidates = previous.loaded
      ? previous.conversations.map((conv) => conv.id)
      : [...(drafts?.keys() ?? [])].filter((id) => !id.includes(':'))
    forgetChatDrafts(candidates.filter((id) => !live.has(id)))
  })
}

/** Test hook: forgets the in-memory copy so the next read loads storage again. */
export function resetChatDraftsForTests(): void {
  if (saveTimer !== null) clearTimeout(saveTimer)
  saveTimer = null
  drafts = null
  changedAt.clear()
}
