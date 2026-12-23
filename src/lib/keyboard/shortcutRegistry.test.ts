import { describe, expect, it } from 'vitest'

import { APP_CTRL_SHIFT_KEYS } from './appShortcuts'
import {
  chordKeyCaps,
  matchesChord,
  matchesShortcut,
  type ShortcutChord,
  SHORTCUTS,
} from './shortcutRegistry'

function keyEvent(key: string, mods: { ctrl?: boolean; alt?: boolean; shift?: boolean } = {}) {
  return {
    key,
    ctrlKey: mods.ctrl ?? false,
    metaKey: false,
    altKey: mods.alt ?? false,
    shiftKey: mods.shift ?? false,
  }
}

function chordSignature(chord: ShortcutChord): string {
  return `${[...chord.mods].sort().join('+')}+${(chord.code ?? chord.key).toLowerCase()}`
}

describe('shortcut registry', () => {
  it('has unique ids', () => {
    const ids = SHORTCUTS.map((shortcut) => shortcut.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('gives no two shortcuts the same chord', () => {
    const owners = new Map<string, string>()
    for (const shortcut of SHORTCUTS) {
      for (const chord of shortcut.chords) {
        const signature = chordSignature(chord)
        expect(owners.get(signature), signature).toBeUndefined()
        owners.set(signature, shortcut.id)
      }
    }
  })

  it('keeps every Ctrl+Shift letter it lists away from terminal programs', () => {
    for (const shortcut of SHORTCUTS) {
      for (const chord of shortcut.chords) {
        const ctrlShiftOnly =
          chord.mods.length === 2 && chord.mods.includes('ctrl') && chord.mods.includes('shift')
        if (!ctrlShiftOnly || !/^[a-z]$/.test(chord.key)) continue
        expect(APP_CTRL_SHIFT_KEYS as readonly string[], shortcut.id).toContain(chord.key)
      }
    }
  })
})

describe('matchesChord', () => {
  const resize: ShortcutChord = { mods: ['alt', 'shift'], key: 'ArrowRight' }

  it('needs the exact modifiers', () => {
    expect(matchesChord(keyEvent('ArrowRight', { alt: true, shift: true }), resize, false)).toBe(
      true,
    )
    expect(matchesChord(keyEvent('ArrowRight', { alt: true }), resize, false)).toBe(false)
    expect(
      matchesChord(keyEvent('ArrowRight', { alt: true, shift: true, ctrl: true }), resize, false),
    ).toBe(false)
  })

  it('compares letters case-insensitively and counts Cmd as Ctrl', () => {
    const chord: ShortcutChord = { mods: ['ctrl', 'alt'], key: 'n' }
    expect(matchesChord(keyEvent('N', { ctrl: true, alt: true }), chord, false)).toBe(true)
    expect(matchesChord({ ...keyEvent('n', { alt: true }), metaKey: true }, chord, false)).toBe(
      true,
    )
  })

  it('never fires for a character typed with AltGr', () => {
    const chord: ShortcutChord = { mods: ['ctrl', 'alt'], key: 'n' }
    const altGr = {
      ...keyEvent('n', { ctrl: true, alt: true }),
      getModifierState: (key: string) => key === 'AltGraph',
    }
    expect(matchesChord(altGr, chord, false)).toBe(false)
  })

  it('leaves plain Ctrl+letter to a focused terminal for shared shortcuts', () => {
    expect(matchesShortcut(keyEvent('t', { ctrl: true }), 'newTerminal', false)).toBe(true)
    expect(matchesShortcut(keyEvent('t', { ctrl: true }), 'newTerminal', true)).toBe(false)
    expect(matchesShortcut(keyEvent('T', { ctrl: true, shift: true }), 'newTerminal', true)).toBe(
      true,
    )
  })

  it('matches by physical key when the chord names one', () => {
    const event = { ...keyEvent('~', { ctrl: true, shift: true }), code: 'Backquote' }
    expect(matchesShortcut(event, 'quickShell', false)).toBe(true)
  })
})

describe('chordKeyCaps', () => {
  it('writes chords in the platform notation', () => {
    const chord: ShortcutChord = { mods: ['shift', 'ctrl'], key: 'PageDown' }
    expect(chordKeyCaps(chord, 'pc')).toEqual(['Ctrl', 'Shift', 'PgDn'])
    expect(chordKeyCaps(chord, 'mac')).toEqual(['⌘', '⇧', 'PgDn'])
    expect(chordKeyCaps({ mods: ['alt'], key: 'ArrowLeft' }, 'pc')).toEqual(['Alt', '←'])
    expect(chordKeyCaps({ mods: ['ctrl'], key: 'p' }, 'pc')).toEqual(['Ctrl', 'P'])
    expect(chordKeyCaps({ mods: ['ctrl'], key: '1', display: '1–9' }, 'pc')).toEqual([
      'Ctrl',
      '1–9',
    ])
  })
})
