import { useState } from 'react'

import { useT } from '../../../lib/i18n'
import { readScopedStorage, writeScopedStorage } from '../../../lib/storageNamespace'

const ROOMY_PAGES: ReadonlySet<string> = new Set(['playbooks'])

const WINDOW_SIZE_KEY = 'preferences.windowSize'

export type PreferencesWindowSize = {
  expanded: boolean
  toggle: () => void
  label: string
}

function readSavedExpanded(): boolean | null {
  try {
    const raw = readScopedStorage(WINDOW_SIZE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { expanded?: unknown } | null
    return typeof parsed?.expanded === 'boolean' ? parsed.expanded : null
  } catch {
    return null
  }
}

export function usePreferencesWindowSize(initialPage: unknown): PreferencesWindowSize {
  const t = useT()
  const [choice, setChoice] = useState(readSavedExpanded)
  // Links inside Preferences change the modal context; the default follows the page it opened on.
  const [openedOn] = useState(initialPage)
  const expanded = choice ?? (typeof openedOn === 'string' && ROOMY_PAGES.has(openedOn))

  const toggle = () => {
    const next = !expanded
    setChoice(next)
    try {
      writeScopedStorage(WINDOW_SIZE_KEY, JSON.stringify({ expanded: next }))
    } catch {
      // Blocked storage still resizes the window until Preferences closes.
    }
  }

  return {
    expanded,
    toggle,
    label: t(expanded ? 'prefs.restoreWindowSize' : 'prefs.maximizeWindow'),
  }
}
