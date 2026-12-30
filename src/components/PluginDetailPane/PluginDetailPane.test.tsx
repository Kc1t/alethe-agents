import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { PaneProps } from '../../lib/plugins'
import type { PluginRuntimeEntry } from '../../lib/plugins/types'

const mocks = vi.hoisted(() => ({
  uninstall: vi.fn(),
  refresh: vi.fn(),
  toast: vi.fn(),
  installed: [] as PluginRuntimeEntry[],
}))

vi.mock('../../lib/i18n', () => ({ useT: () => (key: string) => key }))
vi.mock('../../lib/plugins', async () => ({
  PLUGIN_API_VERSION: 1,
  pluginIcon: (await import('../../lib/plugins/icons')).pluginIcon,
  usePlugins: () => mocks.installed,
  refreshLocalPlugins: mocks.refresh,
  setPluginEnabled: vi.fn(),
  requiresTrustConfirmation: () => false,
}))
vi.mock('../../lib/tauri', () => ({
  pluginUninstall: mocks.uninstall,
  pluginCatalogOpen: vi.fn(),
  pluginInstallFromCatalog: vi.fn(),
}))
vi.mock('../../stores/uiStore', () => ({
  useUiStore: (selector: (state: unknown) => unknown) => selector({ pushToast: mocks.toast }),
}))
vi.mock('../PluginsSidebar/useCatalog', () => ({
  useCatalog: () => ({ entries: [], loading: false, stale: false, failed: false, reload: vi.fn() }),
}))
vi.mock('../modals/preferences/pluginCapabilities', () => ({ CapabilityList: () => null }))

import { PluginDetailPane } from '.'

function renderPane() {
  const props = { terminal: { pluginId: 'test-plugin' } } as unknown as PaneProps
  return render(<PluginDetailPane {...props} />)
}

describe('PluginDetailPane', () => {
  beforeEach(() => {
    vi.clearAllMocks()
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
    mocks.uninstall.mockResolvedValue(undefined)
    mocks.refresh.mockResolvedValue(undefined)
  })

  it('shows the icon the plugin declared, and a generic one without it', () => {
    const { container, unmount } = renderPane()
    expect(container.querySelector('.lucide-blocks')).toBeInTheDocument()
    unmount()

    const [entry] = mocks.installed
    const view = { id: 'v', container: 'rightSidebar' as const, title: 'V', icon: 'road' }
    mocks.installed = [
      { ...entry, manifest: { ...entry.manifest, contributes: { views: [view] } } },
    ]
    const declared = renderPane().container
    expect(declared.querySelector('.lucide-road')).toBeInTheDocument()
    expect(declared.querySelector('.lucide-blocks')).not.toBeInTheDocument()
  })

  it('uninstalls a local plugin only after confirmation', async () => {
    renderPane()
    fireEvent.click(screen.getByRole('button', { name: 'prefs.pluginsUninstall' }))
    expect(mocks.uninstall).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'prefs.pluginsUninstallConfirm' }))
    await waitFor(() => expect(mocks.uninstall).toHaveBeenCalledWith('test-plugin'))
    expect(mocks.refresh).toHaveBeenCalled()
  })

  it('reports an uninstall that fails', async () => {
    mocks.uninstall.mockRejectedValue(new Error('remove failed'))
    renderPane()
    fireEvent.click(screen.getByRole('button', { name: 'prefs.pluginsUninstall' }))
    fireEvent.click(screen.getByRole('button', { name: 'prefs.pluginsUninstallConfirm' }))
    await waitFor(() => expect(mocks.toast).toHaveBeenCalled())
  })

  it('offers disable instead of uninstall for bundled plugins', () => {
    mocks.installed = [{ ...mocks.installed[0], source: 'bundled' }]
    renderPane()
    expect(screen.getByRole('button', { name: 'pluginPane.disable' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'prefs.pluginsUninstall' })).not.toBeInTheDocument()
  })
})
