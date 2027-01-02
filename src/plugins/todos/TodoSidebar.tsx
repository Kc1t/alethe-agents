import { ChevronDown, ListTodo, Plus, Settings, Tag } from 'lucide-react'
import type { ReactElement } from 'react'
import { useEffect, useRef, useState } from 'react'

import { EmptyPreview, GhostLine } from '../../components/ui/EmptyPreview'
import { useT } from '../../lib/i18n'
import { isPlainCtrlOutsideTerminal } from '../../lib/keyboard/appShortcuts'
import { TODO_TITLE_MAX_LENGTH } from '../../lib/todos'
import type { TodoItem } from '../../lib/types'
import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import { GsdSyncSection } from './GsdSyncSection'
import { TODO_SETTINGS_MODAL_ID } from './manifest'
import { ProjectPicker } from './ProjectPicker'
import { useTodosStore } from './store'
import { TodoRow } from './TodoRow'
import styles from './TodoSidebar.module.css'

const GHOST_TODOS = ['72%', '54%', '64%', '40%']

function GhostTodos(): ReactElement {
  return (
    <div className={styles.ghostTodos}>
      {GHOST_TODOS.map((width) => (
        <div key={width} className={styles.ghostTodo}>
          <span className={styles.ghostCheck} />
          <GhostLine width={width} />
        </div>
      ))}
    </div>
  )
}

export function TodoSidebar() {
  const t = useT()
  const openModal = useUiStore((state) => state.openModal_)
  const todos = useTodosStore((state) => state.todos)
  const projects = useProjectsStore((state) => state.projects)
  const createTodo = useTodosStore((state) => state.createTodo)
  const renameTodo = useTodosStore((state) => state.renameTodo)
  const updateTodoTags = useTodosStore((state) => state.updateTodoTags)
  const setTodoProject = useTodosStore((state) => state.setTodoProject)
  const toggleTodo = useTodosStore((state) => state.toggleTodo)
  const deleteTodo = useTodosStore((state) => state.deleteTodo)
  const reorderTodo = useTodosStore((state) => state.reorderTodo)
  const [title, setTitle] = useState('')
  const [tagDraft, setTagDraft] = useState('')
  const [projectDraft, setProjectDraft] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editTitle, setEditTitle] = useState('')
  const [draggedId, setDraggedId] = useState<string | null>(null)
  const [dropTargetId, setDropTargetId] = useState<string | null>(null)
  const [filter, setFilter] = useState<'all' | 'active' | 'completed'>('all')
  const [composerExpanded, setComposerExpanded] = useState(false)
  const [collapsedSections, setCollapsedSections] = useState<Set<string>>(
    () => new Set(['completed']),
  )
  const addInputRef = useRef<HTMLInputElement>(null)

  const active = todos.filter((todo) => !todo.completed)
  const completed = todos.filter((todo) => todo.completed)
  const progress = todos.length > 0 ? Math.round((completed.length / todos.length) * 100) : 0
  const activeProjectSections = projects
    .map((project) => ({
      key: `project:${project.id}`,
      label: project.name,
      projectId: project.id,
      iconUrl: project.iconUrl,
      items: active.filter((todo) => todo.projectId === project.id),
    }))
    .filter((section) => section.items.length > 0)
  // A todo pointing at a deleted project belongs to no section, so it would be
  // invisible while still counting towards the progress bar.
  const knownProjectIds = new Set(projects.map((project) => project.id))
  const unassigned = active.filter(
    (todo) => !todo.projectId || !knownProjectIds.has(todo.projectId),
  )

  useEffect(() => {
    const focusComposer = (event: KeyboardEvent) => {
      if (!isPlainCtrlOutsideTerminal(event, 'n')) return
      event.preventDefault()
      setComposerExpanded(true)
      addInputRef.current?.focus()
    }
    window.addEventListener('keydown', focusComposer, true)
    return () => window.removeEventListener('keydown', focusComposer, true)
  }, [])

  const submit = () => {
    if (!createTodo(title, parseTags(tagDraft), projectDraft || undefined)) return
    setTitle('')
    setTagDraft('')
    setProjectDraft('')
    setComposerExpanded(false)
  }

  const toggleSection = (key: string) => {
    setCollapsedSections((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const startProjectTodo = (projectId = '') => {
    setProjectDraft(projectId)
    setComposerExpanded(true)
    window.requestAnimationFrame(() => addInputRef.current?.focus())
  }

  const startEditing = (todo: TodoItem) => {
    setEditingId(todo.id)
    setEditTitle(todo.title)
  }

  const finishEditing = () => {
    if (!editingId) return
    if (editTitle.trim()) renameTodo(editingId, editTitle)
    setEditingId(null)
    setEditTitle('')
  }

  const editTags = (todo: TodoItem) => {
    const value = window.prompt(t('todo.tagsPrompt'), todo.tags.join(', '))
    if (value === null) return
    updateTodoTags(todo.id, parseTags(value))
  }

  const renderSection = ({
    key,
    label,
    items,
    completedSection = false,
    projectId,
    iconUrl,
  }: {
    key: string
    label: string
    items: TodoItem[]
    completedSection?: boolean
    projectId?: string
    iconUrl?: string
  }) => {
    const collapsed = collapsedSections.has(key)
    return (
      <section key={key} className={styles.section}>
        <div className={styles.sectionHeader}>
          <button
            type="button"
            className={styles.sectionToggle}
            onClick={() => toggleSection(key)}
            aria-expanded={!collapsed}
          >
            <ChevronDown
              size={13}
              className={`${styles.sectionChevron} ${collapsed ? styles.sectionChevronClosed : ''}`}
            />
            {iconUrl ? <img src={iconUrl} alt="" className={styles.sectionIcon} /> : null}
            <span className={styles.sectionName}>{label}</span>
            <span className={styles.sectionCount}>{items.length}</span>
            <span className={styles.sectionRule} />
          </button>
          {!completedSection ? (
            <button
              type="button"
              className={styles.sectionAdd}
              onClick={() => startProjectTodo(projectId)}
              title={t('todo.add')}
              aria-label={t('todo.add')}
            >
              <Plus size={13} />
            </button>
          ) : null}
        </div>
        {!collapsed && items.length > 0 ? (
          <div className={styles.list}>
            {items.map((todo) => (
              <TodoRow
                key={todo.id}
                todo={todo}
                todos={todos}
                projects={projects}
                editingId={editingId}
                editTitle={editTitle}
                setEditingId={setEditingId}
                setEditTitle={setEditTitle}
                draggedId={draggedId}
                setDraggedId={setDraggedId}
                dropTargetId={dropTargetId}
                setDropTargetId={setDropTargetId}
                toggleTodo={toggleTodo}
                deleteTodo={deleteTodo}
                reorderTodo={reorderTodo}
                setTodoProject={setTodoProject}
                startEditing={startEditing}
                finishEditing={finishEditing}
                editTags={editTags}
              />
            ))}
          </div>
        ) : completedSection && todos.length > 0 ? (
          <p className={styles.sectionEmpty}>{t('todo.emptyCompleted')}</p>
        ) : null}
      </section>
    )
  }

  return (
    <aside className={styles.sidebar} aria-label={t('todo.title')}>
      <header className={styles.header}>
        <div className={styles.headerTop}>
          <div className={styles.heading}>
            <ListTodo size={17} />
            <span>{t('todo.title')}</span>
          </div>
          <button
            type="button"
            className={styles.headerAction}
            onClick={() => openModal(TODO_SETTINGS_MODAL_ID)}
            title={t('todo.openSettings')}
            aria-label={t('todo.openSettings')}
          >
            <Settings size={14} />
          </button>
        </div>
        <div
          className={styles.progress}
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={todos.length}
          aria-valuenow={completed.length}
        >
          <span className={styles.progressTrack}>
            <span className={styles.progressFill} style={{ width: `${progress}%` }} />
          </span>
          <span className={styles.progressCount}>
            {completed.length} / {todos.length}
          </span>
        </div>
        <div className={styles.filters} role="tablist" aria-label={t('todo.filters')}>
          <button
            type="button"
            role="tab"
            aria-selected={filter === 'all'}
            className={`${styles.filterButton} ${filter === 'all' ? styles.filterButtonActive : ''}`}
            onClick={() => setFilter('all')}
          >
            {t('todo.all')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={filter === 'active'}
            className={`${styles.filterButton} ${filter === 'active' ? styles.filterButtonActive : ''}`}
            onClick={() => setFilter('active')}
          >
            {t('todo.active')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={filter === 'completed'}
            className={`${styles.filterButton} ${filter === 'completed' ? styles.filterButtonActive : ''}`}
            onClick={() => setFilter('completed')}
          >
            {t('todo.completed')}
          </button>
        </div>
      </header>

      <form
        className={styles.addForm}
        onSubmit={(event) => {
          event.preventDefault()
          submit()
        }}
      >
        <div className={styles.composerBox}>
          <button
            type="submit"
            className={styles.composerSubmit}
            disabled={!title.trim()}
            title={t('todo.add')}
            aria-label={t('todo.add')}
          >
            <Plus size={15} />
          </button>
          <input
            ref={addInputRef}
            className={styles.composerInput}
            value={title}
            maxLength={TODO_TITLE_MAX_LENGTH}
            onFocus={() => setComposerExpanded(true)}
            onChange={(event) => setTitle(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && !title.trim()) setComposerExpanded(false)
            }}
            placeholder={t('todo.addPlaceholder')}
            aria-label={t('todo.addPlaceholder')}
          />
          <kbd className={styles.composerShortcut}>Ctrl+N</kbd>
        </div>
        {composerExpanded ? (
          <div className={styles.composerDetails}>
            <div className={styles.tagInputWrap}>
              <Tag size={13} aria-hidden="true" />
              <input
                className={`${styles.addInput} ${styles.addTagInput}`}
                value={tagDraft}
                onChange={(event) => setTagDraft(event.target.value)}
                placeholder={t('todo.tagsPlaceholder')}
                aria-label={t('todo.tagsPlaceholder')}
              />
            </div>
            <ProjectPicker
              value={projectDraft}
              projects={projects}
              noProjectLabel={t('todo.noProject')}
              ariaLabel={t('todo.linkProject')}
              onChange={setProjectDraft}
            />
          </div>
        ) : null}
      </form>

      <div className={styles.content}>
        {filter !== 'completed' ? <GsdSyncSection /> : null}
        {todos.length === 0 ? (
          <EmptyPreview
            size="compact"
            art={<GhostTodos />}
            title={t('todo.emptyTitle')}
            description={t('todo.emptyDescription')}
          />
        ) : (
          <>
            {filter !== 'completed'
              ? activeProjectSections.map((section) => renderSection(section))
              : null}
            {filter !== 'completed' && unassigned.length > 0
              ? renderSection({
                  key: 'unassigned',
                  label: t('todo.noProject'),
                  items: unassigned,
                })
              : null}
            {filter !== 'active'
              ? renderSection({
                  key: 'completed',
                  label: t('todo.completed'),
                  items: completed,
                  completedSection: true,
                })
              : null}
            {filter === 'active' && active.length === 0 ? (
              <p className={styles.filterEmpty}>{t('todo.emptyTitle')}</p>
            ) : null}
          </>
        )}
      </div>
    </aside>
  )
}
function parseTags(value: string): string[] {
  return value
    .split(/[,#\s]+/)
    .map((tag) => tag.trim())
    .filter(Boolean)
}
