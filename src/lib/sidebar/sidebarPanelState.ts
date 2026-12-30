export type SidebarPanelSize = { inPixels: number }
export type SidebarState = { width: number; visible: boolean }

// A resize that lands while the window is hidden is never a user action: closing the app
// tears the webview down and the panel group emits one last zero-width layout on the way
// out, which would otherwise be saved as "the user collapsed both sidebars".
export function visibilityFromPanelResize(
  layoutReady: boolean,
  userInitiated: boolean,
  windowHidden: boolean,
  size: SidebarPanelSize,
  previous: SidebarPanelSize | undefined,
  currentVisible: boolean,
): boolean | null {
  if (!layoutReady || !userInitiated || windowHidden || !previous) return null
  const nextVisible = size.inPixels >= 1
  return nextVisible === currentVisible ? null : nextVisible
}

/** What a finished resize changed, or null when the saved state already matches the panel. */
export function sidebarChangesToSave(
  size: SidebarPanelSize,
  saved: SidebarState,
  min: number,
  max: number,
): Partial<SidebarState> | null {
  const visible = size.inPixels >= 1
  const width =
    size.inPixels < min ? saved.width : Math.max(min, Math.min(max, Math.round(size.inPixels)))
  if (visible === saved.visible && width === saved.width) return null
  return {
    ...(visible === saved.visible ? {} : { visible }),
    ...(width === saved.width ? {} : { width }),
  }
}

/** Width to open a sidebar at, so that it never squeezes the other one until it collapses. */
export function sidebarOpenWidth(
  savedWidth: number,
  min: number,
  windowWidth: number,
  reservedWidth: number,
): number {
  return Math.max(min, Math.min(savedWidth, windowWidth - reservedWidth))
}
