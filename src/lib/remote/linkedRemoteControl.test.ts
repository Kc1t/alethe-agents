import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useProjectsStore } from '../../stores/projectsStore'
import { EMPTY_PROJECTS_FILE } from '../types'
import { turnOffForLinkedComputers, turnOnForLinkedComputers } from './linkedRemoteControl'

const mocks = vi.hoisted(() => ({
  linked: vi.fn<() => Promise<{ id: string }[]>>(),
  devices: vi.fn<() => Promise<number>>(),
}))
vi.mock('../tauri/linkedComputers', () => ({ linkedComputers: mocks.linked }))
vi.mock('../tauri/misc', () => ({ remoteControlConnectedDevices: mocks.devices }))

const isOn = () => useProjectsStore.getState().preferences.remoteEnabled
const set = useProjectsStore.getState().setPreferences

beforeEach(async () => {
  mocks.devices.mockResolvedValue(0)
  await turnOffForLinkedComputers()
  useProjectsStore.setState({ ...structuredClone(EMPTY_PROJECTS_FILE), hydrated: false })
  set({ remoteAllowComputerControl: true, remoteEnabled: false })
  mocks.linked.mockResolvedValue([{ id: 'link-1' }])
})

describe('remote control for linked computers', () => {
  it('turns on for a linked computer and off again with the plugin', async () => {
    await turnOnForLinkedComputers()
    expect(isOn()).toBe(true)
    await turnOffForLinkedComputers()
    expect(isOn()).toBe(false)
  })

  it('stays off with nobody linked, or when agents may not work here', async () => {
    mocks.linked.mockResolvedValue([])
    await turnOnForLinkedComputers()
    expect(isOn()).toBe(false)
    mocks.linked.mockResolvedValue([{ id: 'link-1' }])
    set({ remoteAllowComputerControl: false })
    await turnOnForLinkedComputers()
    expect(isOn()).toBe(false)
  })

  it('leaves it on when the person turned it on, or a phone is using it', async () => {
    set({ remoteEnabled: true })
    await turnOnForLinkedComputers()
    await turnOffForLinkedComputers()
    expect(isOn()).toBe(true)

    set({ remoteEnabled: false })
    await turnOnForLinkedComputers()
    mocks.devices.mockResolvedValue(1)
    await turnOffForLinkedComputers()
    expect(isOn()).toBe(true)
  })
})
