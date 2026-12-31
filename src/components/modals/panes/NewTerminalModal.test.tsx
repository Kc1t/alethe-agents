import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { en } from '../../../lib/i18n/messages/en'
import type { Preferences, Project, Terminal } from '../../../lib/types'
import { useChatStore } from '../../../stores/chatStore'
import { useProjectsStore } from '../../../stores/projectsStore'
import { useUiStore } from '../../../stores/uiStore'
import { NewTerminalModal } from './NewTerminalModal'

const projectsInitial = useProjectsStore.getState()
const uiInitial = useUiStore.getState()
const chatInitial = useChatStore.getState()

const createAgentTerminal = vi.fn(async () => ({ id: 'planner' }) as Terminal)
const createOrchestratorPane = vi.fn(() => ({ id: 'board' }) as Terminal)
const groupPanes = vi.fn()

function openDialog(
  modalContext: Record<string, unknown> = {},
  preferences: Partial<Preferences> = {},
) {
  useProjectsStore.setState({
    projects: [
      { id: 'project', name: 'Project', defaultCwd: '/repo', terminals: [] } as unknown as Project,
    ],
    preferences: {
      ...projectsInitial.preferences,
      language: 'en',
      lastOrchestration: 'off',
      ...preferences,
    },
    createAgentTerminal,
    createOrchestratorPane,
    groupPanes,
  })
  useUiStore.setState({
    openModal: 'newTerminal',
    modalContext: { projectId: 'project', ...modalContext },
  })
  render(<NewTerminalModal />)
}

const orchestrate = () => screen.getByRole('switch', { name: new RegExp(en['term.orchestrate']) })
const agentField = () =>
  screen.getByRole('combobox', {
    name: new RegExp(`${en['term.agentLabel']}|${en['term.plannerLabel']}`),
  })
const createMore = () => screen.getByRole('button', { name: en['term.createMore'] })
const confirm = (label: string) =>
  fireEvent.click(screen.getByRole('button', { name: new RegExp(label) }))

beforeEach(() => vi.clearAllMocks())
afterEach(() => {
  cleanup()
  useProjectsStore.setState(projectsInitial, true)
  useUiStore.setState(uiInitial, true)
  useChatStore.setState(chatInitial, true)
})

describe('new session dialog', () => {
  it('opens a plain session unless Orchestrate is on', async () => {
    openDialog()
    expect(orchestrate().getAttribute('aria-checked')).toBe('false')
    confirm('Claude')

    await waitFor(() => expect(createAgentTerminal).toHaveBeenCalledTimes(1))
    expect(createAgentTerminal).toHaveBeenCalledWith(
      'project',
      expect.objectContaining({ orchestrate: false }),
    )
    expect(useProjectsStore.getState().preferences.lastOrchestration).toBe('off')
  })

  it('marks the session, turns the feature on and leaves the board out when minimal', async () => {
    openDialog()
    fireEvent.click(orchestrate())
    confirm(en['term.createOrchestration'])

    await waitFor(() => expect(createAgentTerminal).toHaveBeenCalledTimes(1))
    expect(createAgentTerminal).toHaveBeenCalledWith(
      'project',
      expect.objectContaining({ orchestrate: true }),
    )
    const { preferences } = useProjectsStore.getState()
    expect(preferences.enabledFeatures.orchestrator).toBe(true)
    expect(preferences.lastOrchestration).toBe('minimal')
    expect(createOrchestratorPane).not.toHaveBeenCalled()
  })

  it('opens a chat with OpenCode', async () => {
    const createConversation = vi.fn(() => 'conversation')
    const createChatPane = vi.fn(() => ({ id: 'chat' }) as Terminal)
    useChatStore.setState({ createConversation })
    useProjectsStore.setState({ createChatPane })
    openDialog({}, { lastSessionMode: 'chat' })
    fireEvent.click(agentField())
    fireEvent.click(screen.getByRole('option', { name: /OpenCode/ }))
    confirm(en['term.openChat'])

    await waitFor(() => expect(createChatPane).toHaveBeenCalledTimes(1))
    expect(createConversation).toHaveBeenCalledWith(expect.objectContaining({ agent: 'opencode' }))
  })

  it('lets OpenCode hand work to workers from a chat', () => {
    openDialog({}, { lastSessionMode: 'chat' })
    fireEvent.click(agentField())
    fireEvent.click(screen.getByRole('option', { name: /OpenCode/ }))
    fireEvent.click(orchestrate())
    expect(agentField()).toHaveTextContent('OpenCode')
  })

  it('leaves OpenCode out of a terminal that hands work to workers', () => {
    openDialog({}, { lastSessionMode: 'terminal' })
    fireEvent.click(agentField())
    fireEvent.click(screen.getByRole('option', { name: /OpenCode/ }))
    fireEvent.click(orchestrate())

    expect(agentField()).toHaveTextContent('Claude Code')
    fireEvent.click(agentField())
    expect(screen.queryByRole('option', { name: /OpenCode/ })).toBeNull()
  })

  it('keeps every choice after the first of several sessions', async () => {
    openDialog()
    fireEvent.click(orchestrate())
    fireEvent.click(createMore())
    confirm(en['term.createOrchestration'])
    await waitFor(() => expect(createAgentTerminal).toHaveBeenCalledTimes(1))

    expect(createMore().getAttribute('aria-pressed')).toBe('true')
    expect(orchestrate().getAttribute('aria-checked')).toBe('true')
    confirm(en['term.createOrchestration'])
    await waitFor(() => expect(createAgentTerminal).toHaveBeenCalledTimes(2))
    expect(useUiStore.getState().openModal).toBe('newTerminal')
  })

  it('counts a planner added from a board as already chosen', async () => {
    openDialog({ titleKey: 'term.newPlannerTitle', only: ['claude', 'codex'] })
    expect(screen.queryByRole('switch', { name: new RegExp(en['term.orchestrate']) })).toBeNull()
    confirm('Claude')

    await waitFor(() => expect(createAgentTerminal).toHaveBeenCalledTimes(1))
    expect(createAgentTerminal).toHaveBeenCalledWith(
      'project',
      expect.objectContaining({ orchestrate: true }),
    )
  })
})
