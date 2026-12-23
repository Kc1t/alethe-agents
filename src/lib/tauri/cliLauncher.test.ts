import { beforeEach, describe, expect, it, vi } from 'vitest'

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }))
vi.mock('@tauri-apps/api/core', () => ({ invoke }))

import { cachedCliLauncher, forgetCliLauncher, refreshCliLauncher } from './cliLauncher'

describe('cachedCliLauncher', () => {
  beforeEach(() => {
    invoke.mockReset()
    forgetCliLauncher('claude')
  })

  it('asks the backend once per CLI and answers later boots from the cache', async () => {
    invoke.mockResolvedValue('C:/bin/claude.cmd')
    const [first, second] = await Promise.all([
      cachedCliLauncher('claude'),
      cachedCliLauncher('claude'),
    ])
    expect(await cachedCliLauncher('claude')).toBe('C:/bin/claude.cmd')
    expect(first).toBe('C:/bin/claude.cmd')
    expect(second).toBe('C:/bin/claude.cmd')
    expect(invoke).toHaveBeenCalledTimes(1)
  })

  it('never keeps a miss or a failed lookup', async () => {
    invoke.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('ipc down'))
    expect(await cachedCliLauncher('claude')).toBeNull()
    await expect(cachedCliLauncher('claude')).rejects.toThrow('ipc down')
    invoke.mockResolvedValueOnce('C:/bin/claude.cmd')
    expect(await cachedCliLauncher('claude')).toBe('C:/bin/claude.cmd')
    expect(invoke).toHaveBeenCalledTimes(3)
  })

  it('asks again after forgetCliLauncher', async () => {
    invoke.mockResolvedValue('C:/bin/claude.cmd')
    await cachedCliLauncher('claude')
    forgetCliLauncher('claude')
    await cachedCliLauncher('claude')
    expect(invoke).toHaveBeenCalledTimes(2)
  })

  it('takes the answer of refreshCliLauncher', async () => {
    invoke.mockResolvedValueOnce('C:/old/claude.cmd')
    await cachedCliLauncher('claude')
    invoke.mockResolvedValueOnce('C:/new/claude.cmd')
    expect(await refreshCliLauncher('claude')).toBe('C:/new/claude.cmd')
    expect(await cachedCliLauncher('claude')).toBe('C:/new/claude.cmd')
    invoke.mockResolvedValueOnce(null)
    await refreshCliLauncher('claude')
    invoke.mockResolvedValueOnce(null)
    expect(await cachedCliLauncher('claude')).toBeNull()
    expect(invoke).toHaveBeenLastCalledWith('find_cli_launcher', { agent: 'claude' })
  })
})
