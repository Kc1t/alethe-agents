import { afterEach, describe, expect, it, vi } from 'vitest'

import { IDLE_LIVE } from '../../lib/chat/chatStream'
import type { ChatAgent } from '../../lib/types'
import { useProjectsStore } from '../../stores/projectsStore'
import { chatPaneCommands, type ChatPaneCommandsInput } from './chatPaneCommands'

const initial = useProjectsStore.getState()

function commands(agent: ChatAgent, orchestrator: boolean) {
  const { preferences } = initial
  useProjectsStore.setState({
    preferences: {
      ...preferences,
      enabledFeatures: { ...preferences.enabledFeatures, orchestrator },
    },
  })
  const send = vi.fn(async () => undefined)
  const input = {
    t: (key: string) => key,
    pane: 0,
    agent,
    conv: null,
    live: IDLE_LIVE,
    state: { openCodeCommands: {} },
    actions: { send },
    catalog: undefined,
    workCwd: '',
    models: [],
    modes: [],
    effortChoices: [],
    runInTerminal: null,
  } as unknown as ChatPaneCommandsInput
  return { send, list: chatPaneCommands(input) }
}

afterEach(() => useProjectsStore.setState(initial, true))

describe('/orchestrate in a chat', () => {
  it.each(['claude', 'codex', 'opencode'] as const)(
    'sends the task to %s with the request to split it',
    (agent) => {
      const { send, list } = commands(agent, true)
      const command = list.find((entry) => entry.name === 'orchestrate')

      command?.run?.('  fix "the login"  ')
      expect(send).toHaveBeenLastCalledWith(
        0,
        'chatMode.slash.orchestratePrompt\n\nfix "the login"',
      )
      command?.run?.('')
      expect(send).toHaveBeenLastCalledWith(
        0,
        'chatMode.slash.orchestratePrompt\n\nchatMode.slash.orchestrateThis',
      )
    },
  )

  it('is left out while orchestration is off', () => {
    const { list } = commands('claude', false)
    expect(list.some((entry) => entry.name === 'orchestrate')).toBe(false)
  })
})
