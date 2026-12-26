import { render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ crashed: vi.fn(), record: vi.fn(async () => {}) }))

vi.mock('../../lib/plugins', () => ({ reportPluginCrash: mocks.crashed }))
vi.mock('../../lib/tauri', () => ({ recordFrontendError: mocks.record }))

import { PluginBoundary } from '.'

function Broken(): never {
  throw new Error('no author')
}

describe('PluginBoundary', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => vi.restoreAllMocks())

  it('keeps the rest of the window and names the plugin that failed', () => {
    render(
      <>
        <p>terminal</p>
        <PluginBoundary pluginId="acme.voice" surface="view:voice">
          <Broken />
        </PluginBoundary>
      </>,
    )

    expect(screen.getByText('terminal')).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('no author')
    expect(mocks.crashed).toHaveBeenCalledWith('acme.voice', expect.any(Error))
  })

  it('draws nothing for a surface that covers the window', () => {
    render(
      <PluginBoundary pluginId="acme.voice" surface="overlay:hud" fallback={null}>
        <Broken />
      </PluginBoundary>,
    )

    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(mocks.crashed).toHaveBeenCalledTimes(1)
  })
})
