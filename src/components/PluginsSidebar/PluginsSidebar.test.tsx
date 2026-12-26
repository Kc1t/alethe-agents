import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { PluginRuntimeEntry } from '../../lib/plugins/types'
import type { CatalogState } from './useCatalog'

const mocks = vi.hoisted(() => ({
  installed: [] as PluginRuntimeEntry[],
  enable: vi.fn(),
  openModal: vi.fn(),
  reload: vi.fn(),
  failed: false,
}))

vi.mock('../../lib/i18n', () => ({ useT: () => (key: string) => key }))
vi.mock('../../lib/plugins', () => ({
  PLUGIN_API_VERSION: 1,
  usePlugins: () => mocks.installed,
  setPluginEnabled: mocks.enable,
}))
vi.mock('../../stores/uiStore', () => ({
  useUiStore: (selector: (state: unknown) => unknown) => selector({ openModal_: mocks.openModal }),
}))
vi.mock('./useCatalog', () => ({
  useCatalog: (): CatalogState => ({
    entries: [],
    loading: false,
    stale: false,
    failed: mocks.failed,
    reload: mocks.reload,
  }),
}))

import { PluginsSidebar } from '.'

describe('PluginsSidebar', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.failed = false
    mocks.installed = [
      {
        manifest: {
          id: 'test-plugin',
          name: 'Test plugin',
          description: 'A local plugin',
          version: '1.0.0',
          kind: 'ui',
          apiVersion: 1,
          capabilities: [],
          spec: {},
        },
        source: 'local',
        enabled: true,
      },
    ] as PluginRuntimeEntry[]
  })

  it('opens the marketplace on a plugin when its row is clicked', () => {
    render(<PluginsSidebar />)
    fireEvent.click(screen.getByRole('button', { name: /Test plugin/ }))
    expect(mocks.openModal).toHaveBeenCalledWith('pluginMarketplace', { pluginId: 'test-plugin' })
  })

  it('narrows installed plugins by search and by the status menu', () => {
    render(<PluginsSidebar />)
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'unmatched query' } })
    expect(screen.queryByRole('button', { name: /Test plugin/ })).not.toBeInTheDocument()
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: 'pluginsTab.filterStatus' }))
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'pluginsTab.status.disabled' }))
    expect(screen.queryByRole('button', { name: /Test plugin/ })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'pluginsTab.filterStatus' }))
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'pluginsTab.status.all' }))
    expect(screen.getByRole('button', { name: /Test plugin/ })).toBeInTheDocument()
  })

  it('turns an installed plugin off from its switch', () => {
    render(<PluginsSidebar />)
    fireEvent.click(screen.getByRole('switch', { name: 'prefs.pluginsToggleLabel' }))
    expect(mocks.enable).toHaveBeenCalledWith('test-plugin', false)
  })

  it('keeps installed plugins out of Marketplace and opens the full marketplace from there', () => {
    render(<PluginsSidebar />)
    fireEvent.click(screen.getByRole('tab', { name: 'market.browse' }))
    expect(screen.queryByRole('button', { name: /Test plugin/ })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'prefs.pluginsMarketplaceOpen' }))
    expect(mocks.openModal).toHaveBeenCalledWith('pluginMarketplace', undefined)
  })

  it('offers to try again when the catalogue cannot be read', () => {
    mocks.failed = true
    render(<PluginsSidebar />)
    fireEvent.click(screen.getByRole('tab', { name: 'market.browse' }))
    expect(screen.getByText('market.error')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'market.retry' }))
    expect(mocks.reload).toHaveBeenCalledWith(true)
  })
})
