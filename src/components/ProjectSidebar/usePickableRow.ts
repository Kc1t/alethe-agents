import type { MouseEvent } from 'react'

import { isSamePane, useSidebarPickStore } from '../../stores/sidebarPickStore'

/** Ctrl/Cmd+click picks a sidebar chat; a plain click drops the picks and opens it as before. */
export function usePickableRow(
  projectId: string,
  terminalId: string,
  onClick: () => void,
): { picked: boolean; handleClick: (event: MouseEvent) => void } {
  const picked = useSidebarPickStore((state) =>
    state.picked.some((item) => isSamePane(item, { projectId, terminalId })),
  )
  const handleClick = (event: MouseEvent) => {
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault()
      useSidebarPickStore.getState().toggle({ projectId, terminalId })
      return
    }
    useSidebarPickStore.getState().clear()
    onClick()
  }
  return { picked, handleClick }
}
