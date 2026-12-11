import { ClipboardList, MessageCircleQuestion, ShieldQuestion } from 'lucide-react'
import { useState } from 'react'

import { inputDiffs } from '../../lib/chatDiff'
import { useT } from '../../lib/i18n'
import type { ChatApproval, ChatQuestion } from '../../lib/types'
import type { ApprovalAnswer } from '../../stores/chatStore'
import { ChatDiff } from './ChatDiff'
import { ChatMarkdown } from './ChatMarkdown'
import { agentName } from './chatOptions'
import styles from './ChatView.module.css'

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

function QuestionForm({ approval, waiting, onAnswer }: Omit<Props, 'cwd'>) {
  const t = useT()
  const questions: ChatQuestion[] = approval.questions ?? []
  const [picked, setPicked] = useState<Record<string, string[]>>({})
  const [other, setOther] = useState<Record<string, string>>({})

  const answers = Object.fromEntries(
    questions.map((question) => {
      const typed = other[question.id]?.trim()
      return [question.id, [...(picked[question.id] ?? []), ...(typed ? [typed] : [])]]
    }),
  )
  const complete = questions.every((question) => answers[question.id].length > 0)

  const toggle = (question: ChatQuestion, label: string) =>
    setPicked((current) => {
      const chosen = current[question.id] ?? []
      if (!question.multiSelect) return { ...current, [question.id]: [label] }
      return {
        ...current,
        [question.id]: chosen.includes(label)
          ? chosen.filter((item) => item !== label)
          : [...chosen, label],
      }
    })

  return (
    <div className={`${styles.approval} ${styles.approvalAsk}`} role="dialog">
      <div className={styles.approvalHead}>
        <MessageCircleQuestion size={15} />
        <span>{t('chatMode.question.title', { agent: agentName(t, approval.agent) })}</span>
        <Waiting count={waiting} />
      </div>
      {questions.map((question) => (
        <fieldset key={question.id} className={styles.question}>
          <legend>
            {question.header ? <span className={styles.questionTag}>{question.header}</span> : null}
            {question.question}
          </legend>
          <div className={styles.questionOptions}>
            {question.options.map((option) => {
              const on = picked[question.id]?.includes(option.label) ?? false
              return (
                <button
                  key={option.label}
                  type="button"
                  role={question.multiSelect ? 'checkbox' : 'radio'}
                  aria-checked={on}
                  className={`${styles.questionOption} ${on ? styles.questionOptionOn : ''}`}
                  onClick={() => toggle(question, option.label)}
                >
                  <b>{option.label}</b>
                  {option.description ? <span>{option.description}</span> : null}
                </button>
              )
            })}
          </div>
          {question.allowOther ? (
            <input
              className={styles.approvalNote}
              value={other[question.id] ?? ''}
              placeholder={t('chatMode.question.other')}
              onChange={(event) => {
                const value = event.target.value
                setOther((current) => ({ ...current, [question.id]: value }))
                if (!question.multiSelect && value.trim()) {
                  setPicked((current) => ({ ...current, [question.id]: [] }))
                }
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && complete) onAnswer({ decision: 'allow', answers })
              }}
            />
          ) : null}
        </fieldset>
      ))}
      <div className={styles.approvalActions}>
        <button
          type="button"
          className={styles.approvalDeny}
          onClick={() => onAnswer({ decision: 'deny', message: 'The user skipped the question.' })}
        >
          {t('chatMode.question.skip')}
        </button>
        <span className={styles.spacer} />
        <button
          type="button"
          className={styles.approvalAllow}
          disabled={!complete}
          onClick={() => onAnswer({ decision: 'allow', answers })}
        >
          {t('chatMode.question.send')}
        </button>
      </div>
    </div>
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
        <span className={styles.spacer} />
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

export function ApprovalCard({ approval, waiting, cwd, onAnswer }: Props) {
  const t = useT()
  if (approval.questions) {
    return <QuestionForm approval={approval} waiting={waiting} onAnswer={onAnswer} />
  }
  if (approval.tool === 'ExitPlanMode') {
    return <PlanForm approval={approval} waiting={waiting} onAnswer={onAnswer} />
  }
  const diffs = approval.agent === 'claude' ? inputDiffs(approval.tool, approval.input) : undefined
  return (
    <div className={styles.approval} role="alertdialog" aria-label={t('chatMode.approval.title')}>
      <div className={styles.approvalHead}>
        <ShieldQuestion size={15} />
        <span>
          {t('chatMode.approval.asks', {
            agent: agentName(t, approval.agent),
            tool: approval.tool,
          })}
        </span>
        <Waiting count={waiting} />
      </div>
      {diffs ? (
        <ChatDiff diffs={diffs} cwd={cwd} />
      ) : (
        <pre className={styles.approvalDetail}>{approval.detail}</pre>
      )}
      <div className={styles.approvalActions}>
        <button
          type="button"
          className={styles.approvalDeny}
          onClick={() => onAnswer({ decision: 'deny' })}
        >
          {t('chatMode.approval.deny')}
        </button>
        <DenyNote onDeny={(message) => onAnswer({ decision: 'deny', message })} />
        <span className={styles.spacer} />
        {approval.agent === 'codex' || approval.suggestions?.length ? (
          <button
            type="button"
            className={styles.approvalSession}
            onClick={() => onAnswer({ decision: 'allowSession' })}
          >
            {t('chatMode.approval.allowSession')}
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
