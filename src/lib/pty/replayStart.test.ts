import { describe, expect, it } from 'vitest'

import { dropCutReplayStart } from './replayStart'

const MAX_BYTES = 64

describe('dropCutReplayStart', () => {
  it('drops the rest of an escape sequence the cut split', () => {
    const intact = `\x1b[24;3H${'a'.repeat(MAX_BYTES - 13)}`
    expect(dropCutReplayStart(`;117m${intact}`, MAX_BYTES)).toBe(intact)
  })

  it('drops a partial first line that comes before any escape sequence', () => {
    const replay = `5l done\r\n${'y'.repeat(MAX_BYTES - 9)}`
    expect(dropCutReplayStart(replay, MAX_BYTES)).toBe('y'.repeat(MAX_BYTES - 9))
  })

  it('keeps a full-size replay that already starts on an escape sequence', () => {
    const replay = `\x1b[?9001h${'z'.repeat(MAX_BYTES - 8)}`
    expect(dropCutReplayStart(replay, MAX_BYTES)).toBe(replay)
  })

  it('keeps a replay shorter than the limit, which holds the output from its first byte', () => {
    expect(dropCutReplayStart('$ ls\r\n\x1b[32mok\x1b[m', MAX_BYTES)).toBe(
      '$ ls\r\n\x1b[32mok\x1b[m',
    )
  })

  it('counts bytes rather than characters when deciding the replay was cut', () => {
    const accented = 'é'.repeat(MAX_BYTES / 2)
    expect(dropCutReplayStart(`ab\n${accented}`, MAX_BYTES)).toBe(accented)
  })
})
