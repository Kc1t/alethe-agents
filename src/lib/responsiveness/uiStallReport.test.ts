import { describe, expect, it } from 'vitest'

import { describeUiStall } from './uiStallReport'

const context = { view: 'workspace', tabKind: 'project', tabCount: 4, busyChats: 2 }

describe('describeUiStall', () => {
  it('says where the interface was when it stopped answering', () => {
    expect(describeUiStall({ at: 10, durationMs: 700, flooding: null }, context)).toBe(
      'ms=700 flooding=none view=workspace tab=project tabs=4 busy_chats=2',
    )
  })

  it('names the terminal that was flooding, and copes with no open tab', () => {
    const flooding = { label: 'codex', charsPerSecond: 1200.4 }
    const home = { view: 'home', tabKind: undefined, tabCount: 0, busyChats: 0 }
    expect(describeUiStall({ at: 10, durationMs: 900, flooding }, home)).toBe(
      'ms=900 flooding=codex chars_per_s=1200 view=home tab=none tabs=0 busy_chats=0',
    )
  })
})
