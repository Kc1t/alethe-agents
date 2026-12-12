import { type Dispatch, type SetStateAction, useCallback, useEffect, useState } from 'react'

import { readChatDraft, saveChatDraft } from './chatDrafts'

/**
 * The composer's text for one conversation. It starts from the saved draft, switches with the
 * conversation, and every change is saved (debounced) so unsent text survives a restart.
 */
export function useChatDraft(composerKey: string): [string, Dispatch<SetStateAction<string>>] {
  const [draft, setDraft] = useState(() => ({ key: composerKey, text: readChatDraft(composerKey) }))
  // Another conversation: start from its draft before this render commits.
  const current =
    draft.key === composerKey ? draft : { key: composerKey, text: readChatDraft(composerKey) }
  if (current !== draft) setDraft(current)

  const setText = useCallback<Dispatch<SetStateAction<string>>>((value) => {
    setDraft((previous) => ({
      key: previous.key,
      text: typeof value === 'function' ? value(previous.text) : value,
    }))
  }, [])

  useSaveChatDraft(current.key, current.text)
  return [current.text, setText]
}

/** Mirrors the composer's text into the saved drafts. */
function useSaveChatDraft(composerKey: string, text: string): void {
  useEffect(() => {
    saveChatDraft(composerKey, text)
  }, [composerKey, text])
}
