import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { EMPTY_PROJECTS_FILE } from '../../../lib/types'
import { useChatStore } from '../../../stores/chatStore'
import { useProjectsStore } from '../../../stores/projectsStore'
import { useUiStore } from '../../../stores/uiStore'
import { FindJumpModal } from './FindJumpModal'

vi.mock('../../../lib/terminals/terminalLifecycle', () => ({ cleanupPtys: vi.fn() }))

const conversation = {
  id: 'chat-1',
  agent: 'claude' as const,
  title: 'Café refactor',
  cwd: 'C:\\repo',
  projectId: null,
  model: 'opus',
  permissionMode: 'default' as const,
  sessionId: null,
  createdAt: 1,
  updatedAt: 2,
  messages: [{ role: 'user' as const, id: 'u1', text: 'hi', at: 1 }],
}

beforeEach(() => {
  useProjectsStore.setState({ ...structuredClone(EMPTY_PROJECTS_FILE), hydrated: false })
  useChatStore.setState({
    loaded: true,
    conversations: [conversation],
    panes: [null],
    focusedPane: 0,
  })
  vi.spyOn(useChatStore.getState(), 'load').mockResolvedValue(undefined)
  useUiStore.setState({ activeView: 'workspace' })
  useUiStore.getState().openModal_('findJump')
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('quick open', () => {
  it('matches every word across terminal and project names', () => {
    const store = useProjectsStore.getState()
    const project = store.createProject({ name: 'Alethe' })
    store.createTerminal(project.id, {
      name: 'api server',
      cwd: 'C:\\repo',
      firstTab: { type: 'shell', cwd: 'C:\\repo' },
    })
    render(<FindJumpModal />)
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'alethe SERVER' } })
    const items = screen.getAllByRole('button').filter((b) => b.textContent?.includes('api server'))
    expect(items).toHaveLength(1)
  })

  it('opens a chat by title, accents aside, in the chat view', () => {
    render(<FindJumpModal />)
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'cafe' } })
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' })
    expect(useChatStore.getState().panes[0]).toBe('chat-1')
    expect(useUiStore.getState().activeView).toBe('chat')
    expect(useUiStore.getState().openModal).toBeNull()
  })
})

describe('quick open chats in projects', () => {
  it('opens a project chat as a workspace pane, then reuses that pane', () => {
    const project = useProjectsStore.getState().createProject({ name: 'App' })
    useChatStore.setState({ conversations: [{ ...conversation, projectId: project.id }] })
    render(<FindJumpModal />)
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'refactor' } })
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' })
    const panes = () =>
      useProjectsStore
        .getState()
        .projects[0].terminals.filter((term) => term.chatConversationId === 'chat-1')
    expect(panes()).toHaveLength(1)
    expect(useUiStore.getState().activeView).toBe('workspace')
    cleanup()
    useUiStore.getState().openModal_('findJump')
    render(<FindJumpModal />)
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'refactor' } })
    expect(screen.getAllByText('Café refactor')).toHaveLength(1)
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' })
    expect(panes()).toHaveLength(1)
  })
})

describe('quick open keyboard', () => {
  it('scrolls the selected entry into view', () => {
    const scrolled = vi.fn()
    Element.prototype.scrollIntoView = scrolled
    const store = useProjectsStore.getState()
    const project = store.createProject({ name: 'App' })
    for (const name of ['one', 'two']) {
      store.createTerminal(project.id, {
        name,
        cwd: 'C:\\',
        firstTab: { type: 'shell', cwd: 'C:\\' },
      })
    }
    render(<FindJumpModal />)
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'ArrowDown' })
    expect(scrolled).toHaveBeenCalledWith({ block: 'nearest' })
  })
})
