import { fireEvent, render, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { PluginRuntimeEntry } from '../../../lib/plugins/types'
import type { CatalogPlugin } from '../../../lib/tauri'

const mocks = vi.hoisted(() => ({
  installed: [] as PluginRuntimeEntry[],
  catalog: [] as CatalogPlugin[],
  openModal: vi.fn(),
  enable: vi.fn(),
}))

vi.mock('../../../lib/plugins', () => ({
  PLUGIN_API_VERSION: 1,
  usePlugins: () => mocks.installed,
  refreshLocalPlugins: vi.fn(async () => {}),
  requiresTrustConfirmation: () => false,
  setPluginEnabled: mocks.enable,
}))
vi.mock('../../../lib/tauri', () => ({
  openInFileExplorer: vi.fn(),
  pluginCatalogOpen: vi.fn(),
  pluginImportDir: vi.fn(),
  pluginInstall: vi.fn(),
  pluginInstallFromCatalog: vi.fn(),
  pluginsDir: vi.fn(async () => 'C:\\Users\\me\\plugins'),
  pluginUninstall: vi.fn(),
}))
vi.mock('../../../stores/uiStore', () => ({
  useUiStore: (selector: (state: unknown) => unknown) =>
    selector({ pushToast: vi.fn(), openModal_: mocks.openModal }),
}))
vi.mock('../../PluginsSidebar/useCatalog', () => ({
  useCatalog: () => ({
    entries: mocks.catalog,
    loading: false,
    stale: false,
    failed: false,
    reload: vi.fn(),
  }),
}))

import { PluginsPage } from './PluginsPage'

function section(id: string): HTMLElement {
  return document.querySelector<HTMLElement>(`[data-setting-id="${id}"]`) as HTMLElement
}

function plugin(id: string, name: string, extra: Partial<CatalogPlugin> = {}): CatalogPlugin {
  return {
    id,
    name,
    description: `${name} does things`,
    author: 'Kc1t',
    repo: '',
    downloadUrl: `https://example.com/${id}`,
    version: '1.0.0',
    minApiVersion: 1,
    capabilities: ['ui.panel'],
    ...extra,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.installed = [
    {
      manifest: {
        id: 'voice',
        name: 'Voice',
        description: 'Talk to your agents',
        version: '0.1.1',
        kind: 'ui',
        apiVersion: 3,
        capabilities: ['ui.panel', 'terminals.write'],
        spec: {},
      },
      source: 'local',
      enabled: true,
    },
  ] as PluginRuntimeEntry[]
  mocks.catalog = [plugin('voice', 'Voice'), plugin('pure-red', 'Pure Red')]
})

describe('PluginsPage', () => {
  it('lays out installed, marketplace, catalogue and install like the Mac app', () => {
    const { container } = render(<PluginsPage />)

    const ids = Array.from(
      container.querySelectorAll<HTMLElement>('[data-setting-id^="plugins-"]'),
      (node) => node.dataset.settingId,
    )
    expect(ids).toEqual([
      'plugins-installed',
      'plugins-marketplace',
      'plugins-catalog',
      'plugins-install',
    ])
  })

  it('shows what an installed plugin can do when asked', () => {
    render(<PluginsPage />)

    const installed = within(section('plugins-installed'))
    expect(installed.getByText('Installed here')).toBeInTheDocument()
    expect(installed.queryAllByRole('listitem')).toHaveLength(0)

    fireEvent.click(installed.getByRole('button', { name: /What it can do/ }))

    expect(installed.getAllByRole('listitem')).toHaveLength(2)
    fireEvent.click(installed.getByRole('switch', { name: /Voice/ }))
    expect(mocks.enable).toHaveBeenCalledWith('voice', false)
  })

  it('narrows the catalogue to installed plugins and opens one in the marketplace', () => {
    render(<PluginsPage />)

    const catalog = within(section('plugins-catalog'))
    expect(catalog.getByRole('button', { name: 'Pure Red' })).toBeInTheDocument()

    fireEvent.click(catalog.getByRole('switch', { name: 'Installed' }))
    expect(catalog.queryByRole('button', { name: 'Pure Red' })).toBeNull()

    fireEvent.click(catalog.getByRole('button', { name: 'Voice' }))
    expect(mocks.openModal).toHaveBeenCalledWith('pluginMarketplace', { pluginId: 'voice' })

    fireEvent.click(catalog.getByRole('button', { name: 'All filters' }))
    expect(mocks.openModal).toHaveBeenLastCalledWith('pluginMarketplace', undefined)
  })
})
