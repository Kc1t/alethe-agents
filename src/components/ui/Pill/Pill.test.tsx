import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { Pill, PillGroup } from '.'
import styles from './Pill.module.css'

afterEach(cleanup)

describe('Pill', () => {
  it('adds the selected class only to the chosen pill', () => {
    render(
      <PillGroup data-testid="group">
        <Pill selected>Full</Pill>
        <Pill selected={false}>Lean</Pill>
      </PillGroup>,
    )
    expect(screen.getByTestId('group').className).toBe(styles.group)
    expect(screen.getByRole('button', { name: 'Full' }).className).toBe(
      `${styles.pill} ${styles.selected}`,
    )
    expect(screen.getByRole('button', { name: 'Lean' }).className).toBe(styles.pill)
  })
})
