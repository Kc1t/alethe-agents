import { describe, expect, it } from 'vitest'

import {
  sidebarChangesToSave,
  sidebarOpenWidth,
  visibilityFromPanelResize,
} from './sidebarPanelState'

describe('sidebar panel persistence', () => {
  it('ignores transient collapsed sizes while the startup layout settles', () => {
    expect(
      visibilityFromPanelResize(false, true, false, { inPixels: 0 }, { inPixels: 286 }, true),
    ).toBeNull()
  })

  it('ignores automatic layout changes after startup', () => {
    expect(
      visibilityFromPanelResize(true, false, false, { inPixels: 0 }, { inPixels: 286 }, true),
    ).toBeNull()
  })

  it('ignores the zero-width layout emitted while the window is closing', () => {
    expect(
      visibilityFromPanelResize(true, true, true, { inPixels: 0 }, { inPixels: 286 }, true),
    ).toBeNull()
  })

  it('persists explicit collapse and expand changes after startup', () => {
    expect(
      visibilityFromPanelResize(true, true, false, { inPixels: 0 }, { inPixels: 286 }, true),
    ).toBe(false)
    expect(
      visibilityFromPanelResize(true, true, false, { inPixels: 286 }, { inPixels: 0 }, false),
    ).toBe(true)
  })

  it('returns the rounded user width within panel limits', () => {
    const saved = { width: 300, visible: true }
    expect(sidebarChangesToSave({ inPixels: 341.6 }, saved, 220, 380)).toEqual({ width: 342 })
    expect(sidebarChangesToSave({ inPixels: 401 }, saved, 220, 380)).toEqual({ width: 380 })
    expect(sidebarChangesToSave({ inPixels: 300.4 }, saved, 220, 380)).toBeNull()
  })

  it('keeps the saved width when the resize closed the sidebar', () => {
    const saved = { width: 300, visible: true }
    expect(sidebarChangesToSave({ inPixels: 0 }, saved, 220, 380)).toEqual({ visible: false })
  })

  it('marks a sidebar that was dragged open again as visible', () => {
    const saved = { width: 300, visible: false }
    expect(sidebarChangesToSave({ inPixels: 340 }, saved, 220, 380)).toEqual({
      visible: true,
      width: 340,
    })
  })

  it('opens at the saved width, or less when the window has no room for it', () => {
    expect(sidebarOpenWidth(420, 260, 1600, 740)).toBe(420)
    expect(sidebarOpenWidth(420, 260, 1100, 740)).toBe(360)
    expect(sidebarOpenWidth(420, 260, 860, 740)).toBe(260)
  })
})
