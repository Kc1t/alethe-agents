import { describe, expect, it } from 'vitest'

import {
  bundled,
  declaringManifest,
  entryFor,
  initPluginHost,
  localPlugins,
  pushToastMock,
  reportPluginCrash,
  setEnabledMock,
  setPluginEnabled,
  sidebarTabContributions,
} from './host.testUtils'

describe('a plugin that fails while drawing', () => {
  it('is turned off for good, loses its tab and says why', async () => {
    localPlugins.push({ ...declaringManifest(), enabled: true, path: '/plugins/test.plugin' })
    await initPluginHost()
    expect(sidebarTabContributions.has('test.view')).toBe(true)

    await reportPluginCrash('test.plugin', new Error('boom'))

    expect(setEnabledMock).toHaveBeenCalledWith('test.plugin', false)
    expect(sidebarTabContributions.has('test.view')).toBe(false)
    expect(entryFor('test.plugin')).toMatchObject({ enabled: false, active: false, error: 'boom' })
    expect(pushToastMock).toHaveBeenCalledTimes(1)
  })

  it('reports one crash once, however many of its surfaces fail', async () => {
    localPlugins.push({ ...declaringManifest(), enabled: true, path: '/plugins/test.plugin' })
    await initPluginHost()

    await Promise.all([
      reportPluginCrash('test.plugin', new Error('first')),
      reportPluginCrash('test.plugin', new Error('second')),
    ])

    expect(setEnabledMock).toHaveBeenCalledTimes(1)
    expect(pushToastMock).toHaveBeenCalledTimes(1)
    expect(entryFor('test.plugin')?.error).toBe('first')
  })

  it('starts clean when the person turns it on again', async () => {
    localPlugins.push({ ...declaringManifest(), enabled: true, path: '/plugins/test.plugin' })
    await initPluginHost()
    await reportPluginCrash('test.plugin', new Error('boom'))

    await setPluginEnabled('test.plugin', true)

    expect(entryFor('test.plugin')).toMatchObject({ enabled: true, error: null })
    expect(sidebarTabContributions.has('test.view')).toBe(true)
  })

  it('keeps a bundled plugin on, with the reason recorded', async () => {
    bundled.push({ manifest: declaringManifest(), load: async () => ({ activate: () => {} }) })
    await initPluginHost()

    await reportPluginCrash('test.plugin', new Error('boom'))

    expect(setEnabledMock).not.toHaveBeenCalled()
    expect(pushToastMock).not.toHaveBeenCalled()
    expect(entryFor('test.plugin')).toMatchObject({ enabled: true, error: 'boom' })
  })
})
