import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { OptionCard, OptionCardIndicator, OptionCardText } from '.'
import styles from './OptionCard.module.css'

afterEach(cleanup)

describe('OptionCard', () => {
  it('renders the indicator hidden from screen readers and the text inside the button', () => {
    render(
      <OptionCard selected role="radio" aria-checked>
        <OptionCardIndicator data-testid="dot" />
        <OptionCardText>
          <strong>Standard</strong>
          <small>Plain project</small>
        </OptionCardText>
      </OptionCard>,
    )
    const card = screen.getByRole('radio', { name: 'Standard Plain project' })
    expect(card.className).toBe(`${styles.card} ${styles.selected}`)
    expect(screen.getByTestId('dot').getAttribute('aria-hidden')).toBe('true')
  })
})
