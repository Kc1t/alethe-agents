import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { Field, FieldHint, FieldLabel } from '.'
import styles from './Field.module.css'

afterEach(cleanup)

describe('Field', () => {
  it('renders the stacked row with a real label tied to its control', () => {
    render(
      <Field data-testid="field">
        <FieldLabel htmlFor="name">Name</FieldLabel>
        <input id="name" />
        <FieldHint>Shown in the sidebar</FieldHint>
      </Field>,
    )
    const field = screen.getByTestId('field')
    expect(field.tagName).toBe('DIV')
    expect(field.className).toBe(styles.field)
    expect(screen.getByLabelText('Name').id).toBe('name')
    expect(screen.getByText('Shown in the sidebar').className).toBe(styles.hint)
  })

  it('switches elements with as', () => {
    render(
      <Field as="label" data-testid="field">
        <FieldLabel as="span">Group</FieldLabel>
        <FieldHint as="p">Hint</FieldHint>
      </Field>,
    )
    expect(screen.getByTestId('field').tagName).toBe('LABEL')
    expect(screen.getByText('Group').tagName).toBe('SPAN')
    expect(screen.getByText('Hint').tagName).toBe('P')
  })
})
