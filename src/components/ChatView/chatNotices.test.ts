import { describe, expect, it } from 'vitest'

import { type TFunction, translate } from '../../lib/i18n'
import { noticeText, retryText } from './chatNotices'

const t = ((key, params) => translate('en', key, params)) as TFunction

describe('what the chat says by itself', () => {
  it('tells how much a compaction freed, when the agent says so', () => {
    const notice = { kind: 'notice', notice: 'compacted' } as const
    expect(noticeText(t, notice)).toBe('Context compacted')
    expect(noticeText(t, { ...notice, tokens: 12_300 })).toBe('Context compacted from 12.3k tokens')
  })

  it('counts the tries, when there is a last one', () => {
    expect(retryText(t, { attempt: 1, max: 3 })).toBe('Connection failed, retrying (1/3)…')
    expect(retryText(t, { attempt: 1 })).toBe('Connection failed, retrying…')
  })
})
