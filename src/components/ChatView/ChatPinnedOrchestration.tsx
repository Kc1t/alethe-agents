import { ChevronUp, PanelRight } from 'lucide-react'
import { useState } from 'react'

import { openPlannerActivity, type PlannerActivity } from '../../hooks/usePlannerJobs'
import { aletheAction, foldOrchestration } from '../../lib/chat/chatOrchestration'
import { useT } from '../../lib/i18n'
import type { ChatConversation, ChatToolBlock } from '../../lib/types'
import { OrchestrationStep } from './ChatOrchestration'
import styles from './ChatPinnedOrchestration.module.css'
import { ChatSpinner } from './ChatSpinner'

type ChatPinnedOrchestrationProps = {
  conv: ChatConversation
  activity: PlannerActivity
  plannerIds: string[]
  terminalId: string
}

function latestDelegate(conv: ChatConversation): { tool: ChatToolBlock; checks: number } | null {
  for (let i = conv.messages.length - 1; i >= 0; i--) {
    const message = conv.messages[i]
    if (message.role !== 'assistant') continue
    const tools = message.blocks.filter((block): block is ChatToolBlock => block.kind === 'tool')
    const delegate = [...tools]
      .reverse()
      .find((tool) => aletheAction(tool.name) === 'delegate' && !tool.isError)
    if (delegate) {
      return { tool: delegate, checks: foldOrchestration(tools).checks.get(delegate.id) ?? 0 }
    }
  }
  return null
}

export function ChatPinnedOrchestration({
  conv,
  activity,
  plannerIds,
  terminalId,
}: ChatPinnedOrchestrationProps) {
  const t = useT()
  const [open, setOpen] = useState(false)
  if (activity.total === 0) return null
  const delegate = latestDelegate(conv)
  const busy = activity.running > 0
  const status =
    activity.blocked > 0
      ? t('orchestration.badge.waiting', { count: activity.blocked })
      : busy
        ? t('orchestration.badge.running', { count: activity.running })
        : t('orchestration.badge.settled')

  return (
    <div className={`${styles.pinned} ${activity.blocked > 0 ? styles.blocked : ''}`}>
      {open && delegate ? (
        <div className={styles.panel}>
          <OrchestrationStep
            tool={delegate.tool}
            conversationId={conv.id}
            checks={delegate.checks}
          />
        </div>
      ) : null}
      <div className={styles.bar}>
        <button
          type="button"
          className={styles.toggle}
          onClick={() => setOpen((value) => !value)}
          disabled={!delegate}
          aria-expanded={open}
          title={t(open ? 'orchestration.pinned.hide' : 'orchestration.pinned.show')}
        >
          <span className={styles.icon}>{busy ? <ChatSpinner size={12} /> : null}</span>
          <span className={styles.label}>{t('orchestration.badge.label')}</span>
          <span className={styles.sep}>·</span>
          <span>{t('orchestration.badge.workers', { count: activity.total })}</span>
          <span className={styles.sep}>·</span>
          <span className={styles.status}>{status}</span>
          {delegate ? (
            <ChevronUp size={13} className={open ? styles.chevOpen : styles.chev} />
          ) : null}
        </button>
        <button
          type="button"
          className={styles.side}
          onClick={() => openPlannerActivity(plannerIds, terminalId)}
          title={t('orchestration.badge.open')}
          aria-label={t('orchestration.badge.open')}
        >
          <PanelRight size={13} />
        </button>
      </div>
    </div>
  )
}
