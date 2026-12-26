import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { Switch } from '.'

afterEach(cleanup)

describe('Switch', () => {
  it('reports the opposite of its state when clicked', () => {
    const onChange = vi.fn()
    render(<Switch checked label="Voice" onChange={onChange} />)

    const control = screen.getByRole('switch', { name: 'Voice' })
    expect(control.getAttribute('aria-checked')).toBe('true')

    fireEvent.click(control)
    expect(onChange).toHaveBeenCalledWith(false)
  })

  it('does nothing while disabled', () => {
    const onChange = vi.fn()
    render(<Switch checked={false} label="Voice" disabled onChange={onChange} />)

    fireEvent.click(screen.getByRole('switch', { name: 'Voice' }))
    expect(onChange).not.toHaveBeenCalled()
  })
})
