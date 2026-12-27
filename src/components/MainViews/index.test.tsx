import { act, render, screen } from '@testing-library/react'
import { useEffect } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { create } from 'zustand'

const lifecycle = vi.hoisted(() => ({ mounted: vi.fn(), unmounted: vi.fn() }))
const useView = create<{ activeView: string }>(() => ({ activeView: 'home' }))

vi.mock('../../stores/uiStore', () => ({
  useUiStore: (selector: (s: unknown) => unknown) => useView(selector),
}))
vi.mock('../WorkspaceView', () => ({
  WorkspaceView: () => {
    useEffect(() => {
      lifecycle.mounted()
      return lifecycle.unmounted
    }, [])
    return <textarea aria-label="draft" defaultValue="unsent" />
  },
}))
vi.mock('../WhatsNewView', () => ({ WhatsNewView: () => <span>News</span> }))
vi.mock('../AgentSandbox', () => ({ AgentSandbox: () => null }))
vi.mock('../../appViewChunks', () => ({
  loadHomeView: async () => ({ HomeView: () => <span>Home</span> }),
  loadChatView: async () => ({ ChatView: () => <span>Chat</span> }),
}))

import { MainViews } from './index'

beforeEach(() => {
  vi.clearAllMocks()
  useView.setState({ activeView: 'home' })
})

it("mounts the workspace on its first visit and preserves its DOM across Home, Chat and What's New", async () => {
  const { unmount } = render(<MainViews />)
  await screen.findByText('Home')
  expect(lifecycle.mounted).not.toHaveBeenCalled()

  act(() => useView.setState({ activeView: 'workspace' }))
  const draft = screen.getByRole('textbox') as HTMLTextAreaElement
  draft.value = 'unfinished input'

  for (const view of ['home', 'chat', 'whatsNew']) {
    await act(async () => useView.setState({ activeView: view }))
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(draft.isConnected).toBe(true)
    act(() => useView.setState({ activeView: 'workspace' }))
    expect(screen.getByRole('textbox')).toBe(draft)
    expect(draft.value).toBe('unfinished input')
  }
  expect(lifecycle.mounted).toHaveBeenCalledTimes(1)
  expect(lifecycle.unmounted).not.toHaveBeenCalled()
  unmount()
  expect(lifecycle.unmounted).toHaveBeenCalledTimes(1)
})
