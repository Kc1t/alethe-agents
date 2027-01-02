import { ChevronRight } from 'lucide-react'
import { useState } from 'react'

import { diffStats } from '../../lib/chat/chatDiff'
import { type MessageKey, useT } from '../../lib/i18n'
import { ChatSpinner } from './ChatSpinner'
import styles from './ChatThread.module.css'
import {
  formatSeconds,
  mcpTool,
  toolArgument,
  toolClock,
  toolDiffs,
  toolIcon,
  toolLabel,
} from './chatThreadTools'
import { groupPreview, type ToolFamily, type ToolGroupItem } from './toolGroups'
import { ThinkingStep, ToolStep } from './ToolSteps'

const FAMILY_LABELS: Record<Exclude<ToolFamily, 'other'>, MessageKey> = {
  read: 'chatMode.group.read',
  search: 'chatMode.group.search',
  edit: 'chatMode.group.edit',
  command: 'chatMode.group.command',
  web: 'chatMode.group.web',
}

export function ToolGroup({ group, cwd, now }: { group: ToolGroupItem; cwd: string; now: number }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const { family, tools, blocks } = group
  const count = tools.length
  const name = tools[0].name
  const Icon = toolIcon(name)
  const running = tools.filter((tool) => tool.endedAt === undefined).pop()
  const failed = tools.filter((tool) => tool.isError).length
  const { added, removed } = diffStats(
    family === 'edit'
      ? tools.filter((tool) => !tool.isError).flatMap((tool) => toolDiffs(tool) ?? [])
      : [],
  )
  return (
    <>
      <button
        type="button"
        className={styles.step}
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
      >
        <Icon size={14} />
        <span className={`${styles.stepKey} ${styles.groupKey}`}>
          {family === 'other'
            ? `${mcpTool(name)?.server ?? toolLabel(name)} ×${count}`
            : t(FAMILY_LABELS[family], { count })}
        </span>
        <span className={styles.stepArg}>
          {running ? toolArgument(running, cwd) : groupPreview(tools, cwd)}
        </span>
        <span className={`${styles.stepRight} ${styles.groupRight}`}>
          {failed > 0 ? (
            <span className={styles.groupFailed}>
              {t('chatMode.group.failed', { count: failed })}
            </span>
          ) : null}
          {added + removed > 0 ? (
            <span>
              +{added} −{removed}
            </span>
          ) : null}
          {running ? (
            <>
              {formatSeconds(now - running.startedAt)}
              <ChatSpinner />
            </>
          ) : null}
          <ChevronRight size={12} className={open ? styles.chevOpen : undefined} />
        </span>
      </button>
      {open ? (
        <div className={styles.groupBody}>
          {blocks.map((block, index) =>
            block.kind === 'tool' ? (
              <ToolStep key={block.id} tool={block} cwd={cwd} now={toolClock(block, now)} />
            ) : (
              <ThinkingStep key={`thought-${index}`} block={block} />
            ),
          )}
        </div>
      ) : null}
    </>
  )
}
