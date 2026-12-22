import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { PluginContext } from '../../lib/plugins'
import type * as tauri from '../../lib/tauri'
import { EMPTY_PROJECTS_FILE } from '../../lib/types'
import { useProjectsStore } from '../../stores/projectsStore'
import { BUNDLED_PLUGINS } from '..'
import plugin from './main'
import { COMPUTERS_COMMAND_ID, COMPUTERS_MANIFEST, COMPUTERS_MODAL_ID } from './manifest'
import { useComputersStore } from './store'

const calls = vi.hoisted((): string[] => [])
const mocks = vi.hoisted(() => ({
  setActive: vi.fn<typeof tauri.setLinkedComputersActive>(),
}))
vi.mock('../../lib/tauri', async (importOriginal) => ({
  ...(await importOriginal<typeof tauri>()),
  setLinkedComputersActive: mocks.setActive,
  linkDesk: async () => {
    calls.push('desk')
    throw new Error('not in a test')
  },
}))
vi.mock('../../lib/remote/linkedRemoteControl', () => ({
  turnOnForLinkedComputers: async () => {
    calls.push('remote on')
  },
  turnOffForLinkedComputers: async () => {
    calls.push('remote off')
  },
}))

const commands = new Map<string, () => void>()
const events = new Map<string, () => void>()
const openModal = vi.fn<(id: string) => void>()
const dispose = { dispose: () => undefined }

const context = {
  registerView: () => dispose,
  registerCommand: (id: string, run: () => void) => {
    commands.set(id, run)
    return dispose
  },
  listen: (event: string, handler: () => void) => {
    events.set(event, handler)
    return dispose
  },
  contributes: { modal: () => dispose, overlay: () => dispose },
  ui: { openModal },
}

beforeEach(() => {
  vi.clearAllMocks()
  calls.length = 0
  commands.clear()
  events.clear()
  mocks.setActive.mockImplementation(async (active) => {
    calls.push(active ? 'on' : 'off')
  })
  useProjectsStore.setState({ ...structuredClone(EMPTY_PROJECTS_FILE), hydrated: true })
})

const activate = () => plugin.activate(context as unknown as PluginContext)

describe('the Computers plugin', () => {
  it('ships turned off', () => {
    const entry = BUNDLED_PLUGINS.find(({ manifest }) => manifest === COMPUTERS_MANIFEST)
    expect(entry?.startsOff).toBe(true)
    expect(BUNDLED_PLUGINS.filter(({ startsOff }) => startsOff)).toHaveLength(1)
  })

  it('makes this computer reachable when it starts, and opens from the command', async () => {
    await activate()
    expect(calls).toEqual(['on', 'desk', 'remote on'])
    commands.get(COMPUTERS_COMMAND_ID)?.()
    expect(openModal).toHaveBeenCalledWith(COMPUTERS_MODAL_ID)
  })

  it('turns remote control on when a link is made', async () => {
    await activate()
    calls.length = 0
    events.get('computers-linked')?.()
    expect(calls).toEqual(['remote on'])
  })

  it('takes this computer off the network when it is turned off', async () => {
    await activate()
    calls.length = 0
    useComputersStore.setState({ error: 'old' })
    await plugin.deactivate?.()
    expect(calls).toEqual(['off', 'remote off'])
    expect(useComputersStore.getState()).toMatchObject({ desk: null, computers: [], error: null })
  })
})
