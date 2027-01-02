import { ArrowLeft, ClipboardCopy, FileText, PanelRightClose, RefreshCw, X } from 'lucide-react'
import type { ReactElement } from 'react'
import {
  type DragEvent,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'

import { useWebviewDragDrop } from '../../hooks/useWebviewDragDrop'
import { isDragOver } from '../../lib/events/webviewDragDrop'
import { useT } from '../../lib/i18n'
import { hasFileDragPayload, readFileDragPayload } from '../../lib/platform/fileDrag'
import { basename } from '../../lib/platform/paths'
import { isMarkdownPath } from '../../lib/sidebar/markdownSidebarHistory'
import { listProjectPlans, readTextFile, writeClipboardText } from '../../lib/tauri'
import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import { EmptyPreview, GhostLine } from '../ui/EmptyPreview'
import styles from './RightSidebar.module.css'

const MarkdownRenderer = lazy(() =>
  import('../MarkdownPane/MarkdownRenderer').then((m) => ({ default: m.MarkdownRenderer })),
)

const markdownScrollPositions = new Map<string, number>()

/** The markdown reader of the right sidebar: project READMEs and opened files, as tabs. */
const GHOST_MARKDOWN_LINES = ['92%', '84%', '64%']

function GhostMarkdown(): ReactElement {
  return (
    <div className={styles.ghostMarkdown}>
      <div className={styles.ghostMarkdownHeading}>
        <FileText size={14} />
        <GhostLine width="46%" />
      </div>
      {GHOST_MARKDOWN_LINES.map((width) => (
        <GhostLine key={width} width={width} />
      ))}
      <GhostLine width="38%" />
      <GhostLine width="88%" />
    </div>
  )
}

export function MarkdownSidebarViewer() {
  const t = useT()
  const markdown = useUiStore((state) => state.rightSidebarMarkdown)
  const markdownTabs = useUiStore((state) => state.rightSidebarMarkdownTabs)
  const openMarkdownSidebar = useUiStore((state) => state.openMarkdownSidebar)
  const closeMarkdownSidebarTab = useUiStore((state) => state.closeMarkdownSidebarTab)
  const showTodoSidebar = useUiStore((state) => state.showTodoSidebar)
  const pushToast = useUiStore((state) => state.pushToast)
  const activeProjectId = useProjectsStore((state) => state.activeProjectId)
  const projects = useProjectsStore((state) => state.projects)
  const setPreferences = useProjectsStore((state) => state.setPreferences)
  const dark = useProjectsStore(
    (state) => state.preferences.uiTheme !== 'light' && state.preferences.uiTheme !== 'min-light',
  )
  const [content, setContent] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [dropActive, setDropActive] = useState(false)
  const [selectedPath, setSelectedPath] = useState(markdown?.path ?? '')
  const panelRef = useRef<HTMLElement | null>(null)
  const nativeDragHasMarkdownRef = useRef(false)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const markdownRef = useRef<HTMLDivElement | null>(null)
  const [plans, setPlans] = useState<Array<{ path: string; title: string }>>([])
  const markdownLoadRequestRef = useRef(0)

  useEffect(() => {
    const project = projects.find((item) => item.id === activeProjectId)
    const projectPath = project?.defaultCwd
    if (!projectPath || !project?.id) {
      setPlans([])
      return
    }
    let cancelled = false
    listProjectPlans(projectPath, project.id)
      .then((items) => {
        if (!cancelled) {
          setPlans(items.map((p) => ({ path: p.filePath, title: p.title })))
        }
      })
      .catch(() => {
        if (!cancelled) setPlans([])
      })
    return () => {
      cancelled = true
    }
  }, [activeProjectId, projects])

  const readmeTabs = useMemo(() => {
    const project = projects.find((item) => item.id === activeProjectId)
    const projectTabs = (project?.terminals ?? [])
      .filter((terminal) => terminal.kind === 'markdown' && terminal.filePath)
      .map((terminal) => ({ path: terminal.filePath!, title: terminal.name }))
    const merged = new Map<string, { path: string; title: string; closable: boolean }>()
    for (const plan of plans) merged.set(plan.path, { ...plan, closable: false })
    for (const tab of projectTabs) merged.set(tab.path, { ...tab, closable: false })
    for (const tab of markdownTabs) merged.set(tab.path, { ...tab, closable: true })
    return [...merged.values()]
  }, [activeProjectId, markdownTabs, plans, projects])
  const selected =
    readmeTabs.find((tab) => tab.path === selectedPath) ??
    (markdown ? { path: markdown.path, title: markdown.title } : null)

  const load = useCallback(
    async (path = selected?.path) => {
      const requestId = ++markdownLoadRequestRef.current
      if (!path) {
        setContent(null)
        setError(null)
        return
      }
      try {
        const nextContent = await readTextFile(path)
        if (requestId !== markdownLoadRequestRef.current) return
        setContent(nextContent)
        setError(null)
      } catch (err) {
        if (requestId !== markdownLoadRequestRef.current) return
        setError(String(err))
        setContent(null)
      }
    },
    [selected?.path],
  )

  useEffect(() => {
    setContent(null)
    setError(null)
    void load()
  }, [load])

  useEffect(() => {
    if (!selected?.path || content === null) return
    const frame = window.requestAnimationFrame(() => {
      if (scrollRef.current)
        scrollRef.current.scrollTop = markdownScrollPositions.get(selected.path) ?? 0
    })
    return () => window.cancelAnimationFrame(frame)
  }, [content, selected?.path])

  useEffect(() => {
    if (markdown?.path) setSelectedPath(markdown.path)
  }, [markdown?.path])

  const openDroppedMarkdownPaths = useCallback(
    (paths: string[]) => {
      for (const path of paths.filter(isMarkdownPath)) {
        openMarkdownSidebar(path, basename(path) || path)
      }
    },
    [openMarkdownSidebar],
  )

  useWebviewDragDrop((event) => {
    const payload = event.payload
    if (payload.type === 'enter') {
      nativeDragHasMarkdownRef.current = payload.paths.some(isMarkdownPath)
      setDropActive(nativeDragHasMarkdownRef.current && isDragOver(event, panelRef.current))
    } else if (payload.type === 'over') {
      setDropActive(nativeDragHasMarkdownRef.current && isDragOver(event, panelRef.current))
    } else if (payload.type === 'leave') {
      nativeDragHasMarkdownRef.current = false
      setDropActive(false)
    } else {
      const overViewer = isDragOver(event, panelRef.current)
      nativeDragHasMarkdownRef.current = false
      setDropActive(false)
      if (overViewer) openDroppedMarkdownPaths(payload.paths)
    }
  })

  const onInternalDragOver = (event: DragEvent<HTMLElement>) => {
    if (!hasFileDragPayload(event.dataTransfer)) return
    event.preventDefault()
    event.stopPropagation()
    event.dataTransfer.dropEffect = 'copy'
    setDropActive(true)
  }

  const onInternalDragLeave = (event: DragEvent<HTMLElement>) => {
    if (event.relatedTarget && event.currentTarget.contains(event.relatedTarget as Node)) return
    setDropActive(false)
  }

  const onInternalDrop = (event: DragEvent<HTMLElement>) => {
    const payload = readFileDragPayload(event.dataTransfer)
    if (!payload) return
    event.preventDefault()
    event.stopPropagation()
    setDropActive(false)
    openDroppedMarkdownPaths([payload.path])
  }

  const copyMarkdown = async () => {
    if (content === null) return
    try {
      await writeClipboardText(content)
      setCopied(true)
      pushToast({ title: t('ui.markdown.copied'), body: '' })
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      setCopied(false)
    }
  }

  if (!markdown && !selected) {
    if (plans.length > 0) {
      return (
        <section
          ref={panelRef}
          className={`${styles.emptyMarkdown} ${dropActive ? styles.markdownDropActive : ''}`}
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'stretch',
            padding: '12px',
            gap: '8px',
            overflowY: 'auto',
          }}
          onDragEnter={onInternalDragOver}
          onDragOver={onInternalDragOver}
          onDragLeave={onInternalDragLeave}
          onDrop={onInternalDrop}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              paddingBottom: '6px',
              borderBottom: '1px solid var(--border)',
              fontSize: '11px',
              fontWeight: 600,
              color: 'var(--fg-muted)',
              textTransform: 'uppercase',
              letterSpacing: '0.04em',
            }}
          >
            <FileText size={13} />
            <span>{t('plans.title')}</span>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            {plans.map((p) => (
              <button
                key={p.path}
                type="button"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  padding: '8px 10px',
                  background: 'var(--bg-subtle, rgba(255,255,255,0.02))',
                  border: '1px solid var(--border)',
                  borderRadius: '6px',
                  color: 'var(--fg)',
                  cursor: 'pointer',
                  textAlign: 'left',
                  fontSize: '12px',
                }}
                onClick={() => openMarkdownSidebar(p.path, p.title)}
              >
                <FileText size={13} style={{ color: 'var(--accent)', flexShrink: 0 }} />
                <span
                  style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                >
                  {p.title}
                </span>
              </button>
            ))}
          </div>
          {dropActive ? (
            <div className={styles.markdownDropOverlay}>{t('rightSidebar.dropMarkdown')}</div>
          ) : null}
        </section>
      )
    }

    return (
      <section
        ref={panelRef}
        className={`${styles.markdownEmptyState} ${dropActive ? styles.markdownDropActive : ''}`}
        onDragEnter={onInternalDragOver}
        onDragOver={onInternalDragOver}
        onDragLeave={onInternalDragLeave}
        onDrop={onInternalDrop}
      >
        <EmptyPreview
          size="compact"
          art={<GhostMarkdown />}
          title={t('rightSidebar.markdownEmptyTitle')}
          description={t('rightSidebar.markdownEmptyDesc')}
        />
        {dropActive ? (
          <div className={styles.markdownDropOverlay}>{t('rightSidebar.dropMarkdown')}</div>
        ) : null}
      </section>
    )
  }

  return (
    <section
      ref={panelRef}
      className={`${styles.markdownPanel} ${dropActive ? styles.markdownDropActive : ''}`}
      aria-label={t('rightSidebar.markdownViewer')}
      onDragEnter={onInternalDragOver}
      onDragOver={onInternalDragOver}
      onDragLeave={onInternalDragLeave}
      onDrop={onInternalDrop}
    >
      {dropActive ? (
        <div className={styles.markdownDropOverlay}>{t('rightSidebar.dropMarkdown')}</div>
      ) : null}
      <header className={styles.header}>
        <div className={styles.heading}>
          <FileText size={15} />
          <span title={selected?.title ?? markdown?.title ?? ''}>
            {selected?.title ?? markdown?.title ?? ''}
          </span>
        </div>
        <div className={styles.headerActions}>
          <button
            type="button"
            className={styles.headerAction}
            onClick={() => void load()}
            title={t('ui.markdown.refresh')}
            aria-label={t('ui.markdown.refresh')}
          >
            <RefreshCw size={15} />
          </button>
          <button
            type="button"
            className={styles.headerAction}
            onClick={() => void copyMarkdown()}
            disabled={content === null}
            title={copied ? t('ui.markdown.copied') : t('ui.markdown.copySource')}
            aria-label={copied ? t('ui.markdown.copied') : t('ui.markdown.copySource')}
          >
            <ClipboardCopy size={15} />
          </button>
          <button
            type="button"
            className={`${styles.headerAction} ${styles.cleanRedundantAction}`}
            onClick={showTodoSidebar}
            title={t('rightSidebar.backToTodo')}
            aria-label={t('rightSidebar.backToTodo')}
          >
            <ArrowLeft size={15} />
          </button>
          <button
            type="button"
            className={`${styles.headerAction} ${styles.cleanRedundantAction}`}
            onClick={() => setPreferences({ rightSidebarVisible: false })}
            title={t('todo.closeSidebar')}
            aria-label={t('todo.closeSidebar')}
          >
            <PanelRightClose size={15} />
          </button>
        </div>
      </header>
      {readmeTabs.length > 1 ? (
        <div
          className={styles.readmeTabs}
          role="tablist"
          aria-label={t('rightSidebar.markdownTabs')}
        >
          {readmeTabs.map((tab) => (
            <div
              key={tab.path}
              role="tab"
              aria-selected={selected?.path === tab.path}
              className={`${styles.readmeTab} ${selected?.path === tab.path ? styles.readmeTabActive : ''}`}
              title={tab.path}
            >
              <button
                type="button"
                className={styles.readmeTabSelect}
                onClick={() => {
                  setSelectedPath(tab.path)
                  openMarkdownSidebar(tab.path, tab.title)
                }}
              >
                <FileText size={11} />
                <span>{tab.title}</span>
              </button>
              {tab.closable ? (
                <button
                  type="button"
                  className={styles.readmeTabClose}
                  onClick={() => closeMarkdownSidebarTab(tab.path)}
                  title={t('rightSidebar.closeMarkdownTab')}
                  aria-label={t('rightSidebar.closeMarkdownTab')}
                >
                  <X size={10} />
                </button>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
      <div className={styles.path} title={selected?.path ?? markdown?.path ?? ''}>
        {selected?.path ?? markdown?.path ?? ''}
      </div>
      <div className={styles.contentLayout}>
        <div
          ref={scrollRef}
          className={styles.content}
          onScroll={(event) => {
            if (selected?.path)
              markdownScrollPositions.set(selected.path, event.currentTarget.scrollTop)
          }}
        >
          {error ? (
            <div className={styles.empty}>
              <FileText size={20} />
              <strong>{t('rightSidebar.markdownError')}</strong>
              <span>{error}</span>
            </div>
          ) : content === null ? (
            <div className={styles.empty}>
              <span>{t('ui.markdown.loading')}</span>
            </div>
          ) : (
            <div ref={markdownRef} className={styles.commentableMarkdown}>
              <Suspense fallback={<span>{t('ui.markdown.loading')}</span>}>
                <MarkdownRenderer content={content} dark={dark} />
              </Suspense>
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
