import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { SHORTCUTS } from '../../../lib/keyboard/shortcutRegistry'
import { ShortcutsPage } from './ShortcutsPage'
import { shortcutRowId } from './shortcutsPage.constants'

describe('ShortcutsPage', () => {
  it('lists every shortcut once, as a search target', () => {
    const { container } = render(<ShortcutsPage />)
    for (const shortcut of SHORTCUTS) {
      expect(
        container.querySelectorAll(`[data-setting-id="${shortcutRowId(shortcut.id)}"]`),
      ).toHaveLength(1)
    }
  })

  it('draws chords as key caps in PC notation', () => {
    render(<ShortcutsPage />)
    const resize = screen.getByLabelText('Alt+Shift+→')
    expect(Array.from(resize.querySelectorAll('kbd')).map((kbd) => kbd.textContent)).toEqual([
      'Alt',
      'Shift',
      '→',
    ])
  })
})
