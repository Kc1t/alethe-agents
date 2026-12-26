import { beforeEach, describe, expect, it, vi } from 'vitest'

import { chatClaudeModels, discoverProviderModels, orchestratorCodexModels } from '../tauri'
import { providerModels } from './providerModels'

vi.mock('../tauri', () => ({
  chatClaudeModels: vi.fn(),
  discoverProviderModels: vi.fn(),
  orchestratorCodexModels: vi.fn(),
}))

beforeEach(() => {
  vi.clearAllMocks()
})

describe('providerModels', () => {
  it('lists the Claude models the account can use, newest first', async () => {
    vi.mocked(chatClaudeModels).mockResolvedValue([
      { id: 'claude-opus-5-6', name: 'Claude Opus 5.6' },
      { id: 'claude-sonnet-5-6', name: 'Claude Sonnet 5.6' },
    ])

    await expect(providerModels('claude')).resolves.toEqual([
      { id: 'claude-opus-5-6', label: 'Claude Opus 5.6' },
      { id: 'claude-sonnet-5-6', label: 'Claude Sonnet 5.6' },
    ])
    expect(discoverProviderModels).not.toHaveBeenCalled()
  })

  it('lists the models the installed Codex offers', async () => {
    vi.mocked(orchestratorCodexModels).mockResolvedValue([
      { model: 'gpt-5.5', name: 'GPT-5.5', defaultEffort: 'medium', efforts: ['low', 'medium'] },
    ])

    await expect(providerModels('codex')).resolves.toEqual([{ id: 'gpt-5.5', label: 'GPT-5.5' }])
    expect(discoverProviderModels).not.toHaveBeenCalled()
  })

  it('asks the CLI for every other provider', async () => {
    vi.mocked(discoverProviderModels).mockResolvedValue([{ id: 'composer-2', label: 'Composer 2' }])

    await expect(providerModels('cursor')).resolves.toEqual([
      { id: 'composer-2', label: 'Composer 2' },
    ])
    expect(discoverProviderModels).toHaveBeenCalledWith('cursor')
  })

  it('passes a failed Claude lookup on, so the picker can fall back', async () => {
    vi.mocked(chatClaudeModels).mockRejectedValue('no_token')

    await expect(providerModels('claude')).rejects.toBe('no_token')
  })
})
