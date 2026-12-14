import { readFileSync } from 'node:fs'

import { vi } from 'vitest'

const source =
  readFileSync('src-tauri/remote/locales.js', 'utf8').replace(
    'export const messages',
    'const messages',
  ) +
  readFileSync('src-tauri/remote/app.js', 'utf8').replace(
    "import { messages } from './locales.js'",
    '',
  )
export const settle = async () => {
  for (let i = 0; i < 15; i++) await Promise.resolve()
}
export const response = (data: unknown, status = 200) => ({
  status,
  ok: status < 400,
  json: async () => data,
})
export const snapshot = (
  messages: { role: string; text: string; questionSetId?: string; questions?: unknown[] }[] = [],
  revision = 1,
) => ({
  supported: true,
  agent: 'codex',
  messages,
  revision,
})

export function harness() {
  return new Function(`${source.replace('void boot()', '')}
    state = { projects: [{ name: 'Project', chats: [
      { ptyId: 'codex', name: 'Codex chat', agent: 'codex' },
      { ptyId: 'claude', name: 'Claude chat', agent: 'claude' },
      { ptyId: 'shell', name: 'Shell', agent: 'shell' },
    ] }] };
    connectionState = 'live';
    return { openChat, loadTranscript, setChatView, stopTranscriptPolling, renderHome,
      chatSession, setConnectionState, renderTranscript, renderMarkdown, messages,
      setReadOnly: (value) => { readOnly = value },
      setState: (value) => { state = value },
      setWorkers: (value) => { workers = value },
      setTranscript: (value) => { transcript = value; renderTranscript() },
      updateChatFeedback,
    };
  `)()
}

export type RemoteHarness = ReturnType<typeof harness>

/** Fresh DOM, fake timers and stubbed fetch, then a booted remote app (the suites' setup). */
export function startRemoteChat(): {
  ui: RemoteHarness
  fetchMock: ReturnType<typeof vi.fn>
} {
  vi.useFakeTimers()
  localStorage.clear()
  sessionStorage.clear()
  document.body.innerHTML = '<main id="app"></main>'
  const fetchMock = vi.fn(async () => response(snapshot()))
  vi.stubGlobal('fetch', fetchMock)
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  return { ui: harness(), fetchMock }
}

/** The suites' teardown. */
export function stopRemoteChat(ui: RemoteHarness): void {
  ui.stopTranscriptPolling()
  vi.useRealTimers()
  vi.unstubAllGlobals()
}

export const type = (text: string) => {
  const input = document.querySelector<HTMLTextAreaElement>('#message')!
  input.value = text
  input.dispatchEvent(new Event('input'))
  return input
}
export const send = () =>
  document.querySelector('#composer')!.dispatchEvent(new Event('submit', { cancelable: true }))
