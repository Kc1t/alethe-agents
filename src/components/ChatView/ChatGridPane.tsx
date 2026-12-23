import { useDraggable, useDroppable } from '@dnd-kit/core'
import { GripVertical } from 'lucide-react'
import { useEffect } from 'react'
import { useShallow } from 'zustand/react/shallow'

import { useT } from '../../lib/i18n'
import type { PaneProps } from '../../lib/plugins'
import { useChatStore } from '../../stores/chatStore'
import { conversationById } from '../../stores/chatStore.records'
import { useProjectsStore } from '../../stores/projectsStore'
import styles from './ChatGridPane.module.css'
import { ChatPane } from './ChatPane'
import { useVisibleProjects } from './useVisibleProjects'

export function ChatGridPane({ projectId, terminal, paneDragEnabled = true }: PaneProps) {
  const t = useT()
  const draggable = useDraggable({ id: `pane:${terminal.id}`, disabled: !paneDragEnabled })
  const droppable = useDroppable({ id: `pane:${terminal.id}`, disabled: !paneDragEnabled })
  const setRefs = (node: HTMLDivElement | null) => {
    draggable.setNodeRef(node)
    droppable.setNodeRef(node)
  }
  const projects = useVisibleProjects()
  const saved = terminal.chatConversationId ?? null
  const { loaded, bound, savedExists, load, bindGridPane, createConversation, draftAgent } =
    useChatStore(
      useShallow((s) => ({
        loaded: s.loaded,
        bound: s.gridPanes[terminal.id] ?? null,
        savedExists: conversationById(s.conversations, saved) !== null,
        load: s.load,
        bindGridPane: s.bindGridPane,
        createConversation: s.createConversation,
        draftAgent: s.draftAgent,
      })),
    )
  const setChatPaneConversation = useProjectsStore((s) => s.setChatPaneConversation)

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    if (!loaded || bound) return
    if (saved && savedExists) {
      bindGridPane(terminal.id, saved)
      return
    }
    const id = createConversation({
      agent: draftAgent,
      cwd: terminal.cwd,
      projectId,
    })
    bindGridPane(terminal.id, id)
  }, [
    loaded,
    bound,
    saved,
    savedExists,
    terminal.id,
    terminal.cwd,
    projectId,
    draftAgent,
    bindGridPane,
    createConversation,
  ])

  useEffect(() => {
    if (bound && bound !== saved) setChatPaneConversation(projectId, terminal.id, bound)
  }, [bound, saved, projectId, terminal.id, setChatPaneConversation])

  useEffect(() => () => bindGridPane(terminal.id, null), [terminal.id, bindGridPane])

  if (!bound) return null
  const dragHandle = paneDragEnabled ? (
    <button
      type="button"
      className={styles.gripBtn}
      {...draggable.attributes}
      {...draggable.listeners}
      title={t('ui.terminal.dragToReorder')}
      aria-label={t('ui.terminal.dragToReorder')}
    >
      <GripVertical size={12} />
    </button>
  ) : null
  return (
    <div
      ref={setRefs}
      className={`${styles.gridPane} ${draggable.isDragging ? styles.gridPaneDragging : ''} ${droppable.isOver && !draggable.isDragging ? styles.gridPaneDrop : ''}`}
    >
      <ChatPane pane={terminal.id} projects={projects} embedded dragHandle={dragHandle} />
    </div>
  )
}
