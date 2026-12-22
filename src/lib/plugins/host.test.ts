import { describe, expect, it, vi } from 'vitest'

import { PLUGIN_API_VERSION } from './constants'
import {
  activateForView,
  bundled,
  commandContributions,
  declaringManifest,
  Dummy,
  enabledIds,
  ensureActivated,
  entryFor,
  initPluginHost,
  manifest,
  runCommand,
  sidebarTabContributions,
} from './host.testUtils'
import type { PluginContext } from './types'

describe('declared contributions', () => {
  it('registers manifest views and commands without loading the plugin', async () => {
    const load = vi.fn(async () => ({ activate: vi.fn() }))
    bundled.push({ manifest: declaringManifest(), load })

    await initPluginHost()

    expect(load).not.toHaveBeenCalled()
    expect(entryFor('test.plugin')).toMatchObject({ active: false, enabled: true, error: null })

    const view = sidebarTabContributions.get('test.view')
    expect(view).toMatchObject({ pluginId: 'test.plugin', side: 'right', label: 'Test View' })
    expect(view?.component).toBeNull()
    expect(commandContributions.get('test.cmd')?.label).toBe('Test Command')
  })

  it('activates on demand when the view is revealed and fills the implementation in', async () => {
    bundled.push({
      manifest: declaringManifest(),
      load: async () => ({
        activate: (ctx: PluginContext) => ctx.registerView('test.view', Dummy),
      }),
    })

    await initPluginHost()
    expect(sidebarTabContributions.get('test.view')?.component).toBeNull()

    await activateForView('test.view')

    expect(entryFor('test.plugin')?.active).toBe(true)
    expect(sidebarTabContributions.get('test.view')?.component).toBe(Dummy)
  })

  it('activates on demand when a command runs, then runs the handler', async () => {
    const handler = vi.fn()
    bundled.push({
      manifest: declaringManifest(),
      load: async () => ({
        activate: (ctx: PluginContext) => ctx.registerCommand('test.cmd', handler),
      }),
    })

    await initPluginHost()
    expect(handler).not.toHaveBeenCalled()

    await commandContributions.get('test.cmd')!.run()

    expect(entryFor('test.plugin')?.active).toBe(true)
    expect(handler).toHaveBeenCalledTimes(1)
  })

  it('coalesces concurrent activation into a single load', async () => {
    const load = vi.fn(async () => ({ activate: vi.fn() }))
    bundled.push({ manifest: declaringManifest(), load })

    await initPluginHost()
    await Promise.all([
      ensureActivated('test.plugin'),
      ensureActivated('test.plugin'),
      activateForView('test.view'),
      runCommand('test.cmd'),
    ])

    expect(load).toHaveBeenCalledTimes(1)
  })

  it('activates at startup when the manifest asks for it', async () => {
    const load = vi.fn(async () => ({ activate: vi.fn() }))
    bundled.push({ manifest: manifest({ activation: ['onStartupFinished'] }), load })

    await initPluginHost()

    expect(load).toHaveBeenCalledTimes(1)
    expect(entryFor('test.plugin')?.active).toBe(true)
  })

  it('treats an empty activation list as startup activation', async () => {
    const load = vi.fn(async () => ({ activate: vi.fn() }))
    bundled.push({ manifest: manifest(), load })

    await initPluginHost()

    expect(load).toHaveBeenCalledTimes(1)
  })
})

describe('manifest validation', () => {
  it('refuses declared views without the matching capability', async () => {
    bundled.push({
      manifest: declaringManifest({ capabilities: ['ui.command'] }),
      load: async () => ({ activate: vi.fn() }),
    })

    await initPluginHost()

    expect(entryFor('test.plugin')?.error).toBe('capability_denied:test.plugin:ui.sidebarTab')
    expect(sidebarTabContributions.get('test.view')).toBeUndefined()
    expect(commandContributions.get('test.cmd')).toBeUndefined()
  })

  it('refuses an activation event pointing at nothing', async () => {
    bundled.push({
      manifest: declaringManifest({ activation: ['onView:missing'] }),
      load: async () => ({ activate: vi.fn() }),
    })

    await initPluginHost()

    expect(entryFor('test.plugin')?.error).toBe('unknown_activation_target:onView:missing')
  })

  it('refuses an activation event it does not understand', async () => {
    bundled.push({
      manifest: declaringManifest({ activation: ['*'] }),
      load: async () => ({ activate: vi.fn() }),
    })

    await initPluginHost()

    expect(entryFor('test.plugin')?.error).toBe('unknown_activation_event:*')
  })

  it('refuses a manifest built for a newer api version', async () => {
    const load = vi.fn(async () => ({ activate: vi.fn() }))
    bundled.push({ manifest: manifest({ apiVersion: PLUGIN_API_VERSION + 1 }), load })

    await initPluginHost()

    expect(load).not.toHaveBeenCalled()
    expect(entryFor('test.plugin')?.error).toBe(`unsupported_api_version:${PLUGIN_API_VERSION + 1}`)
  })

  it('still runs a manifest written for api version 1', async () => {
    const activate = vi.fn()
    bundled.push({ manifest: manifest({ apiVersion: 1 }), load: async () => ({ activate }) })

    await initPluginHost()

    expect(entryFor('test.plugin')?.error).toBeNull()
    expect(activate).toHaveBeenCalled()
  })

  it('refuses a manifest with a blanket capability', async () => {
    bundled.push({
      manifest: manifest({ capabilities: ['*'] }),
      load: async () => ({ activate: vi.fn() }),
    })

    await initPluginHost()

    expect(entryFor('test.plugin')?.error).toBe('invalid_capability:*')
  })

  it('refuses to implement a view the manifest never declared', async () => {
    bundled.push({
      manifest: declaringManifest(),
      load: async () => ({
        activate: (ctx: PluginContext) => ctx.registerView('not.declared', Dummy),
      }),
    })

    await initPluginHost()
    await activateForView('test.view')

    expect(entryFor('test.plugin')?.error).toBe('undeclared_view:test.plugin:not.declared')
    expect(sidebarTabContributions.get('test.view')?.component).toBeNull()
  })

  it('refuses to reveal a view the plugin does not own', async () => {
    // The navigation surface exists so a local plugin can open its own tab. It must not become a
    // way to drive someone else's: a plugin steering another's UI is worse than not steering at all.
    bundled.push({
      manifest: declaringManifest(),
      load: async () => ({
        activate: (ctx: PluginContext) => ctx.ui.revealView('someone.elses.view'),
      }),
    })

    await initPluginHost()
    await activateForView('test.view')

    expect(entryFor('test.plugin')?.error).toBe('undeclared_view:test.plugin:someone.elses.view')
  })

  it('refuses to open a modal the plugin never contributed', async () => {
    bundled.push({
      manifest: declaringManifest(),
      load: async () => ({
        activate: (ctx: PluginContext) => ctx.ui.openModal('preferences'),
      }),
    })

    await initPluginHost()
    await activateForView('test.view')

    expect(entryFor('test.plugin')?.error).toBe('undeclared_modal:test.plugin:preferences')
  })
})

describe('a bundled plugin that starts off', () => {
  const load = vi.fn(async () => ({ activate: vi.fn() }))

  it('stays off, and is not loaded, until the person turned it on', async () => {
    load.mockClear()
    bundled.push({
      manifest: declaringManifest({ activation: ['onStartupFinished'] }),
      load,
      startsOff: true,
    })
    await initPluginHost()
    expect(entryFor('test.plugin')).toMatchObject({ active: false, enabled: false })
    expect(load).not.toHaveBeenCalled()
    expect(sidebarTabContributions.get('test.view')).toBeUndefined()
  })

  it('is on once it is among the enabled ones', async () => {
    enabledIds.push('test.plugin')
    bundled.push({ manifest: declaringManifest(), load, startsOff: true })
    await initPluginHost()
    expect(entryFor('test.plugin')?.enabled).toBe(true)
    expect(sidebarTabContributions.get('test.view')).toBeDefined()
  })
})
