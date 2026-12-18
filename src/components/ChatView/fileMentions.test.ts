import { describe, expect, it } from 'vitest'

import { insertMention, mentionAt, rankFiles } from './fileMentions'

describe('mentionAt', () => {
  it('finds the @word under the caret', () => {
    expect(mentionAt('look at @src/ma', 15)).toEqual({ start: 8, query: 'src/ma' })
    expect(mentionAt('@', 1)).toEqual({ start: 0, query: '' })
  })

  it('ignores emails and finished words', () => {
    expect(mentionAt('mail me@host.com', 16)).toBeNull()
    expect(mentionAt('@src/main.ts done', 17)).toBeNull()
  })
})

describe('rankFiles', () => {
  const files = [
    'src/components/ChatView/ChatPane.tsx',
    'src/main.ts',
    'docs/main-notes.md',
    'README.md',
  ]

  it('puts file names that start with the query first', () => {
    expect(rankFiles(files, 'main').slice(0, 2)).toEqual(['src/main.ts', 'docs/main-notes.md'])
  })

  it('falls back to letters in order across the path', () => {
    expect(rankFiles(files, 'cvpane')).toEqual(['src/components/ChatView/ChatPane.tsx'])
  })
})

describe('insertMention', () => {
  it('replaces the partial mention and moves the caret after it', () => {
    const result = insertMention('fix @ma please', { start: 4, query: 'ma' }, 'src/main.ts', 7)
    expect(result).toEqual({ text: 'fix @src/main.ts  please', caret: 17 })
  })
})
