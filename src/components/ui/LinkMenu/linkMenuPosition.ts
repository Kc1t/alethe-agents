const MENU_WIDTH = 272
const MENU_MAX_HEIGHT = 276
const MENU_MARGIN = 10
const MENU_OFFSET = 6

export type LinkMenuPosition = { x: number; y: number }

// Conservative size estimate so the menu never clips at the viewport edge.
export function linkMenuPosition(anchor: {
  left: number
  top: number
  bottom: number
}): LinkMenuPosition {
  const maxLeft = window.innerWidth - MENU_WIDTH - MENU_MARGIN
  const x = Math.max(MENU_MARGIN, Math.min(anchor.left, maxLeft))
  const below = anchor.bottom + MENU_OFFSET
  const y =
    below + MENU_MAX_HEIGHT <= window.innerHeight - MENU_MARGIN
      ? below
      : Math.max(MENU_MARGIN, anchor.top - MENU_MAX_HEIGHT - MENU_OFFSET)
  return { x, y }
}
