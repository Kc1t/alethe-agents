import { describe, expect, it } from 'vitest'

import { openCodeProviderName } from './openCodeProviders'

describe('openCodeProviderName', () => {
  it('writes a provider the way it writes itself, and any other by its id', () => {
    expect(openCodeProviderName('nvidia')).toBe('NVIDIA')
    expect(openCodeProviderName('amd-tokenlab')).toBe('AMD Token Lab')
    expect(openCodeProviderName('ollama-cloud')).toBe('Ollama Cloud')
  })
})
