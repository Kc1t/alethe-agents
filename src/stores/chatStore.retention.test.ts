import { describe, expect, it } from 'vitest'

import { FILE_INDEX_CWD_LIMIT, withFileIndexEntry } from './chatStore.retention'

describe('chat store retention', () => {
  it('keeps the file lists of the most recently loaded folders only', () => {
    let index = {}
    for (let at = 0; at <= FILE_INDEX_CWD_LIMIT; at += 1) {
      index = withFileIndexEntry(index, `cwd-${at}`, [`file-${at}`], at)
    }

    expect(Object.keys(index).sort()).toEqual(
      Array.from({ length: FILE_INDEX_CWD_LIMIT }, (_, n) => `cwd-${n + 1}`),
    )
  })

  it('replaces a reloaded folder instead of keeping two entries', () => {
    const index = withFileIndexEntry({ a: { files: ['old'], at: 1 } }, 'a', ['new'], 2)

    expect(index).toEqual({ a: { files: ['new'], at: 2 } })
  })
})
