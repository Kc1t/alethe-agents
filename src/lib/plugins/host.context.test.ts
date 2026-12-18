import { describe, expect, it, vi } from 'vitest'

import { PLUGIN_API_VERSION } from './constants'
import {
  appearanceListeners,
  bundled,
  Dummy,
  entryFor,
  initPluginHost,
  invokeMock,
  keybindingsSuspended,
  listenMock,
  manifest,
  pushToastMock,
  registeredMessages,
  setPluginEnabled,
  setPreferences,
  setPreferences,
  settingsContributions,
  unlistenMock,
} from './host.testUtils'
import type { PluginContext } from './types'

describe('plugin context', () => {
  it('exposes voice through its capability gate and disposes listeners on disable', async () => {
    let captured: PluginContext | null = null
    bundled.push({
      manifest: manifest({ apiVersion: 3, capabilities: ['voice.speak'] }),
      load: async () => ({
        activate: (ctx: PluginContext) => {
          captured = ctx
        },
      }),
    })
    await initPluginHost()
    expect(() => captured!.voice.startCapture()).toThrow(
      'capability_denied:test.plugin:voice.listen',
    )
    await captured!.voice.speak('hello')
    expect(invokeMock).toHaveBeenCalledWith('tts_speak', expect.objectContaining({ text: 'hello' }))
    const stop = vi.fn()
    listenMock.mockResolvedValueOnce(stop)
    captured!.voice.onStart(() => {})
    await Promise.resolve()
    await setPluginEnabled('test.plugin', false)
    expect(stop).toHaveBeenCalledOnce()
  })

  it('rolls voice listeners back when activation fails', async () => {
    const stop = vi.fn()
    listenMock.mockResolvedValueOnce(stop)
    bundled.push({
      manifest: manifest({ apiVersion: 3, capabilities: ['voice.hud'] }),
      load: async () => ({
        activate: (ctx: PluginContext) => {
          ctx.voice.hud.onAction(() => {})
          throw new Error('activation_failed')
        },
      }),
    })
    await initPluginHost()
    await Promise.resolve()
    expect(entryFor('test.plugin')).toMatchObject({ active: false, error: 'activation_failed' })
    expect(stop).toHaveBeenCalledOnce()
  })

  it('namespaces registered messages and resolves them through t()', async () => {
    let captured: PluginContext | null = null
    bundled.push({
      manifest: manifest(),
      load: async () => ({
        activate: (ctx: PluginContext) => {
          captured = ctx
          ctx.registerMessages('en', { title: 'Hello' })
        },
      }),
    })

    await initPluginHost()

    expect(registeredMessages['plugin.test.plugin.title']).toBe('Hello')
    expect(captured!.t('title')).toBe('Hello')
    // An already-prefixed key is not prefixed twice.
    expect(captured!.t('plugin.test.plugin.title')).toBe('Hello')
  })

  it('gates invoke on the declared capabilities', async () => {
    let captured: PluginContext | null = null
    bundled.push({
      manifest: manifest({ capabilities: ['invoke:git_*'] }),
      load: async () => ({
        activate: (ctx: PluginContext) => {
          captured = ctx
        },
      }),
    })

    await initPluginHost()

    await expect(captured!.invoke('git_status', { cwd: '.' })).resolves.toBe('ok')
    expect(invokeMock).toHaveBeenCalledWith('git_status', { cwd: '.' })

    await expect(captured!.invoke('worktree_list')).rejects.toThrow(
      'capability_denied:test.plugin:invoke:worktree_list',
    )
    await expect(captured!.invoke('spawn_pty')).rejects.toThrow('capability_denied')
    expect(invokeMock).toHaveBeenCalledTimes(1)
  })

  it('gates event subscriptions and stops listening when the plugin is disabled', async () => {
    let captured: PluginContext | null = null
    bundled.push({
      manifest: manifest({ capabilities: ['listen:speech*'] }),
      load: async () => ({
        activate: (ctx: PluginContext) => {
          captured = ctx
        },
      }),
    })

    await initPluginHost()

    const handler = vi.fn()
    captured!.listen('speech://download-progress', handler)
    expect(listenMock).toHaveBeenCalledWith('speech://download-progress', handler)
    expect(() => captured!.listen('pty://data/1', handler)).toThrow(
      'capability_denied:test.plugin:listen:pty://data/1',
    )

    await vi.waitFor(() => expect(listenMock).toHaveBeenCalledTimes(1))
    await Promise.resolve()
    await setPluginEnabled('test.plugin', false)
    expect(unlistenMock).toHaveBeenCalledOnce()
  })

  it('passes the workspace through its capability gate and shows toasts', async () => {
    let captured: PluginContext | null = null
    bundled.push({
      manifest: manifest(),
      load: async () => ({
        activate: (ctx: PluginContext) => {
          captured = ctx
        },
      }),
    })

    await initPluginHost()

    expect(() => captured!.workspace.snapshot()).toThrow(
      'capability_denied:test.plugin:workspace.read',
    )
    captured!.ui.toast({ title: 'Done' })
    expect(pushToastMock).toHaveBeenCalledWith({ title: 'Done', body: '' })
  })
})

describe('additive plugin API 3 host facilities', () => {
  async function activate(capabilities: string[] = []) {
    let context!: PluginContext
    bundled.push({
      manifest: manifest({ apiVersion: 3, capabilities }),
      load: async () => ({
        activate: (ctx) => {
          context = ctx
        },
      }),
    })
    await initPluginHost()
    return context
  }

  it('reports appearance without a capability, emits actual changes, and disposes on disable', async () => {
    const ctx = await activate()
    expect(PLUGIN_API_VERSION).toBe(3)
    expect(ctx.appearance()).toEqual({ theme: 'dark', visualStyle: 'normal', reducedMotion: false })
    const handler = vi.fn()
    const subscription = ctx.onAppearanceChange(handler)
    expect(ctx.subscriptions).toContain(subscription)
    appearanceListeners.forEach((listener) => listener())
    expect(handler).not.toHaveBeenCalled()
    setPreferences({ uiTheme: 'light', visualStyle: 'glass', motionPreference: 'reduced' })
    appearanceListeners.forEach((listener) => listener())
    expect(handler).toHaveBeenCalledExactlyOnceWith({
      theme: 'light',
      visualStyle: 'glass',
      reducedMotion: true,
    })
    await setPluginEnabled('test.plugin', false)
    expect(appearanceListeners.size).toBe(0)
  })

  it('holds keybindings until every Disposable is released, including on disable', async () => {
    const ctx = await activate()
    const first = ctx.ui.suspendKeybindings()
    const second = ctx.ui.suspendKeybindings()
    expect(ctx.subscriptions).toContain(first)
    expect(keybindingsSuspended()).toBe(true)
    first.dispose()
    first.dispose()
    expect(keybindingsSuspended()).toBe(true)
    second.dispose()
    expect(keybindingsSuspended()).toBe(false)
    ctx.ui.suspendKeybindings()
    await setPluginEnabled('test.plugin', false)
    expect(keybindingsSuspended()).toBe(false)
  })

  it('releases appearance subscriptions and shortcut holds when activation fails', async () => {
    bundled.push({
      manifest: manifest({ apiVersion: 3 }),
      load: async () => ({
        activate: (ctx) => {
          ctx.onAppearanceChange(() => {})
          ctx.ui.suspendKeybindings()
          throw new Error('activation failed')
        },
      }),
    })
    await initPluginHost()
    expect(entryFor('test.plugin')?.error).toBe('activation failed')
    expect(appearanceListeners.size).toBe(0)
    expect(keybindingsSuspended()).toBe(false)
  })

  it('gates agent observation and approval independently and tracks their listeners', async () => {
    const ctx = await activate(['agent.observe'])
    const off = ctx.agents.onHook(() => {})
    expect(ctx.subscriptions).toContain(off)
    await expect(ctx.agents.decidePermission('request', 'allow')).rejects.toThrow(
      'capability_denied:test.plugin:agent.approve',
    )
    expect(() => ctx.agents.onPermissionReleased(() => {})).toThrow(
      'capability_denied:test.plugin:agent.approve',
    )
    await Promise.resolve()
    await setPluginEnabled('test.plugin', false)
    expect(unlistenMock).toHaveBeenCalledOnce()
  })

  it('registers settings under Voice and retains Integrations as the default category', async () => {
    const ctx = await activate(['ui.settings'])
    ctx.contributes.settings({
      id: 'test.voice',
      category: 'voice',
      title: () => 'Conversation',
      component: Dummy,
    })
    ctx.contributes.settings({ id: 'test.default', title: () => 'Default', component: Dummy })
    expect(settingsContributions.get('test.voice')?.category).toBe('voice')
    expect(settingsContributions.get('test.default')?.category).toBeUndefined()
    await setPluginEnabled('test.plugin', false)
    expect(settingsContributions.get('test.voice')).toBeUndefined()
  })
})

it('releases conversation hook holds when plugin activation fails', async () => {
  const { voiceConversationHooksEnabled } = await import('../voice/conversationHooks')
  bundled.push({
    manifest: manifest({ apiVersion: 3, capabilities: ['voice.converse'] }),
    load: async () => ({
      activate: (ctx) => {
        ctx.voice.setConversationHooks(true)
        expect(voiceConversationHooksEnabled()).toBe(true)
        throw new Error('activation failed')
      },
    }),
  })
  await initPluginHost()
  expect(voiceConversationHooksEnabled()).toBe(false)
})
