import { Check, ExternalLink, GripVertical, Pencil, Tag, Trash2, X } from 'lucide-react'

import { useT } from '../../lib/i18n'
import { TODO_TITLE_MAX_LENGTH } from '../../lib/todos'
import type { Project, TodoItem } from '../../lib/types'
import { ProjectPicker } from './ProjectPicker'
import styles from './TodoRow.module.css'

export function TodoRow({
  todo,
  todos,
  projects,
  editingId,
  editTitle,
  setEditingId,
  setEditTitle,
  draggedId,
  setDraggedId,
  dropTargetId,
  setDropTargetId,
  toggleTodo,
  deleteTodo,
  reorderTodo,
  setTodoProject,
  startEditing,
  finishEditing,
  editTags,
}: {
  todo: TodoItem
  todos: TodoItem[]
  projects: Project[]
  editingId: string | null
  editTitle: string
  setEditingId: (id: string | null) => void
  setEditTitle: (title: string) => void
  draggedId: string | null
  setDraggedId: (id: string | null) => void
  dropTargetId: string | null
  setDropTargetId: (id: string | null) => void
  toggleTodo: (id: string) => void
  deleteTodo: (id: string) => void
  reorderTodo: (draggedId: string, targetId: string) => void
  setTodoProject: (id: string, projectId: string | null) => void
  startEditing: (todo: TodoItem) => void
  finishEditing: () => void
  editTags: (todo: TodoItem) => void
}) {
  const t = useT()
  const editing = editingId === todo.id
  return (
    <div
      className={[
        styles.todoRow,
        todo.completed ? styles.todoRowCompleted : '',
        draggedId === todo.id ? styles.todoRowDragging : '',
        dropTargetId === todo.id && draggedId !== todo.id ? styles.todoRowDropTarget : '',
      ]
        .filter(Boolean)
        .join(' ')}
      draggable={!editing}
      onDragStart={(event) => {
        setDraggedId(todo.id)
        setDropTargetId(null)
        event.dataTransfer.effectAllowed = 'move'
        event.dataTransfer.setData('text/plain', todo.id)
      }}
      onDragEnd={() => {
        setDraggedId(null)
        setDropTargetId(null)
      }}
      onDragOver={(event) => {
        if (!draggedId) return
        const dragged = todos.find((item) => item.id === draggedId)
        if (dragged?.completed !== todo.completed) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'move'
        setDropTargetId(todo.id)
      }}
      onDragLeave={() => {
        if (dropTargetId === todo.id) setDropTargetId(null)
      }}
      onDrop={(event) => {
        event.preventDefault()
        if (draggedId) reorderTodo(draggedId, todo.id)
        setDraggedId(null)
        setDropTargetId(null)
      }}
    >
      <button
        type="button"
        className={styles.dragHandle}
        title={t('todo.drag')}
        aria-label={t('todo.drag')}
        tabIndex={-1}
      >
        <GripVertical size={13} />
      </button>
      <button
        type="button"
        className={styles.checkButton}
        onClick={() => toggleTodo(todo.id)}
        title={todo.completed ? t('todo.reopen') : t('todo.complete')}
        aria-label={todo.completed ? t('todo.reopen') : t('todo.complete')}
      >
        {todo.completed ? <Check size={12} /> : null}
      </button>

      {editing ? (
        <input
          autoFocus
          className={styles.editInput}
          value={editTitle}
          maxLength={TODO_TITLE_MAX_LENGTH}
          onChange={(event) => setEditTitle(event.target.value)}
          onBlur={() => {
            setEditingId(null)
            setEditTitle('')
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') finishEditing()
            if (event.key === 'Escape') {
              setEditingId(null)
              setEditTitle('')
            }
          }}
          aria-label={t('todo.edit')}
        />
      ) : (
        <div className={styles.todoTitle}>
          <button
            type="button"
            className={styles.titleButton}
            onClick={() => startEditing(todo)}
            title={todo.title}
          >
            <span className={styles.todoTitleText}>{todo.title}</span>
          </button>
          {todo.tags.length > 0 ? (
            <span className={styles.tags}>
              {todo.tags.map((tag) => (
                <span key={tag} className={styles.tag}>
                  #{tag}
                </span>
              ))}
            </span>
          ) : null}
          {todo.prUrl ? (
            <a
              href={todo.prUrl}
              target="_blank"
              rel="noreferrer"
              className={styles.prBadge}
              title={t('todo.openPr', { number: todo.prNumber ?? 0 })}
              aria-label={t('todo.openPr', { number: todo.prNumber ?? 0 })}
            >
              <ExternalLink size={11} />
            </a>
          ) : null}
          <ProjectPicker
            value={todo.projectId ?? ''}
            projects={projects}
            noProjectLabel={t('todo.noProject')}
            ariaLabel={t('todo.linkProject')}
            compact
            onChange={(projectId) => setTodoProject(todo.id, projectId || null)}
          />
        </div>
      )}

      <div className={styles.rowActions}>
        {editing ? (
          <>
            <button
              type="button"
              className={styles.rowAction}
              onClick={() => editTags(todo)}
              title={t('todo.editTags')}
              aria-label={t('todo.editTags')}
            >
              <Tag size={12} />
            </button>
            <button
              type="button"
              className={styles.rowAction}
              onMouseDown={(event) => event.preventDefault()}
              onClick={finishEditing}
              title={t('todo.saveEdit')}
              aria-label={t('todo.saveEdit')}
            >
              <Check size={13} />
            </button>
            <button
              type="button"
              className={styles.rowAction}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                setEditingId(null)
                setEditTitle('')
              }}
              title={t('common.cancel')}
              aria-label={t('common.cancel')}
            >
              <X size={13} />
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className={styles.rowAction}
              onClick={() => startEditing(todo)}
              title={t('todo.edit')}
              aria-label={t('todo.edit')}
            >
              <Pencil size={12} />
            </button>
            <button
              type="button"
              className={`${styles.rowAction} ${styles.deleteAction}`}
              onClick={() => deleteTodo(todo.id)}
              title={t('todo.delete')}
              aria-label={t('todo.delete')}
            >
              <Trash2 size={12} />
            </button>
          </>
        )}
      </div>
    </div>
  )
}
