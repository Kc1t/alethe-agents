import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  cachedCliLauncher,
  chatClaudeModels,
  discoverProviderModels,
  openCodeFreewayInUse,
  orchestratorCodexModels,
  refreshCliLauncher,
} from '../../lib/tauri'
import { EMPTY_PROJECTS_FILE } from '../../lib/types'
import { useChatStore } from '../../stores/chatStore'
import { useProjectsStore } from '../../stores/projectsStore'
import { CallableTools } from '.'

vi.mock('../../lib/tauri', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/tauri')>()),
  cachedCliLauncher: vi.fn(),
  refreshCliLauncher: vi.fn(),
  chatClaudeModels: vi.fn(),
  orchestratorCodexModels: vi.fn(),
  discoverProviderModels: vi.fn(),
  openCodeFreewayInUse: vi.fn(),
}))

const codexModel = (model: string, name: string) => ({
  model,
  name,
  defaultEffort: 'medium',
  efforts: ['medium'],
})
const listed = (...ids: string[]) => ids.map((id) => ({ id, label: id }))
const freeway = {
  model: null,
  active: 'work',
  combos: [
    { id: 'work', name: 'Work', order: ['nvidia/kimi-k3.1', 'zen-lab/hy4', 'nvidia/glm-5.3'] },
    { id: 'fast', name: 'Fast', order: ['zen-lab/hy4'] },
  ],
  state: {
    effective: 'nvidia/kimi-k3.1',
    models: [
      { ref: 'nvidia/kimi-k3.1', name: 'Kimi K3.1' },
      { ref: 'nvidia/glm-5.3', name: 'GLM 5.3' },
      { ref: 'zen-lab/hy4', name: 'Hy4' },
    ],
  },
}
const OPENCODE = listed('freeway/work', 'nvidia/kimi-k3.1', 'nvidia/glm-5.3', 'zen-lab/hy4')

const orchestration = () => useProjectsStore.getState().preferences.orchestration
const agent = (name: string) => within(screen.getByRole('group', { name }))
const flip = (name: string) =>
  fireEvent.click(screen.getByRole('switch', { name: `Let planners call ${name}` }))

async function open() {
  render(<CallableTools />)
  await waitFor(() =>
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Refresh lists' }).disabled).toBe(
      false,
    ),
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  useProjectsStore.setState({ ...structuredClone(EMPTY_PROJECTS_FILE), hydrated: true })
  useChatStore.setState({
    codexModels: null,
    claudeModels: null,
    openCodeModels: null,
    openCodeFreeway: null,
  })
  vi.mocked(cachedCliLauncher).mockImplementation(async (command) => `/bin/${command}`)
  vi.mocked(refreshCliLauncher).mockImplementation(async (command) => `/bin/${command}`)
  vi.mocked(chatClaudeModels).mockResolvedValue([])
  vi.mocked(orchestratorCodexModels).mockResolvedValue([codexModel('gpt-6.1-sol', 'GPT-6.1 Sol')])
  vi.mocked(openCodeFreewayInUse).mockResolvedValue(freeway)
  vi.mocked(discoverProviderModels).mockImplementation(async (provider) =>
    provider === 'opencode' ? OPENCODE : [{ id: 'gemini-3-pro', label: 'Gemini 3 Pro' }],
  )
})

describe('CallableTools', () => {
  it('has a switch for each agent and each model under it, all on', async () => {
    await open()

    expect(agent('Codex').getByText('GPT-6.1 Sol')).toBeTruthy()
    expect(agent('Claude Code').getByText('3 of 3 on')).toBeTruthy()
    expect(agent('Antigravity').getByText('Gemini 3 Pro')).toBeTruthy()
    const switches = screen.getAllByRole('switch')
    expect(switches.every((element) => element.getAttribute('aria-checked') === 'true')).toBe(true)
  })

  it('brings every combo of OpenCode, with the models each one goes through', async () => {
    await open()

    const openCode = agent('OpenCode')
    expect(openCode.getByText('Work')).toBeTruthy()
    expect(openCode.getByText('Fast')).toBeTruthy()
    expect(openCode.getByText('Kimi K3.1 → Hy4 → +1').title).toBe('Kimi K3.1 → Hy4 → GLM 5.3')
    expect(openCode.queryByText('NVIDIA')).toBeNull()

    fireEvent.click(openCode.getByRole('button', { name: 'See more models (3)' }))
    fireEvent.click(openCode.getByRole('button', { name: /NVIDIA/ }))
    expect(openCode.getByText('GLM 5.3')).toBeTruthy()
    expect(openCode.getByText('Zen Lab')).toBeTruthy()
  })

  it('saves what is turned off and drops it when it is back on', async () => {
    await open()

    flip('Haiku')
    flip('Work')
    flip('Codex')
    expect(orchestration().turnedOff).toEqual(['claude:haiku', 'opencode:freeway/work', 'codex'])
    expect(agent('Claude Code').getByText('2 of 3 on')).toBeTruthy()

    flip('Codex')
    expect(orchestration().turnedOff).toEqual(['claude:haiku', 'opencode:freeway/work'])
  })

  it('locks the models of an agent that is off', async () => {
    await open()

    flip('Claude Code')
    expect(agent('Claude Code').getByText('Off')).toBeTruthy()
    const opus = screen.getByRole<HTMLButtonElement>('switch', { name: 'Let planners call Opus' })
    expect(opus.disabled).toBe(true)
    expect(opus.getAttribute('aria-checked')).toBe('true')
  })

  it('says that a combo still goes through a model that is off', async () => {
    await open()
    const note = /goes through all of its models/
    expect(screen.queryByText(note)).toBeNull()

    fireEvent.click(agent('OpenCode').getByRole('button', { name: 'See more models (3)' }))
    flip('NVIDIA')
    expect(orchestration().turnedOff).toEqual(['opencode:nvidia/'])
    expect(screen.getByText(note)).toBeTruthy()

    flip('Work')
    expect(screen.queryByText(note)).toBeNull()
  })

  it('leaves the planner alone once every agent is off', async () => {
    await open()
    expect(screen.getByText('Applies to all')).toBeTruthy()

    for (const name of ['Codex', 'Claude Code', 'OpenCode', 'Antigravity']) flip(name)
    expect(screen.getByText('Works alone')).toBeTruthy()
  })

  it('offers to install an agent that is not there, and finds it on a refresh', async () => {
    vi.mocked(cachedCliLauncher).mockImplementation(async (command) =>
      command === 'codex' ? null : `/bin/${command}`,
    )
    await open()

    expect(agent('Codex').getByText('Not installed')).toBeTruthy()
    expect(agent('Codex').getByRole('button', { name: 'Install' })).toBeTruthy()
    expect(agent('Codex').queryByRole('switch')).toBeNull()

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Refresh lists' })))
    expect(await agent('Codex').findByText('GPT-6.1 Sol')).toBeTruthy()
  })

  it('reads the lists again on a refresh, however recent they are', async () => {
    await open()
    vi.mocked(orchestratorCodexModels).mockResolvedValue([codexModel('gpt-7', 'GPT-7')])

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Refresh lists' })))
    expect(await agent('Codex').findByText('GPT-7')).toBeTruthy()
  })

  it('keeps an agent with no list to show, on its default model', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.mocked(orchestratorCodexModels).mockRejectedValue(new Error('signed out'))
    await open()

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Refresh lists' })))
    expect(agent('Codex').getByText('Default model')).toBeTruthy()
    flip('Codex')
    expect(orchestration().turnedOff).toEqual(['codex'])
  })
})
