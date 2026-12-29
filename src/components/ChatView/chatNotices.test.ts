import { describe, expect, it } from 'vitest'

import { type TFunction, translate } from '../../lib/i18n'
import { noticeText, retryText } from './chatNotices'

const t = ((key, params) => translate('en', key, params)) as TFunction

describe('what the chat says about the model', () => {
  it('names both models and why it changed', () => {
    const notice = { kind: 'notice', notice: 'modelSwitched', from: 'A', to: 'B' } as const
    expect(noticeText(t, notice)).toBe('Went from A to B')
    expect(noticeText(t, { ...notice, reason: 'quota' })).toBe('A ran out of quota, went on with B')
    expect(noticeText(t, { ...notice, reason: 'failing' })).toBe('A failed, went on with B')
  })

  it('counts down to the next try of a model with no room', () => {
    const retry = { attempt: 2, crowded: true, at: 10_000 }
    expect(retryText(t, retry, 'A', 7_500)).toBe('A is out of room, trying again in 3s…')
    expect(retryText(t, retry, 'A', 10_000)).toBe('A is out of room, trying again…')
    expect(retryText(t, { attempt: 1, max: 3 }, 'A', 0)).toBe('Connection failed, retrying (1/3)…')
  })
})
