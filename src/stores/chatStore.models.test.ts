import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  chatClaudeModels,
  discoverProviderModels,
  openCodeFreewayInUse,
  orchestratorCodexModels,
} from '../lib/tauri'
import { useChatStore } from './chatStore'
import { DEFAULT_MODEL, MODEL_LIST_MAX_AGE_MS } from './chatStore.constants'

vi.mock('../lib/tauri', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/tauri')>()),
  chatClaudeModels: vi.fn(),
  orchestratorCodexModels: vi.fn(),
  discoverProviderModels: vi.fn(),
  openCodeFreewayInUse: vi.fn(),
}))

const OPUS_5_5 = { id: 'claude-opus-5-5', name: 'Claude Opus 5.5' }
const OPUS_5_6 = { id: 'claude-opus-5-6', name: 'Claude Opus 5.6' }
const SONNET_5_5 = { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5' }
const claudeModels = vi.mocked(chatClaudeModels)
const codexModels = vi.mocked(orchestratorCodexModels)
let now = Date.UTC(2026, 11, 22)

const later = (ms: number) => {
  now += ms
  vi.setSystemTime(now)
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers({ toFake: ['Date'] })
  later(MODEL_LIST_MAX_AGE_MS * 10)
  useChatStore.setState({
    claudeModels: null,
    codexModels: null,
    draftAgent: 'claude',
    draftModel: DEFAULT_MODEL.claude,
  })
})

afterAll(() => {
  vi.useRealTimers()
})

describe('the chat model lists', () => {
  it('asks again once the list is old, so a newly released model shows up', async () => {
    claudeModels.mockResolvedValueOnce([OPUS_5_5, SONNET_5_5])
    await useChatStore.getState().loadClaudeModels()
    await useChatStore.getState().loadClaudeModels()
    expect(claudeModels).toHaveBeenCalledTimes(1)

    claudeModels.mockResolvedValueOnce([OPUS_5_6, OPUS_5_5, SONNET_5_5])
    later(MODEL_LIST_MAX_AGE_MS + 1)
    await useChatStore.getState().loadClaudeModels()

    expect(claudeModels).toHaveBeenCalledTimes(2)
    expect(useChatStore.getState().claudeModels).toEqual([OPUS_5_6, OPUS_5_5, SONNET_5_5])
  })

  it('moves a draft on the newest Opus to the new one, but keeps a model the person picked', async () => {
    claudeModels.mockResolvedValueOnce([OPUS_5_5, SONNET_5_5])
    await useChatStore.getState().loadClaudeModels()
    expect(useChatStore.getState().draftModel).toBe(OPUS_5_5.id)

    claudeModels.mockResolvedValueOnce([OPUS_5_6, OPUS_5_5, SONNET_5_5])
    later(MODEL_LIST_MAX_AGE_MS + 1)
    await useChatStore.getState().loadClaudeModels()
    expect(useChatStore.getState().draftModel).toBe(OPUS_5_6.id)

    useChatStore.setState({ draftModel: SONNET_5_5.id })
    claudeModels.mockResolvedValueOnce([OPUS_5_6, OPUS_5_5, SONNET_5_5])
    later(MODEL_LIST_MAX_AGE_MS + 1)
    await useChatStore.getState().loadClaudeModels()
    expect(useChatStore.getState().draftModel).toBe(SONNET_5_5.id)
  })

  it('keeps the last list when a refresh fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    claudeModels.mockResolvedValueOnce([OPUS_5_5])
    await useChatStore.getState().loadClaudeModels()

    claudeModels.mockRejectedValueOnce(new Error('offline'))
    later(MODEL_LIST_MAX_AGE_MS + 1)
    await useChatStore.getState().loadClaudeModels()

    expect(useChatStore.getState().claudeModels).toEqual([OPUS_5_5])
  })

  it('refreshes the Codex list the same way', async () => {
    const gpt = { model: 'gpt-5.5', name: 'GPT-5.5', defaultEffort: null, efforts: ['low'] }
    const next = { model: 'gpt-5.6', name: 'GPT-5.6', defaultEffort: null, efforts: ['low'] }
    codexModels.mockResolvedValueOnce([gpt])
    await useChatStore.getState().loadCodexModels()

    codexModels.mockResolvedValueOnce([next, gpt])
    later(MODEL_LIST_MAX_AGE_MS + 1)
    await useChatStore.getState().loadCodexModels()

    expect(useChatStore.getState().codexModels).toEqual([next, gpt])
  })
})

describe('the models of OpenCode', () => {
  const HY4 = 'opencode/hy4-flash-free'
  const load = async () => {
    await useChatStore.getState().loadOpenCodeModels()
    return useChatStore.getState()
  }

  it('takes what Freeway offers, and forgets it once Freeway is off', async () => {
    const freeway = {
      model: null,
      combos: [{ id: 'recommended', name: 'Recommended', order: [HY4] }],
      active: 'recommended',
      state: { effective: HY4, models: [{ ref: HY4, name: 'Hy4.1 Flash' }] },
    }
    vi.mocked(discoverProviderModels).mockResolvedValue([{ id: HY4, label: HY4 }])
    vi.mocked(openCodeFreewayInUse).mockResolvedValueOnce(freeway)
    expect(await load()).toMatchObject({
      openCodeFreeway: freeway,
      openCodeModels: [{ id: HY4, name: 'Hy4.1 Flash' }],
    })

    vi.mocked(openCodeFreewayInUse).mockResolvedValueOnce(null)
    expect((await load()).openCodeFreeway).toBeNull()
  })
})
