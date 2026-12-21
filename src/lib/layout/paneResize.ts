import { panelGroupById, resizedPanelLayout } from './panelGroupRegistry'

/** Percentage points of its group a pane grows or shrinks per keyboard step. */
export const PANE_RESIZE_STEP_PERCENT = 5

export type ResizeAxis = 'horizontal' | 'vertical'

const PANEL_SELECTOR = '[data-panel]'
const GROUP_SELECTOR = '[data-group]'

function groupAxis(group: HTMLElement): ResizeAxis {
  return group.style.flexDirection === 'column' ? 'vertical' : 'horizontal'
}

/**
 * Grows (positive steps) or shrinks a pane along an axis by resizing the nearest enclosing
 * panel group laid out along it. Goes through the group's imperative API, so the new layout is
 * saved exactly as a divider drag's. Returns whether a layout changed.
 */
export function resizePaneElement(pane: HTMLElement, axis: ResizeAxis, steps: number): boolean {
  let panel = pane.closest<HTMLElement>(PANEL_SELECTOR)
  while (panel) {
    const group = panel.parentElement?.closest<HTMLElement>(GROUP_SELECTOR) ?? null
    if (!group) return false
    if (groupAxis(group) === axis) {
      const registered = panelGroupById(group.id)
      const handle = registered?.handle()
      // A frozen group stops the search: an outer group would resize the wrong thing.
      if (!registered || !handle || !registered.resizable) return false
      const layout = handle.getLayout()
      if (Object.keys(layout).length > 1) {
        const next = resizedPanelLayout(layout, panel.id, steps * PANE_RESIZE_STEP_PERCENT)
        if (!next) return false
        handle.setLayout(next)
        return true
      }
    }
    panel = group.parentElement?.closest<HTMLElement>(PANEL_SELECTOR) ?? null
  }
  return false
}
