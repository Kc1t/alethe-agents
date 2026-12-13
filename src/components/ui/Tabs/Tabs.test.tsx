import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { Tab, TabList } from '.'
import styles from './Tabs.module.css'

afterEach(cleanup)

describe('Tabs', () => {
  it('sets tab roles and marks the selected tab', () => {
    render(
      <TabList>
        <Tab selected>One</Tab>
        <Tab selected={false}>Two</Tab>
      </TabList>,
    )
    expect(screen.getByRole('tablist').className).toBe(styles.list)
    const one = screen.getByRole('tab', { name: 'One' })
    expect(one.getAttribute('aria-selected')).toBe('true')
    expect(one.className).toBe(`${styles.tab} ${styles.selected}`)
    expect(screen.getByRole('tab', { name: 'Two' }).getAttribute('aria-selected')).toBe('false')
  })
})
