import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { CatalogInstall } from '../../../lib/plugins/catalogInstall'
import type { PluginRuntimeEntry } from '../../../lib/plugins/types'
import type { CatalogPlugin } from '../../../lib/tauri'

const mocks = vi.hoisted(() => ({
  installed: [] as PluginRuntimeEntry[],
  listings: [] as CatalogPlugin[],
  result: { state: 'on' } as CatalogInstall,
  install: vi.fn(),
  update: vi.fn(),
  turnOn: vi.fn(),
  toast: vi.fn(),
}))

vi.mock('../../../lib/i18n', () => ({ useT: () => (key: string) => key }))
vi.mock('../../../lib/plugins', async () => ({
  PLUGIN_API_VERSION: 3,
  usePlugins: () => mocks.installed,
  refreshLocalPlugins: vi.fn(),
  requiresTrustConfirmation: (await import('../../../lib/plugins/trust')).requiresTrustConfirmation,
  setPluginEnabled: mocks.turnOn,
}))
vi.mock('../../../lib/plugins/catalogInstall', () => ({
  installFromCatalog: async (id: string, accepted: readonly string[]) => {
    mocks.install(id, accepted)
    return mocks.result
  },
  turnOnInstalled: async (id: string) => {
    mocks.turnOn(id)
    return { state: 'on' }
  },
  updateFromCatalog: async (id: string) => mocks.update(id),
}))
vi.mock('../../../lib/tauri', () => ({
  pluginCatalog: async () => ({ plugins: mocks.listings, fetchedAt: 0, stale: false }),
  pluginCatalogOpen: vi.fn(),
  pluginUninstall: vi.fn(),
}))
vi.mock('../../../stores/uiStore', () => {
  const state = {
    openModal: 'pluginMarketplace',
    modalContext: null,
    closeModal: vi.fn(),
    pushToast: mocks.toast,
  }
  const useUiStore = (selector: (value: typeof state) => unknown) => selector(state)
  return { useUiStore: Object.assign(useUiStore, { getState: () => state }) }
})

import { PluginMarketplaceModal } from './PluginMarketplaceModal'

const LISTING: CatalogPlugin = {
  id: 'acme.panel',
  name: 'Panel',
  description: 'A panel',
  author: 'Acme',
  repo: '',
  downloadUrl: 'https://example.com/panel',
  version: '1.1.0',
  minApiVersion: 3,
  capabilities: ['ui.modal'],
  package: { url: 'https://example.com/panel.zip', sha256: '0' },
}

function installed(enabled: boolean): PluginRuntimeEntry {
  const { id, name, description, capabilities } = LISTING
  const base = { version: '1.0.0', kind: 'ui' as const, apiVersion: 3, spec: {} }
  return {
    manifest: { ...base, id, name, description, capabilities },
    source: 'local',
    enabled,
    active: enabled,
    error: null,
  }
}

const button = (name: string) => screen.findByRole('button', { name })
const question = (title: string) => screen.findByRole('dialog', { name: title })

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
  mocks.installed = []
  mocks.listings = [LISTING]
  mocks.result = { state: 'on' }
})

describe('PluginMarketplaceModal', () => {
  it('installs and turns on with one question, which shows what the plugin asks for', async () => {
    render(<PluginMarketplaceModal />)
    fireEvent.click(await button('market.install'))
    const asked = within(await question('market.installTitle'))
    expect(asked.getByText('prefs.pluginsCapabilityModal')).toBeInTheDocument()
    expect(mocks.install).not.toHaveBeenCalled()

    fireEvent.click(asked.getByRole('button', { name: 'market.install' }))
    await waitFor(() =>
      expect(mocks.toast).toHaveBeenCalledWith({
        title: 'market.installDone',
        body: 'market.installDoneBody',
      }),
    )
    expect(mocks.install).toHaveBeenCalledWith('acme.panel', ['ui.modal'])
    expect(screen.queryByRole('dialog', { name: 'market.installTitle' })).toBeNull()
  })

  it('downloads nothing when the person says no', async () => {
    render(<PluginMarketplaceModal />)
    fireEvent.click(await button('market.install'))
    const asked = within(await question('market.installTitle'))
    fireEvent.click(asked.getByRole('button', { name: 'common.cancel' }))
    expect(screen.queryByRole('dialog', { name: 'market.installTitle' })).toBeNull()
    expect(mocks.install).not.toHaveBeenCalled()
  })

  it('asks again with the real list when the package wants more than the listing said', async () => {
    mocks.result = { state: 'asksMore', capabilities: ['ui.modal', 'terminal.write'] }
    render(<PluginMarketplaceModal />)
    fireEvent.click(await button('market.install'))
    const first = within(await question('market.installTitle'))
    fireEvent.click(first.getByRole('button', { name: 'market.install' }))

    const second = within(await question('prefs.pluginsTrustTitle'))
    expect(second.getByText('prefs.pluginsCapabilityTerminalWrite')).toBeInTheDocument()
    expect(mocks.turnOn).not.toHaveBeenCalled()
    fireEvent.click(second.getByRole('button', { name: 'prefs.pluginsTrustConfirm' }))
    await waitFor(() => expect(mocks.turnOn).toHaveBeenCalledWith('acme.panel'))
  })

  it('updates an installed plugin without asking again, and says when the new one starts', async () => {
    mocks.installed = [installed(true)]
    render(<PluginMarketplaceModal />)
    fireEvent.click(await button('market.update'))
    await waitFor(() =>
      expect(mocks.toast).toHaveBeenCalledWith({
        title: 'market.updateDone',
        body: 'market.updateDoneBody',
      }),
    )
    expect(mocks.update).toHaveBeenCalledWith('acme.panel')
    expect(mocks.install).not.toHaveBeenCalled()
  })

  it('still asks before it turns on a plugin that was off', async () => {
    mocks.installed = [installed(false)]
    render(<PluginMarketplaceModal />)
    fireEvent.click(await screen.findByText('Panel'))
    fireEvent.click(await button('market.enable'))
    const asked = within(await question('prefs.pluginsTrustTitle'))
    expect(mocks.turnOn).not.toHaveBeenCalled()
    fireEvent.click(asked.getByRole('button', { name: 'prefs.pluginsTrustConfirm' }))
    await waitFor(() => expect(mocks.turnOn).toHaveBeenCalledWith('acme.panel', true))
  })
})
