import { describe, expect, it } from 'vitest'

import { cheapestCodexModel } from './commitSuggestSettings'

const model = (id: string) => ({ model: id, name: id, defaultEffort: null, efforts: ['low'] })

describe('cheapestCodexModel', () => {
  it('picks the mini model, the shortest one when there are several', () => {
    expect(
      cheapestCodexModel([model('gpt-6.2'), model('gpt-6.2-codex-mini'), model('gpt-6.2-mini')])
        ?.model,
    ).toBe('gpt-6.2-mini')
  })

  it('leaves the choice to Codex when there is no mini model', () => {
    expect(cheapestCodexModel([model('gpt-6.2'), model('gpt-6.2-sol')])).toBeNull()
  })
})
