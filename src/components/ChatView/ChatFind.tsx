import { ChevronDown, ChevronUp, X } from 'lucide-react'
import { type RefObject, useEffect, useMemo, useRef, useState } from 'react'

import { useT } from '../../lib/i18n'
import styles from './ChatFind.module.css'

const ALL = 'chat-find'
const CURRENT = 'chat-find-current'
const MAX_MATCHES = 500

type HighlightRegistry = {
  set: (name: string, value: unknown) => void
  delete: (name: string) => void
}
type HighlightCtor = new (...ranges: Range[]) => unknown

function registry(): { highlights: HighlightRegistry; Highlight: HighlightCtor } | null {
  const css = (globalThis as { CSS?: { highlights?: HighlightRegistry } }).CSS
  const Highlight = (globalThis as { Highlight?: HighlightCtor }).Highlight
  return css?.highlights && Highlight ? { highlights: css.highlights, Highlight } : null
}

function findRanges(root: HTMLElement, query: string): Range[] {
  const needle = query.toLocaleLowerCase()
  const ranges: Range[] = []
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (
    let node = walker.nextNode();
    node && ranges.length < MAX_MATCHES;
    node = walker.nextNode()
  ) {
    const text = node.textContent?.toLocaleLowerCase() ?? ''
    for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + needle.length)) {
      const range = document.createRange()
      range.setStart(node, at)
      range.setEnd(node, at + needle.length)
      ranges.push(range)
    }
  }
  return ranges
}

export function ChatFind({
  threadRef,
  contentKey,
  onClose,
}: {
  threadRef: RefObject<HTMLElement | null>
  contentKey: string
  onClose: () => void
}) {
  const t = useT()
  const inputRef = useRef<HTMLInputElement | null>(null)
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const [ranges, setRanges] = useState<Range[]>([])

  useEffect(() => {
    inputRef.current?.focus()
    return () => {
      registry()?.highlights.delete(ALL)
      registry()?.highlights.delete(CURRENT)
    }
  }, [])

  useEffect(() => {
    const root = threadRef.current
    setRanges(root && query.trim() ? findRanges(root, query.trim()) : [])
  }, [query, contentKey, threadRef])

  useEffect(() => setIndex(0), [query])

  const current = ranges.length > 0 ? Math.min(index, ranges.length - 1) : -1

  useEffect(() => {
    const api = registry()
    if (!api) return
    api.highlights.set(ALL, new api.Highlight(...ranges))
    if (current >= 0) {
      api.highlights.set(CURRENT, new api.Highlight(ranges[current]))
      const target = ranges[current].startContainer.parentElement
      target?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    } else {
      api.highlights.delete(CURRENT)
    }
  }, [ranges, current])

  const step = (delta: number) => {
    if (ranges.length === 0) return
    setIndex((current + delta + ranges.length) % ranges.length)
  }

  const label = useMemo(
    () =>
      query.trim()
        ? ranges.length > 0
          ? t('chatMode.find.count', { current: current + 1, total: ranges.length })
          : t('chatMode.find.none')
        : '',
    [query, ranges.length, current, t],
  )

  return (
    <div className={styles.bar} role="search">
      <input
        ref={inputRef}
        value={query}
        placeholder={t('chatMode.find.placeholder')}
        aria-label={t('chatMode.find.placeholder')}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            step(event.shiftKey ? -1 : 1)
          } else if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            onClose()
          }
        }}
      />
      <span className={styles.count} aria-live="polite">
        {label}
      </span>
      <button
        type="button"
        onClick={() => step(-1)}
        disabled={ranges.length === 0}
        title={t('chatMode.find.previous')}
        aria-label={t('chatMode.find.previous')}
      >
        <ChevronUp size={14} />
      </button>
      <button
        type="button"
        onClick={() => step(1)}
        disabled={ranges.length === 0}
        title={t('chatMode.find.next')}
        aria-label={t('chatMode.find.next')}
      >
        <ChevronDown size={14} />
      </button>
      <button
        type="button"
        onClick={onClose}
        title={t('common.close')}
        aria-label={t('common.close')}
      >
        <X size={14} />
      </button>
    </div>
  )
}
