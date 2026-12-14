import type React from 'react'
import { useState } from 'react'

export function useMergePanelResize() {
  /** Panel grows large with many pending worktrees at once — lets the user
   *  collapse the tree (header/badge stay visible) without losing the
   *  signal that there are pending merges. */
  const [treeCollapsed, setTreeCollapsed] = useState(false)
  /** Total panel height (header + tree) — dragging the handle at the TOP of
   *  the panel pushes the boundary with the project list above up or down.
   *  The project list is `flex:1` (ProjectSidebar.module.css `.list`), so
   *  growing this panel automatically shrinks the list — it never overlaps,
   *  it only divides the space. */
  const [panelHeight, setPanelHeight] = useState(220)
  const MIN_PANEL_HEIGHT = 90
  /** Height of just the header+handle, when collapsed — same as what the
   *  right sidebar separator (react-resizable-panels, see App.tsx
   *  `collapsedSize="0px"`) does on collapse: it always animates FROM→TO
   *  between two numbers with an animatable `height`, never a jump to `auto`. */
  const HEADER_ONLY_HEIGHT = 44
  /** true only during active dragging — turns off the CSS `height`
   *  transition so it follows the pointer 1:1 (same as
   *  `:has([data-separator='active'])` in App.module.css), and turns it
   *  back on on pointerup so the final "snap" (expand/collapse) feels
   *  smooth instead of instant. */
  const [isResizingPanel, setIsResizingPanel] = useState(false)

  const handlePanelResizeStart = (e: React.PointerEvent) => {
    e.preventDefault()
    // Caps at at most half the sidebar's real height at drag time —
    // guarantees the project list above (and the fixed footer below)
    // always keep some room left, instead of letting this panel eat up
    // the whole sidebar.
    const asideEl = (e.currentTarget as HTMLElement).closest('aside')
    const maxHeight = asideEl
      ? Math.max(MIN_PANEL_HEIGHT + 40, asideEl.getBoundingClientRect().height * 0.5)
      : 480
    const startY = e.clientY
    const startHeight = treeCollapsed ? HEADER_ONLY_HEIGHT : panelHeight
    setIsResizingPanel(true)
    const onMove = (ev: PointerEvent) => {
      // Dragging the TOP handle UPWARD (mouse moves up, deltaY negative)
      // should INCREASE the panel's height — hence the inverted sign here.
      const raw = startHeight - (ev.clientY - startY)
      // Dragging past the minimum threshold collapses it outright (same
      // state as clicking the header), instead of getting stuck at a
      // sliver too small to be useful. If the user drags back up without
      // releasing, it reopens and resumes the resize normally — the gesture is reversible.
      if (raw < MIN_PANEL_HEIGHT) {
        setTreeCollapsed(true)
        return
      }
      setTreeCollapsed(false)
      setPanelHeight(Math.min(maxHeight, raw))
    }
    const onUp = () => {
      setIsResizingPanel(false)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  return {
    treeCollapsed,
    setTreeCollapsed,
    panelHeight,
    HEADER_ONLY_HEIGHT,
    isResizingPanel,
    handlePanelResizeStart,
  }
}
