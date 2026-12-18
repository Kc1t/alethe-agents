import { describe, expect, it } from 'vitest'

import { withoutKey } from './chatStore.records'

describe('withoutKey', () => {
  it('drops only the given key', () => {
    expect(withoutKey({ a: 1, b: 2 }, 'a')).toEqual({ b: 2 })
  })

  it('keeps the same object when the key is absent', () => {
    const record = { a: 1 }
    expect(withoutKey(record, 'z')).toBe(record)
  })
})
