import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { IconButton } from '.'
import styles from './IconButton.module.css'

afterEach(cleanup)

describe('IconButton', () => {
  it('uses the bordered square by default and the quiet small one with size sm', () => {
    render(
      <>
        <IconButton aria-label="Add">+</IconButton>
        <IconButton aria-label="Remove" size="sm" className="extra">
          -
        </IconButton>
      </>,
    )
    expect(screen.getByRole('button', { name: 'Add' }).className).toBe(styles.md)
    expect(screen.getByRole('button', { name: 'Remove' }).className).toBe(`${styles.sm} extra`)
  })
})
