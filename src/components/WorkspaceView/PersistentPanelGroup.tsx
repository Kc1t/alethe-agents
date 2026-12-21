import { useLayoutEffect, useRef } from 'react'
import {
  Group,
  type GroupProps,
  type Layout,
  useDefaultLayout,
  useGroupRef,
} from 'react-resizable-panels'

import { emphasizedPanelLayout } from '../../lib/layout/focusEmphasis'
import {
  panelLayoutStorageId,
  workspacePanelScreenId,
} from '../../lib/layout/panelLayoutPersistence'
import { useProjectsStore } from '../../stores/projectsStore'
import styles from './PersistentPanelGroup.module.css'
import { useRegisteredPanelGroup } from './useRegisteredPanelGroup'
import { useWorkspaceSurface } from './workspaceSurface'

type PersistentPanelGroupProps = Omit<
  GroupProps,
  'defaultLayout' | 'id' | 'onLayoutChange' | 'onLayoutChanged' | 'groupRef'
> & {
  persistenceId: string
  panelIds: string[]
  // Panels to give more room; while set, resizing is off and the layout is not saved
  emphasis?: readonly string[] | null
}

const KEY_SEPARATOR = '\n'
const MAX_MEASURE_FRAMES = 10

function layoutFor(layout: Layout | null | undefined, panelIds: string[]): Layout | null {
  if (!layout || panelIds.some((id) => layout[id] === undefined)) return null
  return Object.keys(layout).length === panelIds.length ? layout : null
}

function evenLayout(panelIds: string[]): Layout {
  return Object.fromEntries(panelIds.map((id) => [id, 100 / panelIds.length]))
}

export function PersistentPanelGroup({
  persistenceId,
  panelIds,
  emphasis = null,
  className,
  disabled,
  ...props
}: PersistentPanelGroupProps) {
  const profileId = useProjectsStore((state) => state.activeProfileId)
  const surface = useWorkspaceSurface()
  const activeTabId = useProjectsStore((state) => state.workspace.activeTabId)
  const activeGroupId = useProjectsStore((state) => state.workspace.activeGroupId)
  const activeProjectId = useProjectsStore((state) => state.activeProjectId)
  const screenId = surface
    ? workspacePanelScreenId(surface.tabId, surface.active ? activeGroupId : null, activeProjectId)
    : workspacePanelScreenId(activeTabId, activeGroupId, activeProjectId)
  const storageId = panelLayoutStorageId(profileId, screenId, persistenceId)
  const { defaultLayout, onLayoutChanged } = useDefaultLayout({
    id: storageId,
    panelIds,
  })
  const groupRef = useGroupRef()
  const emphasized = useRef(false)
  const baseLayout = useRef<Layout | null>(null)
  const emphasisKey = emphasis?.join(KEY_SEPARATOR) ?? ''
  const panelKey = panelIds.join(KEY_SEPARATOR)
  useRegisteredPanelGroup(storageId, groupRef, !disabled && emphasis === null)

  useLayoutEffect(() => {
    const group = groupRef.current
    if (!group) return
    const ids = panelKey.split(KEY_SEPARATOR)
    if (!emphasisKey) {
      if (!emphasized.current) return
      emphasized.current = false
      const restored =
        layoutFor(baseLayout.current, ids) ?? layoutFor(defaultLayout, ids) ?? evenLayout(ids)
      baseLayout.current = null
      group.setLayout(restored)
      return
    }
    let frame = 0
    let attempts = 0
    const apply = () => {
      const current = group.getLayout()
      if (Object.keys(current).length === 0) {
        if (attempts++ < MAX_MEASURE_FRAMES) frame = requestAnimationFrame(apply)
        return
      }
      if (!emphasized.current) baseLayout.current = current
      emphasized.current = true
      const base = baseLayout.current ?? current
      group.setLayout(
        emphasizedPanelLayout(ids, base, emphasisKey.split(KEY_SEPARATOR)) ??
          layoutFor(base, ids) ??
          current,
      )
    }
    apply()
    return () => cancelAnimationFrame(frame)
  }, [emphasisKey, panelKey, defaultLayout, groupRef])

  return (
    <Group
      {...props}
      className={emphasis === null ? className : `${className ?? ''} ${styles.emphasized}`}
      disabled={disabled || emphasis !== null}
      groupRef={groupRef}
      id={storageId}
      defaultLayout={defaultLayout}
      onLayoutChanged={(layout) => {
        if (!emphasized.current) onLayoutChanged(layout)
      }}
    />
  )
}
