import { beforeEach, describe, expect, it, vi } from 'vitest'

const endpoint = vi.fn(async () => 'http://127.0.0.1:4100')
const token = vi.fn(async () => 'tok')
vi.mock('../tauri', () => ({
  agentHooksEndpoint: () => endpoint(),
  agentHooksToken: () => token(),
}))

import { opencodeBridgeEnv } from './opencodeBridgeEnv'

beforeEach(() => {
  endpoint.mockClear()
  token.mockClear()
})

describe('opencodeBridgeEnv', () => {
  it('gives an opencode terminal the listener endpoint and token', async () => {
    expect(await opencodeBridgeEnv('opencode')).toEqual({
      ALETHE_BRIDGE_ENDPOINT: 'http://127.0.0.1:4100',
      ALETHE_BRIDGE_TOKEN: 'tok',
    })
  })

  it('leaves other agents and WSL terminals alone', async () => {
    expect(await opencodeBridgeEnv('claude')).toEqual({})
    expect(await opencodeBridgeEnv(undefined)).toEqual({})
    expect(await opencodeBridgeEnv('opencode', true)).toEqual({})
    expect(endpoint).not.toHaveBeenCalled()
  })

  it('still launches without the bridge when the listener is not up', async () => {
    endpoint.mockRejectedValueOnce(new Error('the agent listener is not available yet'))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await opencodeBridgeEnv('opencode')).toEqual({})
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })
})
