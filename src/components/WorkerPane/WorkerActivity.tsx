import {
  ArrowDown,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  CircleX,
  FileCode2,
  Info,
  ListChecks,
  LoaderCircle,
  TriangleAlert,
  Wrench,
} from 'lucide-react'
import {
  memo,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'

import type { TFunction } from '../../lib/i18n'
import { basename } from '../../lib/platform/paths'
import type { OrchestratorActivityItem } from '../../lib/tauri'
import { MarkdownRenderer } from '../MarkdownPane/MarkdownRenderer'
import styles from './WorkerActivity.module.css'

const MAX_RENDERED_ITEMS = 400
const PINNED_SLACK_PX = 24

function splitPath(path: string): { dir: string; name: string } {
  const name = basename(path)
  if (!name || !path.endsWith(name)) return { dir: '', name: path }
  return { dir: path.slice(0, path.length - name.length), name }
}

type RowProps = { item: OrchestratorActivityItem; dark: boolean; t: TFunction }

function CommandRow({ item, t }: Omit<RowProps, 'dark'>) {
  const [open, setOpen] = useState(false)
  const state = item.state ?? null
  const output = item.detail?.trimEnd() ?? ''
  const stateLabel =
    state === 'running'
      ? t('workerPane.commandRunning')
      : state === 'failed'
        ? t('workerPane.commandFailed')
        : state === 'done'
          ? t('workerPane.commandDone')
          : undefined
  const exitCode = item.exitCode ?? null
  return (
    <div className={styles.row} data-kind="command" data-state={state ?? undefined}>
      <span className={styles.icon} title={stateLabel} aria-label={stateLabel}>
        {state === 'running' ? (
          <LoaderCircle size={12} className={styles.spin} />
        ) : state === 'failed' ? (
          <CircleX size={12} />
        ) : (
          <Check size={12} />
        )}
      </span>
      <div className={styles.command}>
        <button
          type="button"
          className={styles.commandHead}
          disabled={!output}
          aria-expanded={output ? open : undefined}
          title={output ? t(open ? 'workerPane.hideOutput' : 'workerPane.showOutput') : item.text}
          onClick={() => setOpen((value) => !value)}
        >
          <span className={styles.prompt} aria-hidden>
            $
          </span>
          <code className={styles.commandText}>{item.text}</code>
          {exitCode !== null && (
            <span className={styles.exit} data-failed={exitCode !== 0 ? 'true' : undefined}>
              {t('workerPane.exitCode', { code: exitCode })}
            </span>
          )}
          {output ? (
            <span className={styles.chevron} aria-hidden>
              {open ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
            </span>
          ) : null}
        </button>
        {open && output ? <pre className={styles.output}>{output}</pre> : null}
      </div>
    </div>
  )
}

const ActivityRow = memo(function ActivityRow({ item, dark, t }: RowProps) {
  if (item.kind === 'command') return <CommandRow item={item} t={t} />
  if (item.kind === 'message') {
    return (
      <div className={styles.row} data-kind="message">
        <span className={styles.icon} aria-hidden />
        <div className={styles.message}>
          <MarkdownRenderer content={item.text} dark={dark} />
        </div>
      </div>
    )
  }
  if (item.kind === 'file') {
    const { dir, name } = splitPath(item.text)
    return (
      <div className={styles.row} data-kind="file">
        <span className={styles.icon} aria-hidden>
          <FileCode2 size={12} />
        </span>
        <div className={styles.line}>
          <span className={styles.path} title={item.text}>
            {dir ? <span className={styles.pathDir}>{dir}</span> : null}
            <span className={styles.pathName}>{name}</span>
          </span>
          {item.detail ? <span className={styles.tag}>{item.detail}</span> : null}
        </div>
      </div>
    )
  }
  const icon =
    item.kind === 'reasoning' ? (
      <Brain size={12} />
    ) : item.kind === 'tool' ? (
      <Wrench size={12} />
    ) : item.kind === 'plan' ? (
      <ListChecks size={12} />
    ) : item.kind === 'error' ? (
      <TriangleAlert size={12} />
    ) : (
      <Info size={12} />
    )
  return (
    <div
      className={styles.row}
      data-kind={item.kind}
      data-state={item.state ?? undefined}
      title={item.kind === 'reasoning' ? t('workerPane.reasoningTitle') : undefined}
    >
      <span className={styles.icon} aria-hidden>
        {icon}
      </span>
      <div className={styles.text}>
        <p className={styles.body}>{item.text}</p>
        {item.detail ? <p className={styles.detail}>{item.detail}</p> : null}
      </div>
    </div>
  )
})

type ActivityFeedProps = {
  items: OrchestratorActivityItem[]
  dark: boolean
  t: TFunction
  lead?: ReactNode
  empty: ReactNode
}

export function ActivityFeed({ items, dark, t, lead, empty }: ActivityFeedProps) {
  const scroller = useRef<HTMLDivElement | null>(null)
  const content = useRef<HTMLDivElement | null>(null)
  const pinned = useRef(true)
  const [behind, setBehind] = useState(false)
  const hidden = Math.max(0, items.length - MAX_RENDERED_ITEMS)
  const shown = hidden > 0 ? items.slice(hidden) : items

  const toBottom = useCallback(() => {
    const element = scroller.current
    if (element) element.scrollTop = element.scrollHeight
  }, [])

  useLayoutEffect(() => {
    if (pinned.current) toBottom()
    else if (items.length > 0) setBehind(true)
  }, [items, toBottom])

  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => {
      if (pinned.current) toBottom()
    })
    if (content.current) observer.observe(content.current)
    if (scroller.current) observer.observe(scroller.current)
    return () => observer.disconnect()
  }, [toBottom])

  const onScroll = () => {
    const element = scroller.current
    if (!element) return
    const atBottom =
      element.scrollHeight - element.scrollTop - element.clientHeight <= PINNED_SLACK_PX
    pinned.current = atBottom
    if (atBottom) setBehind(false)
  }

  const jump = () => {
    pinned.current = true
    setBehind(false)
    const element = scroller.current
    if (!element) return
    if (typeof element.scrollTo === 'function') {
      element.scrollTo({ top: element.scrollHeight, behavior: 'smooth' })
    } else {
      element.scrollTop = element.scrollHeight
    }
  }

  return (
    <div className={styles.frame}>
      <div ref={scroller} className={styles.scroller} onScroll={onScroll}>
        <div ref={content} className={styles.content}>
          {lead}
          {hidden > 0 ? (
            <p className={styles.hidden}>{t('workerPane.earlierHidden', { count: hidden })}</p>
          ) : null}
          {shown.length === 0
            ? empty
            : shown.map((item) => <ActivityRow key={item.id} item={item} dark={dark} t={t} />)}
        </div>
      </div>
      {behind ? (
        <button type="button" className={styles.jump} onClick={jump}>
          <ArrowDown size={11} aria-hidden />
          {t('workerPane.jumpToLatest')}
        </button>
      ) : null}
    </div>
  )
}
