import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createRef } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { Button } from '.'
import styles from './Button.module.css'

afterEach(cleanup)

describe('Button', () => {
  it('renders a plain bordered button by default and forwards native props', () => {
    const onClick = vi.fn()
    render(
      <Button type="submit" onClick={onClick} className="extra">
        Save
      </Button>,
    )
    const button = screen.getByRole('button', { name: 'Save' })
    expect(button.className).toBe(`${styles.button} extra`)
    expect(button.getAttribute('type')).toBe('submit')
    fireEvent.click(button)
    expect(onClick).toHaveBeenCalledOnce()
  })

  it('adds the variant and size classes', () => {
    render(
      <Button variant="danger-quiet" size="sm">
        Remove
      </Button>,
    )
    const { className } = screen.getByRole('button', { name: 'Remove' })
    expect(className.split(' ')).toEqual([styles.button, styles.dangerQuiet, styles.sm])
  })

  it('renders the link variant without the button box', () => {
    render(
      <Button variant="link" size="sm">
        Details
      </Button>,
    )
    expect(screen.getByRole('button', { name: 'Details' }).className).toBe(styles.link)
  })

  it('leaves type unset like a native button and forwards the ref', () => {
    const ref = createRef<HTMLButtonElement>()
    render(<Button ref={ref}>Go</Button>)
    expect(ref.current?.hasAttribute('type')).toBe(false)
  })
})
