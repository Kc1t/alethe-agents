import type { ChatLive } from '../../lib/chat/chatStream'
import type { MessageKey, TFunction } from '../../lib/i18n'
import type { ChatCompactedBlock, ChatModelFailure } from '../../lib/types'
import { formatTokens } from './format'

export const FAILURE_TEXT: Record<ChatModelFailure, MessageKey> = {
  quota: 'chatMode.failure.quota',
  gone: 'chatMode.failure.gone',
  refused: 'chatMode.failure.refused',
  silent: 'chatMode.failure.silent',
  offline: 'chatMode.failure.offline',
  noTools: 'chatMode.failure.noTools',
  failing: 'chatMode.failure.failing',
}

/** The line that marks something the agent did to the conversation by itself. */
export function noticeText(t: TFunction, notice: ChatCompactedBlock): string {
  return notice.tokens
    ? t('chatMode.notice.compactedFrom', { tokens: formatTokens(notice.tokens) })
    : t('chatMode.notice.compacted')
}

export function retryText(t: TFunction, retry: NonNullable<ChatLive['retry']>): string {
  return retry.max
    ? t('chatMode.retrying', { attempt: retry.attempt, max: retry.max })
    : t('chatMode.retryingOnce')
}
