import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  steps: [] as string[],
  packaged: [] as string[],
  error: null as string | null,
}))

vi.mock('../tauri', () => ({
  pluginInstallFromCatalog: async (_api: number, id: string) => {
    mocks.steps.push(`download ${id}`)
    return { id, capabilities: mocks.packaged }
  },
}))
vi.mock('./host', () => ({
  refreshLocalPlugins: async () => void mocks.steps.push('refresh'),
  setPluginEnabled: async (id: string, on: boolean) => void mocks.steps.push(`${id} ${on}`),
  getPluginEntries: () => [{ manifest: { id: 'acme.panel' }, error: mocks.error }],
}))

import { installFromCatalog, updateFromCatalog } from './catalogInstall'

beforeEach(() => {
  mocks.steps = []
  mocks.packaged = ['ui.modal', 'invoke:git_*']
  mocks.error = null
})

describe('installing from the catalogue', () => {
  it('turns the plugin on after the download, in one step', async () => {
    const result = await installFromCatalog('acme.panel', ['invoke:git_*', 'ui.modal', 'ui.pane'])
    expect(result).toEqual({ state: 'on' })
    expect(mocks.steps).toEqual(['download acme.panel', 'refresh', 'acme.panel true'])
  })

  it('leaves it off when the package asks for more than the listing showed', async () => {
    const result = await installFromCatalog('acme.panel', ['ui.modal'])
    expect(result).toEqual({ state: 'asksMore', capabilities: ['ui.modal', 'invoke:git_*'] })
    expect(mocks.steps).toEqual(['download acme.panel', 'refresh'])
  })

  it('takes a yes to a whole group as a yes to one command of it, and not the reverse', async () => {
    mocks.packaged = ['invoke:git_status']
    expect((await installFromCatalog('acme.panel', ['invoke:git_*'])).state).toBe('on')
    mocks.packaged = ['invoke:git_*']
    expect((await installFromCatalog('acme.panel', ['invoke:git_status'])).state).toBe('asksMore')
  })

  it('says why when the plugin does not start', async () => {
    mocks.error = 'plugin_script_failed'
    const result = await installFromCatalog('acme.panel', mocks.packaged)
    expect(result).toEqual({ state: 'failed', error: 'plugin_script_failed' })
  })

  it('updates without changing whether the plugin is on', async () => {
    await updateFromCatalog('acme.panel')
    expect(mocks.steps).toEqual(['download acme.panel', 'refresh'])
  })
})
