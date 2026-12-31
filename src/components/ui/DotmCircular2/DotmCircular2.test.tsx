import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { DotmCircular2 } from '.'
import styles from './DotmCircular2.module.css'

afterEach(cleanup)

describe('DotmCircular2', () => {
  it('draws the ring with a single element, however many dots it shows', () => {
    render(<DotmCircular2 size={13} dotSize={2} speed={1.2} bloom ariaLabel="Working" />)
    const slot = screen.getByRole('status', { name: 'Working' })
    expect(slot.querySelectorAll('*')).toHaveLength(1)
    expect(slot.firstElementChild?.classList.contains(styles.ring)).toBe(true)
  })

  it('stays still when it is not animated', () => {
    render(<DotmCircular2 animated={false} ariaLabel="Idle" />)
    const slot = screen.getByRole('status', { name: 'Idle' })
    expect(slot.firstElementChild?.classList.contains(styles.still)).toBe(true)
  })
})
