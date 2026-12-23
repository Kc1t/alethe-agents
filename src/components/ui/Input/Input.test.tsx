import { cleanup, render, screen } from '@testing-library/react'
import { createRef } from 'react'
import { afterEach, describe, expect, it } from 'vitest'

import { Input, Textarea } from '.'
import { inputClassName } from './inputClassName'

afterEach(cleanup)

describe('Input', () => {
  it('styles inputs and textareas alike and keeps extra classes', () => {
    const ref = createRef<HTMLInputElement>()
    render(
      <>
        <Input ref={ref} aria-label="Name" className="extra" />
        <Textarea aria-label="Notes" />
      </>,
    )
    expect(screen.getByLabelText('Name').className).toBe(`${inputClassName} extra`)
    expect(screen.getByLabelText('Notes').className).toBe(inputClassName)
    expect(ref.current).toBe(screen.getByLabelText('Name'))
  })
})
