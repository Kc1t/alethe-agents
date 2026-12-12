import { describe, expect, it } from 'vitest'

import { isAppCtrlShiftChord, matchesSharedShortcut } from './appShortcuts'

const key = (k: string, mods: Partial<KeyboardEvent> = {}) => ({
  key: k,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...mods,
})

describe('shared shortcuts', () => {
  it('runs plain Ctrl+letter only outside a terminal', () => {
    expect(matchesSharedShortcut(key('b', { ctrlKey: true }), 'b', false)).toBe(true)
    expect(matchesSharedShortcut(key('b', { ctrlKey: true }), 'b', true)).toBe(false)
  })

  it('runs Ctrl+Shift+letter everywhere', () => {
    const chord = key('B', { ctrlKey: true, shiftKey: true })
    expect(matchesSharedShortcut(chord, 'b', true)).toBe(true)
    expect(matchesSharedShortcut(chord, 'b', false)).toBe(true)
  })

  it('ignores Alt chords and other letters', () => {
    expect(matchesSharedShortcut(key('t', { ctrlKey: true, altKey: true }), 't', false)).toBe(false)
    expect(matchesSharedShortcut(key('x', { ctrlKey: true }), 't', false)).toBe(false)
    expect(matchesSharedShortcut(key('t'), 't', false)).toBe(false)
  })
})

describe('app Ctrl+Shift chords', () => {
  it('covers the app letters but leaves copy and paste alone', () => {
    expect(isAppCtrlShiftChord(key('T', { ctrlKey: true, shiftKey: true }))).toBe(true)
    expect(isAppCtrlShiftChord(key('R', { metaKey: true, shiftKey: true }))).toBe(true)
    expect(isAppCtrlShiftChord(key('C', { ctrlKey: true, shiftKey: true }))).toBe(false)
    expect(isAppCtrlShiftChord(key('V', { ctrlKey: true, shiftKey: true }))).toBe(false)
    expect(isAppCtrlShiftChord(key('t', { ctrlKey: true }))).toBe(false)
  })
})
