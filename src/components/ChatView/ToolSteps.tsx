import { Brain, ChevronRight, CodeXml, ExternalLink, ListChecks, X } from 'lucide-react'
import { useState } from 'react'

import { useT } from '../../lib/i18n'
import type { ChatPlanBlock, ChatThinkingBlock, ChatToolBlock } from '../../lib/types'
import { ChatDiff } from './ChatDiff'
import { ChatMarkdown } from './ChatMarkdown'
import { ChatImage } from './ChatMedia'
import { openChatFile, openFileInVscode, relativePath, useChatFileHost } from './chatPaths'
import { ChatSpinner } from './ChatSpinner'
import styles from './ChatThread.module.css'
import {
  AGENT_TOOLS,
  formatSeconds,
  toolArgument,
  toolDiffs,
  toolIcon,
  toolImage,
  toolLabel,
  toolPath,
  toolSummary,
} from './chatThreadTools'

function ToolDetail({ tool, cwd, now }: { tool: ChatToolBlock; cwd: string; now: number }) {
  const t = useT()
  const host = useChatFileHost()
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
        <div className={styles.openLinks}>
          <button
            type="button"
            className={styles.openLink}
            onClick={(event) => openChatFile(path, cwd, host, event)}
            title={t('chatMode.tool.openInAppHint')}
          >
            <ExternalLink size={11} />
            {t('chatMode.tool.openInApp')}
          </button>
          <button
            type="button"
            className={styles.openLink}
            onClick={() => openFileInVscode(path, cwd)}
          >
            <CodeXml size={11} />
            {t('ui.terminal.openInVscode')}
          </button>
        </div>
      ) : null}
      {showResult ? <div className={styles.stepOut}>{tool.result}</div> : null}
    </div>
  )
}

export function ToolStep({ tool, cwd, now }: { tool: ChatToolBlock; cwd: string; now: number }) {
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
              <ChatSpinner />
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

export function PlanStep({ block }: { block: ChatPlanBlock }) {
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

export function ThinkingStep({ block }: { block: ChatThinkingBlock }) {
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
