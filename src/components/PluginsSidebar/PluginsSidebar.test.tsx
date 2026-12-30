import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { PluginRuntimeEntry } from '../../lib/plugins/types'
import type { CatalogPlugin } from '../../lib/tauri'
import type { CatalogState } from './useCatalog'

const mocks = vi.hoisted(() => ({
  installed: [] as PluginRuntimeEntry[],
  entries: [] as CatalogPlugin[],
  enable: vi.fn(),
  install: vi.fn(),
  toast: vi.fn(),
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
vi.mock('../../lib/plugins/catalogInstall', () => ({
  installFromCatalog: async (id: string, accepted: readonly string[]) => {
    mocks.install(id, accepted)
    return { state: 'on' }
  },
}))
vi.mock('../../stores/uiStore', () => ({
  useUiStore: (selector: (state: unknown) => unknown) =>
    selector({ openModal_: mocks.openModal, pushToast: mocks.toast }),
}))
vi.mock('./useCatalog', () => ({
  useCatalog: (): CatalogState => ({
    entries: mocks.entries,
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
    mocks.entries = []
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

  it('installs from the list, after showing what the plugin asks for', async () => {
    const listing = {
      description: '',
      author: 'Acme',
      repo: '',
      downloadUrl: 'https://example.com',
      version: '1.0.0',
      minApiVersion: 1,
      capabilities: ['ui.modal'],
    }
    mocks.entries = [
      {
        ...listing,
        id: 'acme.panel',
        name: 'Panel',
        package: { url: 'https://example.com/panel.zip', sha256: '0' },
      },
      { ...listing, id: 'acme.page', name: 'Only a page' },
    ]
    render(<PluginsSidebar />)
    fireEvent.click(screen.getByRole('tab', { name: 'market.browse' }))
    expect(screen.getByRole('button', { name: /Only a page/ })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'market.installLabel' }))
    const asked = within(screen.getByRole('dialog', { name: 'market.installTitle' }))
    expect(asked.getByText('prefs.pluginsCapabilityModal')).toBeInTheDocument()
    fireEvent.click(asked.getByRole('button', { name: 'market.install' }))
    await waitFor(() => expect(mocks.toast).toHaveBeenCalled())
    expect(mocks.install).toHaveBeenCalledWith('acme.panel', ['ui.modal'])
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
