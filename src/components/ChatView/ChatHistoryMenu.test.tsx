import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { ClaudeSessionMeta } from '../../lib/tauri'
import type { ChatConversation } from '../../lib/types'
import { useChatStore } from '../../stores/chatStore'
import { ChatHistoryMenu } from './ChatHistoryMenu'

const listClaudeSessions = vi.hoisted(() => vi.fn())

vi.mock('../../lib/tauri', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/tauri')>()),
  listClaudeSessions,
}))

const CWD = 'C:\\repo'
const bindGridPane = vi.fn()
const continueSession = vi.fn(async () => 'resumed-conv')

function conversation(over: Partial<ChatConversation>): ChatConversation {
  return {
    id: 'conv-1',
    agent: 'claude',
    title: 'Alethe chat',
    cwd: CWD,
    projectId: 'p1',
    model: 'opus',
    permissionMode: 'default',
    sessionId: 'attached',
    createdAt: 1,
    updatedAt: 1,
    messages: [{ role: 'user', text: 'hi' }],
    ...over,
  } as ChatConversation
}

function session(id: string, over: Partial<ClaudeSessionMeta> = {}): ClaudeSessionMeta {
  return {
    id,
    title: null,
    first_user_prompt: null,
    message_count: 2,
    modified_at_ms: Date.now(),
    size_bytes: 10,
    ...over,
  }
}

function renderMenu(conversationId = 'conv-1') {
  render(
    <ChatHistoryMenu
      openRequest={1}
      pane="pane-a"
      conversationId={conversationId}
      projectId="p1"
    />,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  useChatStore.setState({
    conversations: [conversation({})],
    gridPanes: { 'pane-a': 'conv-1' },
    bindGridPane,
    continueSession,
    newConversation: vi.fn(),
  })
  listClaudeSessions.mockResolvedValue([
    session('attached', { title: 'Already in Alethe' }),
    session('desktop', { title: 'Named in Claude desktop' }),
    session('prompt-only', { first_user_prompt: 'refactor the parser' }),
    session('noise', { first_user_prompt: '<command-name>/clear</command-name>' }),
  ])
})

describe('ChatHistoryMenu', () => {
  it("lists the folder's Claude sessions that no conversation holds yet", async () => {
    renderMenu()
    expect(screen.getByText('Alethe chat')).toBeTruthy()
    await screen.findByText('Named in Claude desktop')
    expect(listClaudeSessions).toHaveBeenCalledWith(CWD)
    expect(screen.getByText('refactor the parser')).toBeTruthy()
    expect(screen.queryByText('Already in Alethe')).toBeNull()
    expect(screen.queryByText(/command-name/)).toBeNull()
  })

  it('shows a loading state until the sessions arrive', async () => {
    let resolve: (list: ClaudeSessionMeta[]) => void = () => {}
    listClaudeSessions.mockReturnValue(new Promise((done) => (resolve = done)))
    renderMenu()
    expect(screen.getByRole('status')).toBeTruthy()
    await act(async () => resolve([session('late', { title: 'Late session' })]))
    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.getByText('Late session')).toBeTruthy()
  })

  it('filters both sections with the search', async () => {
    renderMenu()
    await screen.findByText('Named in Claude desktop')
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'parser' } })
    expect(screen.getByText('refactor the parser')).toBeTruthy()
    expect(screen.queryByText('Named in Claude desktop')).toBeNull()
    expect(screen.queryByText('Alethe chat')).toBeNull()
  })

  it('continues a picked session in this pane', async () => {
    renderMenu()
    fireEvent.click(await screen.findByText('Named in Claude desktop'))
    expect(continueSession).toHaveBeenCalledWith(
      {
        agent: 'claude',
        cwd: CWD,
        projectId: 'p1',
        sessionId: 'desktop',
        title: 'Named in Claude desktop',
      },
      false,
    )
    await waitFor(() => expect(bindGridPane).toHaveBeenCalledWith('pane-a', 'resumed-conv'))
  })

  it('does not look for Claude sessions in a Codex chat', () => {
    useChatStore.setState({ conversations: [conversation({ agent: 'codex' })] })
    renderMenu()
    expect(screen.getByText('Alethe chat')).toBeTruthy()
    expect(listClaudeSessions).not.toHaveBeenCalled()
  })
})
