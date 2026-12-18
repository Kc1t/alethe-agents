import { describe, expect, it, vi } from 'vitest'

import {
  activateForView,
  agentProviderContributions,
  bundled,
  commandContributions,
  declaringManifest,
  disabledIds,
  Dummy,
  entryFor,
  initPluginHost,
  manifest,
  overlayContributions,
  paneContributions,
  registeredMessages,
  setEnabledMock,
  setPluginEnabled,
  settingsContributions,
  sidebarTabContributions,
  theme,
  themeContributions,
} from './host.testUtils'
import type { PluginContext } from './types'

describe('imperative contributions', () => {
  it('registers themes and panes when the manifest allows it', async () => {
    bundled.push({
      manifest: manifest({ capabilities: ['ui.theme', 'ui.pane'] }),
      load: async () => ({
        activate: (ctx: PluginContext) => {
          ctx.contributes.theme(theme)
          ctx.contributes.pane({ id: 'test-pane', component: Dummy })
        },
      }),
    })

    await initPluginHost()

    expect(entryFor('test.plugin')?.error).toBeNull()
    expect(themeContributions.get('test-theme')).toBeDefined()
    expect(paneContributions.get('test-pane')).toBeDefined()
  })

  it('registers an agent provider when the manifest allows it', async () => {
    bundled.push({
      manifest: manifest({ capabilities: ['agent.provider'] }),
      load: async () => ({
        activate: (ctx: PluginContext) =>
          ctx.contributes.agentProvider({
            id: 'cursor',
            label: 'Cursor CLI',
            cliCommand: 'cursor',
          }),
      }),
    })

    await initPluginHost()

    expect(entryFor('test.plugin')?.error).toBeNull()
    expect(agentProviderContributions.get('cursor')?.cliCommand).toBe('cursor')

    await setPluginEnabled('test.plugin', false)
    expect(agentProviderContributions.get('cursor')).toBeUndefined()
  })

  it('denies an agent provider the manifest did not ask for', async () => {
    bundled.push({
      manifest: manifest({ capabilities: ['ui.theme'] }),
      load: async () => ({
        activate: (ctx: PluginContext) =>
          ctx.contributes.agentProvider({ id: 'cursor', label: 'Cursor CLI' }),
      }),
    })

    await initPluginHost()

    expect(entryFor('test.plugin')?.error).toBe('capability_denied:test.plugin:agent.provider')
    expect(agentProviderContributions.get('cursor')).toBeUndefined()
  })

  it('records an activation failure and leaves no partial contribution behind', async () => {
    bundled.push({
      manifest: manifest({ capabilities: ['ui.theme'] }),
      load: async () => ({
        activate: (ctx: PluginContext) => {
          ctx.contributes.theme(theme)
          throw new Error('boom')
        },
      }),
    })

    await initPluginHost()

    expect(entryFor('test.plugin')).toMatchObject({ active: false, error: 'boom' })
    expect(themeContributions.get('test-theme')).toBeUndefined()
  })

  it('denies a contribution the manifest did not ask for', async () => {
    bundled.push({
      manifest: manifest({ capabilities: [] }),
      load: async () => ({
        activate: (ctx: PluginContext) => ctx.contributes.theme(theme),
      }),
    })

    await initPluginHost()

    expect(entryFor('test.plugin')?.error).toBe('capability_denied:test.plugin:ui.theme')
    expect(themeContributions.get('test-theme')).toBeUndefined()
  })

  it('mounts overlays and settings sections, and removes them on disable', async () => {
    bundled.push({
      manifest: manifest({ capabilities: ['ui.overlay', 'ui.settings'] }),
      load: async () => ({
        activate: (ctx: PluginContext) => {
          ctx.contributes.overlay({ id: 'test.bar', component: Dummy })
          ctx.contributes.settings({ id: 'test.key', title: () => 'Key', component: Dummy })
        },
      }),
    })

    await initPluginHost()

    expect(entryFor('test.plugin')?.error).toBeNull()
    expect(overlayContributions.get('test.bar')).toBeDefined()
    expect(settingsContributions.get('test.key')?.title()).toBe('Key')

    await setPluginEnabled('test.plugin', false)
    expect(overlayContributions.get('test.bar')).toBeUndefined()
    expect(settingsContributions.get('test.key')).toBeUndefined()
  })

  it('denies an overlay the manifest did not ask for', async () => {
    bundled.push({
      manifest: manifest({ capabilities: ['ui.settings'] }),
      load: async () => ({
        activate: (ctx: PluginContext) => {
          ctx.contributes.overlay({ id: 'test.bar', component: Dummy })
        },
      }),
    })

    await initPluginHost()

    expect(entryFor('test.plugin')?.error).toBe('capability_denied:test.plugin:ui.overlay')
    expect(overlayContributions.get('test.bar')).toBeUndefined()
  })
})

describe('setPluginEnabled', () => {
  it('drops declared contributions on disable and brings them back on enable', async () => {
    const deactivate = vi.fn()
    bundled.push({
      manifest: declaringManifest(),
      load: async () => ({
        activate: (ctx: PluginContext) => {
          ctx.registerView('test.view', Dummy)
          ctx.registerCommand('test.cmd', vi.fn())
          ctx.registerMessages('en', { title: 'Hello' })
        },
        deactivate,
      }),
    })

    await initPluginHost()
    await activateForView('test.view')
    expect(sidebarTabContributions.get('test.view')?.component).toBe(Dummy)

    await setPluginEnabled('test.plugin', false)
    expect(setEnabledMock).toHaveBeenCalledWith('test.plugin', false)
    expect(deactivate).toHaveBeenCalledTimes(1)
    expect(sidebarTabContributions.get('test.view')).toBeUndefined()
    expect(commandContributions.get('test.cmd')).toBeUndefined()
    expect(registeredMessages['plugin.test.plugin.title']).toBeUndefined()

    await setPluginEnabled('test.plugin', true)
    // The declaration is back; the implementation waits for the next reveal.
    expect(sidebarTabContributions.get('test.view')).toBeDefined()
    expect(entryFor('test.plugin')).toMatchObject({ enabled: true, active: false })

    await activateForView('test.view')
    expect(sidebarTabContributions.get('test.view')?.component).toBe(Dummy)
  })

  it('tears an imperative contribution down on disable', async () => {
    bundled.push({
      manifest: manifest({ capabilities: ['ui.theme'] }),
      load: async () => ({
        activate: (ctx: PluginContext) => ctx.contributes.theme(theme),
      }),
    })

    await initPluginHost()
    expect(themeContributions.get('test-theme')).toBeDefined()

    await setPluginEnabled('test.plugin', false)
    expect(themeContributions.get('test-theme')).toBeUndefined()

    await setPluginEnabled('test.plugin', true)
    expect(themeContributions.get('test-theme')).toBeDefined()
  })

  it('rolls the flag back when persistence fails', async () => {
    bundled.push({ manifest: manifest(), load: async () => ({ activate: vi.fn() }) })
    await initPluginHost()

    setEnabledMock.mockRejectedValueOnce(new Error('disk_full'))
    await setPluginEnabled('test.plugin', false)

    expect(entryFor('test.plugin')).toMatchObject({ enabled: true, active: true })
    expect(entryFor('test.plugin')?.error).toBe('disk_full')
  })

  it('never loads a plugin disabled before startup', async () => {
    const load = vi.fn(async () => ({ activate: vi.fn() }))
    bundled.push({ manifest: declaringManifest(), load })
    disabledIds.push('test.plugin')

    await initPluginHost()

    expect(load).not.toHaveBeenCalled()
    expect(sidebarTabContributions.get('test.view')).toBeUndefined()
    expect(entryFor('test.plugin')).toMatchObject({ active: false, enabled: false })
  })
})
