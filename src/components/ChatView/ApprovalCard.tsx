import { ClipboardList } from 'lucide-react'
import { useState } from 'react'

import { inputDiffs } from '../../lib/chat/chatDiff'
import { useT } from '../../lib/i18n'
import type { ChatApproval } from '../../lib/types'
import type { ApprovalAnswer } from '../../stores/chatStore'
import styles from './ApprovalCard.module.css'
import { ChatDiff } from './ChatDiff'
import { ChatMarkdown } from './ChatMarkdown'
import { agentName } from './chatOptions'
import { ChatQuestionCard } from './ChatQuestionCard'
import { mcpTool, toolLabel } from './chatThreadTools'
import chatViewStyles from './ChatView.module.css'

type Props = {
  approval: ChatApproval
  waiting: number
  cwd: string
  onAnswer: (answer: ApprovalAnswer) => void
}

function Waiting({ count }: { count: number }) {
  const t = useT()
  return count > 0 ? (
    <span className={styles.approvalMore}>{t('chatMode.approval.more', { count })}</span>
  ) : null
}

function DenyNote({ onDeny }: { onDeny: (message: string) => void }) {
  const t = useT()
  const [note, setNote] = useState<string | null>(null)
  if (note === null) {
    return (
      <button type="button" className={styles.approvalLink} onClick={() => setNote('')}>
        {t('chatMode.approval.denyWithNote')}
      </button>
    )
  }
  return (
    <input
      className={styles.approvalNote}
      autoFocus
      value={note}
      placeholder={t('chatMode.approval.notePlaceholder')}
      onChange={(event) => setNote(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && note.trim()) onDeny(note)
        if (event.key === 'Escape') setNote(null)
      }}
    />
  )
}

function PlanForm({ approval, waiting, onAnswer }: Omit<Props, 'cwd'>) {
  const t = useT()
  const plan = typeof approval.input.plan === 'string' ? approval.input.plan : approval.detail
  return (
    <div className={`${styles.approval} ${styles.approvalAsk}`} role="dialog">
      <div className={styles.approvalHead}>
        <ClipboardList size={15} />
        <span>{t('chatMode.plan.title', { agent: agentName(t, approval.agent) })}</span>
        <Waiting count={waiting} />
      </div>
      <div className={styles.planBody}>
        <ChatMarkdown content={plan} />
      </div>
      <div className={styles.approvalActions}>
        <DenyNote onDeny={(message) => onAnswer({ decision: 'deny', message })} />
        <span className={chatViewStyles.spacer} />
        <button
          type="button"
          className={styles.approvalDeny}
          onClick={() =>
            onAnswer({
              decision: 'deny',
              message: 'The user wants to keep planning. Do not start yet.',
            })
          }
        >
          {t('chatMode.plan.keepPlanning')}
        </button>
        <button
          type="button"
          className={styles.approvalSession}
          onClick={() => onAnswer({ decision: 'allow', mode: 'default' })}
        >
          {t('chatMode.plan.approveAsk')}
        </button>
        <button
          type="button"
          className={styles.approvalAllow}
          onClick={() => onAnswer({ decision: 'allow', mode: 'acceptEdits' })}
        >
          {t('chatMode.plan.approve')}
        </button>
      </div>
    </div>
  )
}

function Params({ input }: { input: Record<string, unknown> }) {
  const entries = Object.entries(input)
  return entries.length > 0 ? (
    <dl className={styles.approvalParams}>
      {entries.map(([name, value]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{typeof value === 'string' ? value : JSON.stringify(value)}</dd>
        </div>
      ))}
    </dl>
  ) : null
}

export function ApprovalCard({ approval, waiting, cwd, onAnswer }: Props) {
  const t = useT()
  if (approval.questions) {
    return <ChatQuestionCard approval={approval} waiting={waiting} onAnswer={onAnswer} />
  }
  if (approval.tool === 'ExitPlanMode') {
    return <PlanForm approval={approval} waiting={waiting} onAnswer={onAnswer} />
  }
  const mcp = mcpTool(approval.tool)
  const diffs =
    approval.diffs ??
    (approval.agent === 'claude' ? inputDiffs(approval.tool, approval.input) : undefined)
  return (
    <div className={styles.approval} role="alertdialog" aria-label={t('chatMode.approval.title')}>
      <div className={styles.approvalHead}>
        <span className={styles.approvalDot} />
        <span className={styles.approvalTitle}>
          {t('chatMode.approval.asks', {
            agent: agentName(t, approval.agent),
            tool: mcp?.tool ?? toolLabel(approval.tool),
          })}
        </span>
        {mcp ? <span className={styles.approvalServer}>{mcp.server}</span> : null}
        <Waiting count={waiting} />
      </div>
      {diffs ? (
        <ChatDiff diffs={diffs} cwd={cwd} />
      ) : mcp ? (
        <Params input={approval.input} />
      ) : (
        <pre className={styles.approvalDetail}>{approval.detail}</pre>
      )}
      <div className={styles.approvalActions}>
        <DenyNote onDeny={(message) => onAnswer({ decision: 'deny', message })} />
        <span className={chatViewStyles.spacer} />
        <button
          type="button"
          className={styles.approvalDeny}
          onClick={() => onAnswer({ decision: 'deny' })}
        >
          {t('chatMode.approval.deny')}
        </button>
        {approval.agent !== 'claude' || approval.suggestions?.length ? (
          <button
            type="button"
            className={styles.approvalSession}
            onClick={() => onAnswer({ decision: 'allowSession' })}
          >
            {approval.agent === 'opencode'
              ? t('chatMode.approval.allowProject')
              : t('chatMode.approval.allowSession')}
          </button>
        ) : null}
        <button
          type="button"
          className={styles.approvalAllow}
          onClick={() => onAnswer({ decision: 'allow' })}
        >
          {t('chatMode.approval.allow')}
        </button>
      </div>
    </div>
  )
}
