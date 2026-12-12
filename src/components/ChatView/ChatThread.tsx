import {
  ArrowDown,
  Bot,
  Brain,
  Check,
  ChevronRight,
  Copy,
  ExternalLink,
  FilePen,
  FilePlus,
  FileText,
  Globe,
  ListChecks,
  LogIn,
  type LucideIcon,
  Network,
  Pencil,
  RotateCcw,
  Search,
  Sparkles,
  SquareTerminal,
  Undo2,
  Wrench,
  X,
} from 'lucide-react'
import { memo, type MutableRefObject, useEffect, useRef, useState } from 'react'

import { diffStats, inputDiffs } from '../../lib/chatDiff'
import { isImagePath } from '../../lib/chatMedia'
import { ALETHE_TOOL, aletheAction, foldOrchestration } from '../../lib/chatOrchestration'
import { type ChatLive, IDLE_LIVE, modelLabel } from '../../lib/chatStream'
import { useT } from '../../lib/i18n'
import type {
  ChatAssistantMessage,
  ChatBlock,
  ChatConversation,
  ChatPlanBlock,
  ChatThinkingBlock,
  ChatToolBlock,
} from '../../lib/types'
import { ChatAgentIcon } from './ChatAgentIcon'
import { AttachmentChip } from './ChatComposer'
import { ChatDiff } from './ChatDiff'
import { chatErrorText } from './chatErrors'
import { ChatMarkdown } from './ChatMarkdown'
import { ChatImage, ChatVideoEmbeds, LinkedText } from './ChatMedia'
import { ChatOfferCard } from './ChatOfferCard'
import { agentName } from './chatOptions'
import { OrchestrationStep } from './ChatOrchestration'
import { openFile, relativePath } from './chatPaths'
import styles from './ChatView.module.css'
import { formatStamp, formatTokens } from './format'

const AUTH_ERROR =
  /\/login|not logged in|log in|authenticat|invalid api key|oauth token|unauthorized|401/i

type T = ReturnType<typeof useT>

const TOOL_ICONS: Record<string, LucideIcon> = {
  Read: FileText,
  Edit: FilePen,
  MultiEdit: FilePen,
  Write: FilePlus,
  NotebookEdit: FilePen,
  Grep: Search,
  Glob: Search,
  Bash: SquareTerminal,
  WebFetch: Globe,
  WebSearch: Globe,
  TodoWrite: ListChecks,
  TaskCreate: ListChecks,
  TaskUpdate: ListChecks,
  TaskList: ListChecks,
  Patch: FilePen,
  Task: Bot,
  Agent: Bot,
}

function toolLabel(name: string): string {
  const alethe = ALETHE_TOOL.exec(name)
  return alethe ? `Alethe ${alethe[1].replace(/_/g, ' ')}` : name
}

function toolIcon(name: string): LucideIcon {
  if (ALETHE_TOOL.test(name)) return Network
  if (name === 'Skill') return Sparkles
  return TOOL_ICONS[name] ?? Wrench
}

const FILE_TOOLS = new Set(['Read', 'Edit', 'MultiEdit', 'Write', 'NotebookEdit', 'Patch'])
const AGENT_TOOLS = new Set(['Task', 'Agent'])

function formatSeconds(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000))
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`
}

function lineCount(text: unknown): number {
  return typeof text === 'string' && text.length > 0 ? text.split('\n').length : 0
}

function toolArgument(tool: ChatToolBlock, cwd: string): string {
  const input = tool.input
  const path = input.file_path ?? input.notebook_path ?? input.path
  if (typeof input.command === 'string') return input.command
  if (typeof input.skill === 'string') return input.skill
  if (Array.isArray(input.tasks)) {
    const label = typeof input.label === 'string' ? input.label : String(input.tasks[0] ?? '')
    return `${input.tasks.length} × ${label}`
  }
  if (typeof input.name === 'string' && ALETHE_TOOL.test(tool.name)) return input.name
  if (typeof input.pattern === 'string') {
    return typeof path === 'string'
      ? `${input.pattern} · ${relativePath(path, cwd)}`
      : input.pattern
  }
  if (typeof path === 'string') return relativePath(path, cwd)
  if (typeof input.url === 'string') return input.url
  if (typeof input.query === 'string') return input.query
  if (typeof input.description === 'string') return input.description
  if (typeof input.subject === 'string') return input.subject
  if (tool.name === 'TaskUpdate' && input.taskId !== undefined) {
    return `#${String(input.taskId)}${typeof input.status === 'string' ? ` → ${input.status}` : ''}`
  }
  return ''
}

function toolDiffs(tool: ChatToolBlock) {
  return tool.diffs ?? (tool.endedAt !== undefined ? inputDiffs(tool.name, tool.input) : undefined)
}

function toolPath(tool: ChatToolBlock): string | null {
  const path = tool.input.file_path ?? tool.input.notebook_path
  return FILE_TOOLS.has(tool.name) && typeof path === 'string' && path ? path : null
}

function toolImage(tool: ChatToolBlock): string | null {
  const path = toolPath(tool)
  if (!path || !isImagePath(path) || tool.isError || tool.endedAt === undefined) return null
  return tool.name === 'Read' || tool.name === 'Write' ? path : null
}

function toolSummary(tool: ChatToolBlock, t: T): string | null {
  if (tool.endedAt === undefined) return null
  if (tool.isError) return t('chatMode.tool.failed')
  const input = tool.input
  const diffs = toolDiffs(tool)
  if (diffs && diffs.length > 0 && tool.name !== 'Read') {
    const { added, removed } = diffStats(diffs)
    return `+${added} −${removed}`
  }
  if (tool.exitCode !== undefined && tool.exitCode !== 0) {
    return t('chatMode.tool.exit', { code: tool.exitCode })
  }
  switch (tool.name) {
    case 'Read':
      return tool.result ? t('chatMode.tool.lines', { count: lineCount(tool.result) }) : null
    case 'Grep':
    case 'Glob': {
      const count = tool.result?.trim() ? tool.result.trim().split('\n').length : 0
      return t('chatMode.tool.results', { count })
    }
    case 'Edit':
      return `+${lineCount(input.new_string)} −${lineCount(input.old_string)}`
    case 'Write':
      return t('chatMode.tool.lines', { count: lineCount(input.content) })
    default:
      return formatSeconds(tool.endedAt - tool.startedAt)
  }
}

function ToolDetail({ tool, cwd, now }: { tool: ChatToolBlock; cwd: string; now: number }) {
  const t = useT()
  const diffs = toolDiffs(tool)
  const path = toolPath(tool)
  const command = typeof tool.input.command === 'string' ? tool.input.command : null
  const children = tool.children ?? []
  const showResult = Boolean(tool.result?.trim()) && !(diffs && diffs.length > 0 && !tool.isError)
  return (
    <div className={styles.stepDetail}>
      {command ? <pre className={styles.stepCmd}>$ {command}</pre> : null}
      {children.length > 0 ? (
        <div className={`${styles.steps} ${styles.subSteps}`}>
          {children.map((child, index) =>
            child.kind === 'tool' ? (
              <ToolStep key={child.id} tool={child} cwd={cwd} now={now} />
            ) : child.kind === 'text' ? (
              <div key={`t-${index}`} className={styles.subText}>
                <ChatMarkdown content={child.text} />
              </div>
            ) : null,
          )}
        </div>
      ) : null}
      {diffs && diffs.length > 0 && !tool.isError ? <ChatDiff diffs={diffs} cwd={cwd} /> : null}
      {path && !(diffs && diffs.length > 0) ? (
        <button type="button" className={styles.openLink} onClick={() => openFile(path, cwd)}>
          <ExternalLink size={11} />
          {t('chatMode.tool.openFile')}
        </button>
      ) : null}
      {showResult ? <div className={styles.stepOut}>{tool.result}</div> : null}
    </div>
  )
}

function ToolStep({ tool, cwd, now }: { tool: ChatToolBlock; cwd: string; now: number }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const Icon = toolIcon(tool.name)
  const taskRunning = tool.task?.status === 'running'
  const running = tool.endedAt === undefined || taskRunning
  const summary = toolSummary(tool, t)
  const diffs = toolDiffs(tool)
  const image = toolImage(tool)
  const expandable =
    Boolean(tool.result?.trim()) ||
    Boolean(diffs?.length) ||
    Boolean(tool.children?.length) ||
    typeof tool.input.command === 'string' ||
    toolPath(tool) !== null
  const lastChild = [...(tool.children ?? [])].reverse().find((child) => child.kind === 'tool')
  const progress =
    tool.task?.progress ??
    (lastChild?.kind === 'tool'
      ? `${toolLabel(lastChild.name)} ${toolArgument(lastChild, cwd)}`
      : null)
  return (
    <>
      <button
        type="button"
        className={`${styles.step} ${tool.isError ? styles.stepError : ''}`}
        onClick={() => expandable && setOpen((value) => !value)}
        aria-expanded={expandable ? open : undefined}
      >
        <Icon size={14} />
        <span className={styles.stepKey}>{toolLabel(tool.name)}</span>
        <span className={styles.stepArg}>{toolArgument(tool, cwd)}</span>
        <span className={styles.stepRight}>
          {running ? (
            <>
              {taskRunning && progress ? (
                <span className={styles.stepProgress}>{progress}</span>
              ) : null}
              {formatSeconds(now - tool.startedAt)}
              <span className={styles.spin} />
            </>
          ) : (
            <>
              {tool.isError || tool.task?.status === 'failed' ? <X size={12} /> : null}
              {AGENT_TOOLS.has(tool.name) && tool.task?.status === 'stopped'
                ? t('chatMode.stopped')
                : summary}
              {expandable ? (
                <ChevronRight size={12} className={open ? styles.chevOpen : undefined} />
              ) : null}
            </>
          )}
        </span>
      </button>
      {open ? <ToolDetail tool={tool} cwd={cwd} now={now} /> : null}
      {image ? (
        <div className={styles.stepImage}>
          <ChatImage src={image} alt={relativePath(image, cwd)} />
        </div>
      ) : null}
    </>
  )
}

function PlanStep({ block }: { block: ChatPlanBlock }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const done = block.steps.filter((step) => step.status === 'completed').length
  return (
    <>
      <button
        type="button"
        className={styles.step}
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
      >
        <ListChecks size={14} />
        <span className={styles.stepKey}>{t('chatMode.todos.title')}</span>
        <span className={styles.stepArg}>{block.explanation ?? ''}</span>
        <span className={styles.stepRight}>
          {done}/{block.steps.length}
          <ChevronRight size={12} className={open ? styles.chevOpen : undefined} />
        </span>
      </button>
      {open ? (
        <div className={`${styles.stepOut} ${styles.stepProse}`}>
          {block.steps
            .map(
              (step) =>
                `${step.status === 'completed' ? '✓' : step.status === 'inProgress' ? '›' : '·'} ${step.text}`,
            )
            .join('\n')}
        </div>
      ) : null}
    </>
  )
}

function ThinkingStep({ block }: { block: ChatThinkingBlock }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const expandable = Boolean(block.text.trim())
  return (
    <>
      <button
        type="button"
        className={styles.step}
        onClick={() => expandable && setOpen((value) => !value)}
        aria-expanded={expandable ? open : undefined}
      >
        <Brain size={14} />
        <span className={styles.stepKey}>{t('chatMode.thought')}</span>
        {block.durationMs !== undefined ? (
          <span className={styles.stepArg}>{formatSeconds(block.durationMs)}</span>
        ) : null}
        <span className={styles.stepRight}>
          {expandable ? (
            <ChevronRight size={12} className={open ? styles.chevOpen : undefined} />
          ) : null}
        </span>
      </button>
      {open ? <div className={`${styles.stepOut} ${styles.stepProse}`}>{block.text}</div> : null}
    </>
  )
}

type Segment =
  | { kind: 'steps'; blocks: ChatBlock[] }
  | { kind: 'text'; text: string }
  | { kind: 'notice'; tokens?: number }

function segments(blocks: ChatBlock[]): Segment[] {
  const out: Segment[] = []
  for (const block of blocks) {
    if (block.kind === 'text') {
      out.push({ kind: 'text', text: block.text })
      continue
    }
    if (block.kind === 'notice') {
      out.push({ kind: 'notice', tokens: block.tokens })
      continue
    }
    const last = out[out.length - 1]
    if (last?.kind === 'steps') last.blocks.push(block)
    else out.push({ kind: 'steps', blocks: [block] })
  }
  return out
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => {
          setCopied(true)
          setTimeout(() => setCopied(false), 1200)
        })
      }}
    >
      {copied ? <Check size={12} /> : <Copy size={12} />}
    </button>
  )
}

const AssistantMessage = memo(function AssistantMessage({
  message,
  conv,
  live,
  isLast,
  onRetry,
  onSignIn,
}: {
  message: ChatAssistantMessage
  conv: ChatConversation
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
  const errorText = message.error ? chatErrorText(t, message.error, conv.agent) : undefined
  const needsSignIn = Boolean(message.error && AUTH_ERROR.test(message.error))

  useEffect(() => {
    if (!streaming) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [streaming])

  const parts = segments(message.blocks)
  const fold = foldOrchestration(
    message.blocks.filter((block): block is ChatToolBlock => block.kind === 'tool'),
  )
  const offers = message.blocks.filter(
    (block): block is ChatToolBlock =>
      block.kind === 'tool' && aletheAction(block.name) === 'offer_chat' && !block.isError,
  )
  const offerIds = new Set(offers.map((block) => block.id))
  const thinking = streaming && live.thinkingSince !== null
  const waiting =
    streaming &&
    !live.draft &&
    !thinking &&
    message.blocks.every((block) => block.kind !== 'tool' || block.endedAt !== undefined)
  const label = modelLabel(message.model ?? conv.resolvedModel ?? conv.model)
  const fullText = message.blocks
    .filter((block) => block.kind === 'text')
    .map((block) => (block.kind === 'text' ? block.text : ''))
    .join('\n\n')

  return (
    <div className={styles.msgAi}>
      <div className={styles.aiHead}>
        <ChatAgentIcon agent={conv.agent} size={18} />
        <b>{agentName(t, conv.agent)}</b>
        {label ? <span className={styles.mono}>{label}</span> : null}
      </div>
      {parts.map((part, index) =>
        part.kind === 'text' ? (
          <ChatMarkdown key={index} content={part.text} />
        ) : part.kind === 'notice' ? (
          <div key={index} className={styles.noticeLine}>
            <span>
              {part.tokens
                ? t('chatMode.notice.compactedFrom', { tokens: formatTokens(part.tokens) })
                : t('chatMode.notice.compacted')}
            </span>
          </div>
        ) : part.blocks.every(
            (block) =>
              block.kind === 'tool' && (fold.hidden.has(block.id) || offerIds.has(block.id)),
          ) ? null : (
          <div key={index} className={styles.steps}>
            {part.blocks.map((block) =>
              block.kind === 'tool' ? (
                fold.hidden.has(block.id) || offerIds.has(block.id) ? null : aletheAction(
                    block.name,
                  ) === 'delegate' ? (
                  <OrchestrationStep
                    key={block.id}
                    tool={block}
                    conv={conv}
                    checks={fold.checks.get(block.id) ?? 0}
                  />
                ) : (
                  <ToolStep key={block.id} tool={block} cwd={conv.cwd} now={now} />
                )
              ) : block.kind === 'thinking' ? (
                <ThinkingStep key={`th-${index}-${block.durationMs ?? 0}`} block={block} />
              ) : block.kind === 'plan' ? (
                <PlanStep key={`plan-${index}`} block={block} />
              ) : null,
            )}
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
            <span className={styles.spin} />
            <span>{t('chatMode.thinking')}</span>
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
      {streaming && live.retry ? (
        <div className={styles.retryNote} role="status">
          <span className={styles.spin} />
          {live.retry.max
            ? t('chatMode.retrying', { attempt: live.retry.attempt, max: live.retry.max })
            : t('chatMode.retryingOnce')}
        </div>
      ) : null}
      {waiting ? <span className={styles.caret} aria-label={t('chatMode.responding')} /> : null}
      {!streaming
        ? offers.map((block) => <ChatOfferCard key={block.id} tool={block} conv={conv} />)
        : null}
      {errorText ? (
        <div className={styles.turnError}>
          <span>{errorText}</span>
          {needsSignIn && onSignIn ? (
            <button type="button" className={styles.signIn} onClick={onSignIn}>
              <LogIn size={12} />
              {t('chatMode.signIn', { agent: agentName(t, conv.agent) })}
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
              message.costUsd !== undefined ? `$${message.costUsd.toFixed(2)}` : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </div>
      ) : null}
    </div>
  )
})

function canRewind(conv: ChatConversation, index: number, busy: boolean): boolean {
  const message = conv.messages[index]
  if (busy || message?.role !== 'user') return false
  if (conv.agent === 'codex') return Boolean(message.turnId)
  if (index === 0) return true
  const previous = conv.messages[index - 1]
  return previous?.role === 'assistant' && Boolean(previous.lastUuid) && Boolean(conv.sessionId)
}

export const ChatThread = memo(function ChatThread({
  elementRef,
  conv,
  live,
  onOpenSource,
  onRetry,
  onEdit,
  onRewind,
  onSignIn,
}: {
  elementRef?: MutableRefObject<HTMLElement | null>
  conv: ChatConversation
  live: ChatLive
  onOpenSource: (id: string) => void
  onRetry: () => void
  onEdit: (text: string) => void
  onRewind: (messageId: string) => void
  onSignIn?: () => void
}) {
  const t = useT()
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const pinned = useRef(true)
  const [away, setAway] = useState(false)
  const toBottom = () => {
    const element = scrollRef.current
    if (!element) return
    pinned.current = true
    setAway(false)
    element.scrollTo({ top: element.scrollHeight, behavior: 'smooth' })
  }

  useEffect(() => {
    const element = scrollRef.current
    if (element && pinned.current) element.scrollTop = element.scrollHeight
  })

  useEffect(() => {
    pinned.current = true
    setAway(false)
    const element = scrollRef.current
    if (element) element.scrollTop = element.scrollHeight
  }, [conv.id])

  return (
    <section
      ref={(element) => {
        scrollRef.current = element as HTMLDivElement | null
        if (elementRef) elementRef.current = element
      }}
      className={styles.thread}
      onScroll={(event) => {
        const element = event.currentTarget
        const distance = element.scrollHeight - element.scrollTop - element.clientHeight
        pinned.current = distance < 48
        setAway(distance > 240)
      }}
    >
      <div className={styles.col}>
        {conv.handoff ? (
          <div className={styles.handoffNote}>
            <ChatAgentIcon agent={conv.handoff.fromAgent} size={14} />
            <span>
              {t(conv.handoff.delivered ? 'chatMode.handoff.sent' : 'chatMode.handoff.pending', {
                agent: agentName(t, conv.handoff.fromAgent),
              })}
            </span>
            <button type="button" onClick={() => onOpenSource(conv.handoff?.fromId ?? '')}>
              {conv.handoff.fromTitle}
            </button>
          </div>
        ) : null}
        {conv.messages.map((message, index) =>
          message.role === 'user' ? (
            <div key={message.id} className={styles.msgUser}>
              {message.attachments && message.attachments.length > 0 ? (
                <div className={styles.userAtt}>
                  {message.attachments.map((attachment) => (
                    <AttachmentChip key={attachment.path} attachment={attachment} />
                  ))}
                </div>
              ) : null}
              <div className={styles.bubble}>
                <LinkedText text={message.text} />
              </div>
              <ChatVideoEmbeds text={message.text} />
              <span className={styles.userFoot}>
                <span className={styles.userActions}>
                  {canRewind(conv, index, live.busy) ? (
                    <button
                      type="button"
                      title={t('chatMode.rewind')}
                      aria-label={t('chatMode.rewind')}
                      onClick={() => onRewind(message.id)}
                    >
                      <Undo2 size={12} />
                    </button>
                  ) : null}
                  <CopyButton text={message.text} label={t('chatMode.copyPrompt')} />
                  <button
                    type="button"
                    title={t('chatMode.editPrompt')}
                    aria-label={t('chatMode.editPrompt')}
                    onClick={() => onEdit(message.text)}
                  >
                    <Pencil size={12} />
                  </button>
                </span>
                <span className={styles.when} title={new Date(message.at).toLocaleString()}>
                  {formatStamp(message.at)}
                </span>
              </span>
            </div>
          ) : (
            <AssistantMessage
              key={message.id}
              message={message}
              conv={conv}
              live={index === conv.messages.length - 1 ? live : IDLE_LIVE}
              isLast={index === conv.messages.length - 1}
              onRetry={index === conv.messages.length - 1 ? onRetry : undefined}
              onSignIn={message.error ? onSignIn : undefined}
            />
          ),
        )}
      </div>
      {away ? (
        <button
          type="button"
          className={styles.toBottom}
          onClick={toBottom}
          title={t('chatMode.scrollToBottom')}
          aria-label={t('chatMode.scrollToBottom')}
        >
          <ArrowDown size={14} />
          {live.busy ? <span className={styles.spin} /> : null}
        </button>
      ) : null}
    </section>
  )
})
