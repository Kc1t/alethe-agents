import { describe, expect, it } from 'vitest'

import type { ClaudeCatalog } from '../../lib/tauri'
import { effortLevels } from './chatOptions'

const catalog: ClaudeCatalog = {
  commands: [],
  agents: [],
  mcpServers: [],
  models: [
    {
      value: 'opus',
      resolvedModel: 'claude-opus-5-5[1m]',
      displayName: 'Opus',
      supportedEffortLevels: ['low', 'high'],
    },
    { value: 'haiku', resolvedModel: 'claude-haiku-4-5', displayName: 'Haiku' },
  ],
}

describe('effortLevels', () => {
  it('matches the resolved model with or without its context suffix', () => {
    expect(effortLevels('claude', 'claude-opus-5-5', catalog, null, null)).toEqual(['low', 'high'])
    expect(effortLevels('claude', 'claude-opus-5-5[1m]', catalog, null, null)).toEqual([
      'low',
      'high',
    ])
    expect(effortLevels('claude', 'opus', catalog, null, null)).toEqual(['low', 'high'])
  })

  it('keeps offering effort while the catalog is missing or does not know the model', () => {
    expect(effortLevels('claude', 'claude-opus-5-5', null, null, null).length).toBeGreaterThan(0)
    expect(effortLevels('claude', 'claude-new-model', catalog, null, null).length).toBeGreaterThan(
      0,
    )
    expect(effortLevels('codex', 'gpt-5', null, null, null).length).toBeGreaterThan(0)
  })

  it('hides effort for a model the CLI says has none', () => {
    expect(effortLevels('claude', 'haiku', catalog, null, null)).toEqual([])
  })

  it('offers the levels an Antigravity model takes', () => {
    const models = [{ id: 'gemini-helium', name: 'Gemini Helium', efforts: ['low', 'high'] }]
    expect(effortLevels('antigravity', 'gemini-helium', null, null, models)).toEqual([
      'low',
      'high',
    ])
    expect(effortLevels('antigravity', '', null, null, models).length).toBeGreaterThan(0)
  })
})
