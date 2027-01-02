import { Check, Copy, LogIn, RotateCcw } from 'lucide-react'
import { memo, useEffect, useMemo, useState } from 'react'

import { aletheAction, foldOrchestration } from '../../lib/chat/chatOrchestration'
import { type ChatLive, modelLabel } from '../../lib/chat/chatStream'
import { useT } from '../../lib/i18n'
import type {
  ChatAgent,
  ChatAssistantMessage,
  ChatBlock,
  ChatCompactedBlock,
  ChatModelSwitchBlock,
  ChatToolBlock,
} from '../../lib/types'
import { ChatAgentIcon } from './ChatAgentIcon'
import { chatErrorText } from './chatErrors'
import { ChatMarkdown } from './ChatMarkdown'
import { noticeText, retryText } from './chatNotices'
import { ChatOfferCard } from './ChatOfferCard'
import { agentName } from './chatOptions'
import { OrchestrationStep } from './ChatOrchestration'
import { ChatSpinner } from './ChatSpinner'
import styles from './ChatThread.module.css'
import { formatSeconds, toolClock } from './chatThreadTools'
import chatViewStyles from './ChatView.module.css'
import { formatTokens } from './format'
import { ModelTrail, type TrailPhase } from './ModelTrail'
import { ModelWait } from './ModelWait'
import { ToolGroup } from './ToolGroup'
import { groupSteps, type StepItem } from './toolGroups'
import { PlanStep, ThinkingStep, ToolStep } from './ToolSteps'

const AUTH_ERROR =
  /\/login|not logged in|log in|authenticat|invalid api key|oauth token|unauthorized|401/i

type Segment =
  | { kind: 'steps'; items: StepItem[] }
  | { kind: 'text'; text: string }
  | { kind: 'notice'; notice: ChatCompactedBlock }
  | { kind: 'switches'; switches: ChatModelSwitchBlock[] }

function segments(blocks: ChatBlock[], isHidden: (block: ChatBlock) => boolean): Segment[] {
  const out: Segment[] = []
  let steps: ChatBlock[] = []
  const flush = () => {
    const items = groupSteps(steps, isHidden)
    if (items.length > 0) out.push({ kind: 'steps', items })
    steps = []
  }
  for (const block of blocks) {
    if (block.kind === 'text') {
      flush()
      out.push({ kind: 'text', text: block.text })
    } else if (block.kind === 'notice') {
      flush()
      const last = out[out.length - 1]
      if (block.notice === 'compacted') out.push({ kind: 'notice', notice: block })
      else if (last?.kind === 'switches') last.switches.push(block)
      else out.push({ kind: 'switches', switches: [block] })
    } else {
      steps.push(block)
    }
  }
  flush()
  return out
}

function layoutOf(blocks: ChatBlock[]) {
  const tools = blocks.filter((block): block is ChatToolBlock => block.kind === 'tool')
  const offers = tools.filter((tool) => aletheAction(tool.name) === 'offer_chat' && !tool.isError)
  const offerIds = new Set(offers.map((tool) => tool.id))
  const fold = foldOrchestration(tools)
  return {
    parts: segments(
      blocks,
      (block) => block.kind === 'tool' && (fold.hidden.has(block.id) || offerIds.has(block.id)),
    ),
    fold,
    offers,
    tried: blocks.flatMap((block) =>
      block.kind === 'notice' && block.notice === 'modelSwitched' ? [block.from] : [],
    ),
    toolsSettled: tools.every((tool) => tool.endedAt !== undefined),
    fullText: blocks.flatMap((block) => (block.kind === 'text' ? [block.text] : [])).join('\n\n'),
  }
}

export const AssistantMessage = memo(function AssistantMessage({
  message,
  conversationId,
  agent,
  model,
  cwd,
  live,
  isLast,
  onRetry,
  onSignIn,
}: {
  message: ChatAssistantMessage
  conversationId: string
  agent: ChatAgent
  model: string
  cwd: string
  live: ChatLive
  isLast: boolean
  onRetry?: () => void
  onSignIn?: () => void
}) {
  const t = useT()
  const streaming = isLast && live.busy && message.endedAt === undefined
  const [now, setNow] = useState(() => Date.now())
  const [copied, setCopied] = useState(false)
  const [thoughtsOpen, setThoughtsOpen] = useState(false)
  const errorText = message.error ? chatErrorText(t, message.error, agent) : undefined
  const needsSignIn = Boolean(message.error && AUTH_ERROR.test(message.error))

  useEffect(() => {
    if (!streaming) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [streaming])

  const { parts, fold, offers, tried, toolsSettled, fullText } = useMemo(
    () => layoutOf(message.blocks),
    [message.blocks],
  )
  const thinking = streaming && live.thinkingSince !== null
  const waiting = streaming && !live.draft && !thinking && toolsSettled
  const isOpenCode = agent === 'opencode'
  const label = modelLabel(message.model ?? model)
  /** How it went for the model that came after the ones that failed. */
  const lastPhase = (): Exclude<TrailPhase, 'queued'> => {
    if (streaming) return waiting ? 'running' : 'done'
    if (message.interrupted) return 'stopped'
    return message.error ? 'failed' : 'done'
  }
  const isWaitInTrail = waiting && parts.at(-1)?.kind === 'switches'
  const hasWait = isWaitInTrail
    ? live.retry?.subagent !== undefined
    : waiting || Boolean(live.retry)

  return (
    <div className={styles.msgAi}>
      <div className={styles.aiHead}>
        <ChatAgentIcon agent={agent} size={18} />
        <b>{agentName(t, agent)}</b>
        {label ? <span className={styles.mono}>{label}</span> : null}
      </div>
      {parts.map((part, index) =>
        part.kind === 'text' ? (
          <ChatMarkdown key={index} content={part.text} />
        ) : part.kind === 'notice' ? (
          <div key={index} className={styles.noticeLine}>
            <span>{noticeText(t, part.notice)}</span>
          </div>
        ) : part.kind === 'switches' ? (
          <ModelTrail
            key={index}
            conversationId={conversationId}
            switches={part.switches}
            tried={tried}
            model={part.switches[part.switches.length - 1].to}
            phase={index < parts.length - 1 ? 'done' : lastPhase()}
            live={live}
            now={now}
          />
        ) : (
          <div key={index} className={styles.steps}>
            {part.items.map((item) => {
              if (item.kind === 'group') {
                return <ToolGroup key={item.key} group={item} cwd={cwd} now={now} />
              }
              const { block, key } = item
              if (block.kind === 'thinking') return <ThinkingStep key={key} block={block} />
              if (block.kind === 'plan') return <PlanStep key={key} block={block} />
              if (block.kind !== 'tool') return null
              return aletheAction(block.name) === 'delegate' ? (
                <OrchestrationStep
                  key={key}
                  tool={block}
                  conversationId={conversationId}
                  checks={fold.checks.get(block.id) ?? 0}
                />
              ) : (
                <ToolStep key={key} tool={block} cwd={cwd} now={toolClock(block, now)} />
              )
            })}
          </div>
        ),
      )}
      {thinking ? (
        <div className={styles.thinkingWrap}>
          <button
            type="button"
            className={styles.thinkingLine}
            onClick={() => live.thinking && setThoughtsOpen((value) => !value)}
            aria-expanded={live.thinking ? thoughtsOpen : undefined}
          >
            <ChatSpinner />
            <span>{t('chatMode.thinking')}</span>
            {isOpenCode ? <span className={styles.mono}>{label}</span> : null}
            <span className={styles.thinkingTime}>
              {formatSeconds(now - (live.thinkingSince ?? now))}
            </span>
          </button>
          {thoughtsOpen && live.thinking ? (
            <div className={styles.thinkingText}>{live.thinking}</div>
          ) : null}
        </div>
      ) : null}
      {streaming && live.draft ? <ChatMarkdown content={live.draft} streaming /> : null}
      {isOpenCode && streaming && hasWait ? (
        <ModelWait
          conversationId={conversationId}
          model={message.model ?? model}
          first={message.blocks.length === 0}
          live={live}
          now={now}
        />
      ) : null}
      {!isOpenCode && streaming && live.retry ? (
        <div className={styles.retryNote} role="status">
          <ChatSpinner />
          {retryText(t, live.retry)}
        </div>
      ) : null}
      {!isOpenCode && waiting ? (
        <span className={chatViewStyles.caret} aria-label={t('chatMode.responding')} />
      ) : null}
      {!streaming
        ? offers.map((block) => (
            <ChatOfferCard key={block.id} tool={block} conversationId={conversationId} />
          ))
        : null}
      {errorText ? (
        <div className={styles.turnError}>
          <span>{errorText}</span>
          {needsSignIn && onSignIn ? (
            <button type="button" className={styles.signIn} onClick={onSignIn}>
              <LogIn size={12} />
              {t('chatMode.signIn', { agent: agentName(t, agent) })}
            </button>
          ) : null}
        </div>
      ) : null}
      {message.endedAt !== undefined ? (
        <div className={styles.aiFoot}>
          {fullText ? (
            <button
              type="button"
              title={t('chatMode.copyReply')}
              aria-label={t('chatMode.copyReply')}
              onClick={() => {
                void navigator.clipboard.writeText(fullText).then(() => {
                  setCopied(true)
                  setTimeout(() => setCopied(false), 1200)
                })
              }}
            >
              {copied ? <Check size={13} /> : <Copy size={13} />}
            </button>
          ) : null}
          {isLast && onRetry && !live.busy ? (
            <button
              type="button"
              title={t('chatMode.retry')}
              aria-label={t('chatMode.retry')}
              onClick={onRetry}
            >
              <RotateCcw size={13} />
            </button>
          ) : null}
          <span className={styles.footMeta}>
            {[
              message.interrupted ? t('chatMode.stopped') : null,
              label || null,
              message.durationMs !== undefined ? formatSeconds(message.durationMs) : null,
              message.tokens !== undefined
                ? t('chatMode.tokens', { count: formatTokens(message.tokens) })
                : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </div>
      ) : null}
    </div>
  )
})
