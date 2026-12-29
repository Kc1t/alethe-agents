import type { ChatLive } from '../../lib/chat/chatStream'
import type { TFunction } from '../../lib/i18n'
import type { ChatNoticeBlock } from '../../lib/types'
import { formatTokens } from './format'

const MS_PER_SECOND = 1000
const SWITCH_REASON = {
  quota: 'chatMode.notice.modelQuota',
  failing: 'chatMode.notice.modelFailing',
} as const

/** The line that marks something the agent did to the conversation by itself. */
export function noticeText(t: TFunction, notice: ChatNoticeBlock): string {
  if (notice.notice === 'modelSwitched') {
    const key = notice.reason ? SWITCH_REASON[notice.reason] : 'chatMode.notice.modelSwitched'
    return t(key, { from: notice.from, to: notice.to })
  }
  return notice.tokens
    ? t('chatMode.notice.compactedFrom', { tokens: formatTokens(notice.tokens) })
    : t('chatMode.notice.compacted')
}

/** What the agent is waiting for before it tries the model again. */
export function retryText(
  t: TFunction,
  retry: NonNullable<ChatLive['retry']>,
  model: string,
  now: number,
): string {
  const seconds = retry.at === undefined ? 0 : Math.ceil((retry.at - now) / MS_PER_SECOND)
  if (retry.crowded && model) {
    return seconds > 0
      ? t('chatMode.retryingCrowdedIn', { model, seconds })
      : t('chatMode.retryingCrowded', { model })
  }
  return retry.max
    ? t('chatMode.retrying', { attempt: retry.attempt, max: retry.max })
    : t('chatMode.retryingOnce')
}
