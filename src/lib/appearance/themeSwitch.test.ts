import { afterEach, describe, expect, it, vi } from 'vitest'

import { switchAppearance } from './themeSwitch'

function stubMatchMedia(reduced: boolean): void {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: reduced, media: query }))
}

describe('switchAppearance', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    Reflect.deleteProperty(document, 'startViewTransition')
  })

  it('applies at once when the webview has no view transitions', () => {
    const apply = vi.fn()
    switchAppearance(apply)
    expect(apply).toHaveBeenCalledOnce()
  })

  it('crossfades through a view transition', () => {
    stubMatchMedia(false)
    const start = vi.fn((update: () => void) => update())
    Object.assign(document, { startViewTransition: start })
    const apply = vi.fn()
    switchAppearance(apply)
    expect(start).toHaveBeenCalledWith(apply)
    expect(apply).toHaveBeenCalledOnce()
  })

  it('skips the crossfade when the system asks for reduced motion', () => {
    stubMatchMedia(true)
    const start = vi.fn()
    Object.assign(document, { startViewTransition: start })
    const apply = vi.fn()
    switchAppearance(apply)
    expect(start).not.toHaveBeenCalled()
    expect(apply).toHaveBeenCalledOnce()
  })
})
