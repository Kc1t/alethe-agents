import { Check } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { useT } from '../../lib/i18n'
import type { ChatApproval, ChatQuestion } from '../../lib/types'
import type { ApprovalAnswer } from '../../stores/chatStore'
import { agentName } from './chatOptions'
import styles from './ChatQuestionCard.module.css'

type Props = {
  approval: ChatApproval
  waiting: number
  onAnswer: (answer: ApprovalAnswer) => void
}

function useMinutesSince(at: number | undefined): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (at === undefined) return
    const timer = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [at])
  return at === undefined ? 0 : Math.max(0, Math.floor((now - at) / 60_000))
}

export function ChatQuestionCard({ approval, waiting, onAnswer }: Props) {
  const t = useT()
  const rootRef = useRef<HTMLDivElement | null>(null)
  const questions: ChatQuestion[] = approval.questions ?? []
  const reviewPage = questions.length > 1
  const [page, setPage] = useState(0)
  const [picked, setPicked] = useState<Record<string, string[]>>({})
  const [other, setOther] = useState<Record<string, string>>({})
  const minutes = useMinutesSince(approval.at)

  const answers = Object.fromEntries(
    questions.map((question) => {
      const typed = other[question.id]?.trim()
      return [question.id, [...(picked[question.id] ?? []), ...(typed ? [typed] : [])]]
    }),
  )
  const answered = (question: ChatQuestion) => answers[question.id].length > 0
  const complete = questions.every(answered)
  const lastPage = reviewPage ? questions.length : questions.length - 1
  const current = page < questions.length ? questions[page] : null

  const engaged = useRef(false)

  // Keeps keyboard focus in the card across pages, but never pulls it from another pane
  useEffect(() => {
    if (engaged.current) rootRef.current?.focus({ preventScroll: true })
  }, [page])

  const send = (final = answers) => onAnswer({ decision: 'allow', answers: final })
  const goTo = (next: number) => setPage(Math.max(0, Math.min(lastPage, next)))
  const advance = () => {
    if (page < lastPage) goTo(page + 1)
    else if (complete) send()
  }

  const choose = (question: ChatQuestion, label: string) => {
    if (question.multiSelect) {
      setPicked((state) => {
        const chosen = state[question.id] ?? []
        return {
          ...state,
          [question.id]: chosen.includes(label)
            ? chosen.filter((item) => item !== label)
            : [...chosen, label],
        }
      })
      return
    }
    setPicked((state) => ({ ...state, [question.id]: [label] }))
    setOther((state) => ({ ...state, [question.id]: '' }))
    if (!reviewPage) send({ ...answers, [question.id]: [label] })
    else goTo(page + 1)
  }

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.target instanceof HTMLInputElement) return
    if (event.key === 'Enter' && event.target !== event.currentTarget) return
    if (event.key === 'ArrowRight' && reviewPage) {
      event.preventDefault()
      goTo(page + 1)
    } else if (event.key === 'ArrowLeft' && reviewPage) {
      event.preventDefault()
      goTo(page - 1)
    } else if (current && /^[1-9]$/.test(event.key)) {
      const option = current.options[Number(event.key) - 1]
      if (option) {
        event.preventDefault()
        choose(current, option.label)
      }
    } else if (event.key === 'Enter' && (!current || answered(current))) {
      event.preventDefault()
      advance()
    }
  }

  const optionCount = current ? Math.min(9, current.options.length) : 0
  const onLast = page === lastPage

  return (
    <div
      ref={rootRef}
      className={styles.card}
      role="dialog"
      aria-label={t('chatMode.question.title', { agent: agentName(t, approval.agent) })}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      onFocus={() => {
        engaged.current = true
      }}
      onBlur={(event) => {
        const next = event.relatedTarget
        if (next instanceof Node && !event.currentTarget.contains(next)) engaged.current = false
      }}
    >
      <div className={styles.head}>
        <span className={styles.dot} />
        <span className={styles.title}>{t('chatMode.question.needsYou')}</span>
        <span className={styles.since}>
          {minutes > 0
            ? t('chatMode.question.waitingFor', { minutes })
            : t('chatMode.question.waitingNow')}
        </span>
        <span className={styles.headRight}>
          {waiting > 0 ? <span>{t('chatMode.approval.more', { count: waiting })}</span> : null}
          {reviewPage ? (
            <span>{t('chatMode.question.pageOf', { current: page + 1, total: lastPage + 1 })}</span>
          ) : null}
        </span>
      </div>

      {reviewPage ? (
        <div className={styles.tabs} role="tablist">
          {questions.map((question, index) => (
            <button
              key={question.id}
              type="button"
              role="tab"
              aria-selected={page === index}
              className={`${styles.tab} ${page === index ? styles.tabOn : ''}`}
              onClick={() => goTo(index)}
            >
              {answered(question) && page !== index ? <Check size={12} /> : null}
              {question.header || t('chatMode.question.number', { index: index + 1 })}
            </button>
          ))}
          <button
            type="button"
            role="tab"
            aria-selected={page === questions.length}
            className={`${styles.tab} ${page === questions.length ? styles.tabOn : ''}`}
            onClick={() => goTo(questions.length)}
          >
            {t('chatMode.question.review')}
          </button>
        </div>
      ) : null}

      <div className={styles.body}>
        {current ? (
          <div className={styles.page} key={current.id}>
            <div className={styles.prompt}>
              <p className={styles.question}>{current.question}</p>
              <p className={styles.sub}>
                {t(
                  current.multiSelect ? 'chatMode.question.pickMany' : 'chatMode.question.pickOne',
                )}
              </p>
            </div>
            <div
              className={styles.options}
              role={current.multiSelect ? 'group' : 'radiogroup'}
              aria-label={current.question}
            >
              {current.options.map((option) => {
                const on = picked[current.id]?.includes(option.label) ?? false
                return (
                  <button
                    key={option.label}
                    type="button"
                    role={current.multiSelect ? 'checkbox' : 'radio'}
                    aria-checked={on}
                    className={`${styles.option} ${on ? styles.optionOn : ''}`}
                    onClick={() => choose(current, option.label)}
                  >
                    <span
                      className={`${current.multiSelect ? styles.check : styles.radio} ${
                        on ? styles.markOn : ''
                      }`}
                    >
                      {on && current.multiSelect ? <Check size={11} strokeWidth={3} /> : null}
                    </span>
                    <span className={styles.optionText}>
                      <span className={styles.label}>{option.label}</span>
                      {option.description ? (
                        <span className={styles.desc}>{option.description}</span>
                      ) : null}
                    </span>
                  </button>
                )
              })}
            </div>
            {current.allowOther ? (
              <input
                className={styles.other}
                value={other[current.id] ?? ''}
                placeholder={t('chatMode.question.other')}
                onChange={(event) => {
                  const value = event.target.value
                  setOther((state) => ({ ...state, [current.id]: value }))
                  if (!current.multiSelect && value.trim()) {
                    setPicked((state) => ({ ...state, [current.id]: [] }))
                  }
                }}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter' || !other[current.id]?.trim()) return
                  event.preventDefault()
                  advance()
                }}
              />
            ) : null}
          </div>
        ) : (
          <dl className={styles.review}>
            {questions.map((question, index) => (
              <div key={question.id} className={styles.reviewRow}>
                <dt>
                  <button type="button" onClick={() => goTo(index)}>
                    {question.header || question.question}
                  </button>
                </dt>
                <dd className={answered(question) ? '' : styles.missing}>
                  {answered(question)
                    ? answers[question.id].join(', ')
                    : t('chatMode.question.unanswered')}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </div>

      <div className={styles.foot}>
        <button
          type="button"
          className={styles.skip}
          onClick={() => onAnswer({ decision: 'deny', message: 'The user skipped the question.' })}
        >
          {t('chatMode.question.skip')}
        </button>
        <span className={styles.hint} aria-hidden="true">
          {current ? (
            <span>
              {optionCount > 1 ? `1-${optionCount}` : '1'}{' '}
              {t(current.multiSelect ? 'chatMode.question.keyToggle' : 'chatMode.question.keyPick')}
            </span>
          ) : null}
          {reviewPage ? (
            <span>↵ {t(onLast ? 'chatMode.question.keySend' : 'chatMode.question.keyNext')}</span>
          ) : null}
        </span>
        {page > 0 ? (
          <button type="button" className={styles.secondary} onClick={() => goTo(page - 1)}>
            {t('chatMode.question.back')}
          </button>
        ) : null}
        {!onLast ? (
          <button type="button" className={styles.primary} onClick={() => goTo(page + 1)}>
            {t('chatMode.question.next')}
          </button>
        ) : reviewPage || current?.multiSelect || current?.allowOther ? (
          <button
            type="button"
            className={styles.primary}
            disabled={!complete}
            onClick={() => send()}
          >
            {t('chatMode.question.send')}
          </button>
        ) : null}
      </div>
    </div>
  )
}
