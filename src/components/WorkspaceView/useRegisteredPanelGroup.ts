import { type RefObject, useLayoutEffect } from 'react'
import type { GroupImperativeHandle } from 'react-resizable-panels'

import { registerPanelGroup } from '../../lib/layout/panelGroupRegistry'

/** Makes a mounted panel group resizable from the keyboard shortcuts, by its DOM id. */
export function useRegisteredPanelGroup(
  id: string,
  groupRef: RefObject<GroupImperativeHandle | null>,
  resizable: boolean,
): void {
  useLayoutEffect(
    () => registerPanelGroup(id, { handle: () => groupRef.current, resizable }),
    [id, groupRef, resizable],
  )
}
