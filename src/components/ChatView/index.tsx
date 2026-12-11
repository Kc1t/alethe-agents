import { Fragment, useEffect, useRef, useState } from 'react'
import { Group, Panel, Separator } from 'react-resizable-panels'
import { useShallow } from 'zustand/react/shallow'

import { useChatStore } from '../../stores/chatStore'
import { useProjectsStore } from '../../stores/projectsStore'
import { ChatPane } from './ChatPane'
import styles from './ChatView.module.css'
import { useVisibleProjects } from './useVisibleProjects'

const SIDE_BY_SIDE_MIN = 340

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T | null>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const element = ref.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  return [ref, width] as const
}

export function ChatView() {
  const { paneCount, draftTarget, load, setDraftTarget } = useChatStore(
    useShallow((s) => ({
      paneCount: s.panes.length,
      draftTarget: s.draftTarget,
      load: s.load,
      setDraftTarget: s.setDraftTarget,
    })),
  )
  const projects = useVisibleProjects()
  const activeProjectId = useProjectsStore((s) => s.activeProjectId)
  const [viewRef, width] = useWidth<HTMLDivElement>()
  const stacked = paneCount > 1 && width > 0 && width < paneCount * SIDE_BY_SIDE_MIN
  const orientation = stacked ? 'vertical' : 'horizontal'

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    if (draftTarget) return
    const project = projects.find((item) => item.id === activeProjectId) ?? projects[0]
    setDraftTarget(project ? { cwd: project.path, projectId: project.id } : { scratch: true })
  }, [activeProjectId, draftTarget, projects, setDraftTarget])

  if (paneCount === 1) {
    return (
      <div ref={viewRef} className={styles.view}>
        <ChatPane pane={0} projects={projects} />
      </div>
    )
  }

  return (
    <div ref={viewRef} className={styles.view}>
      <Group
        orientation={orientation}
        className={`${styles.panes} ${stacked ? styles.panesStacked : ''}`}
        key={`${paneCount}-${orientation}`}
      >
        {Array.from({ length: paneCount }, (_, pane) => (
          <Fragment key={pane}>
            {pane > 0 ? <Separator className={styles.paneSeparator} /> : null}
            <Panel id={`chat-pane-${pane}`} minSize={stacked ? '180px' : '240px'}>
              <ChatPane pane={pane} projects={projects} />
            </Panel>
          </Fragment>
        ))}
      </Group>
    </div>
  )
}
