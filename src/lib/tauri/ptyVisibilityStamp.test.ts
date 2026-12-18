import { describe, expect, it } from 'vitest'

import { nextPtyVisibilityStamp } from './ptyVisibilityStamp'

describe('nextPtyVisibilityStamp', () => {
  it('keeps one page id and counts up', () => {
    const first = nextPtyVisibilityStamp()
    const second = nextPtyVisibilityStamp()
    expect(second.page).toBe(first.page)
    expect(second.seq).toBe(first.seq + 1)
    expect(Number.isInteger(first.page) && first.page >= 0 && first.page < 2 ** 32).toBe(true)
  })
})
