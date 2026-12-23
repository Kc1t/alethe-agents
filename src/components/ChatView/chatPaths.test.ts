import { describe, expect, it } from 'vitest'

import { localFileTarget } from './chatPaths'

describe('localFileTarget', () => {
  it('ignores web links, anchors and other schemes', () => {
    expect(localFileTarget('https://example.com', 'C:/app')).toBeNull()
    expect(localFileTarget('#section', 'C:/app')).toBeNull()
    expect(localFileTarget('mailto:a@b.c', 'C:/app')).toBeNull()
  })

  it('resolves relative links against the chat folder', () => {
    expect(localFileTarget('./src/main.ts', 'C:/app')).toBe('C:/app/src/main.ts')
    expect(localFileTarget('docs/My%20Notes.md', 'C:/app/')).toBe('C:/app/docs/My Notes.md')
  })

  it('keeps absolute paths and unwraps file URLs', () => {
    expect(localFileTarget('C:\\app\\.env', '')).toBe('C:\\app\\.env')
    expect(localFileTarget('file:///C:/app/a.ts', '')).toBe('C:/app/a.ts')
    expect(localFileTarget('file:///home/me/a.ts', '')).toBe('/home/me/a.ts')
  })

  it('cannot resolve a relative link without a folder', () => {
    expect(localFileTarget('src/a.ts', '')).toBeNull()
  })
})
