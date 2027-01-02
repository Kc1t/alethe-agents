export type SidebarPanelSize = { inPixels: number }

export type SidebarSide = 'left' | 'right'

export const SIDEBAR_LIVE_WIDTH_VAR = {
  left: '--left-sidebar-live-width',
  right: '--right-sidebar-live-width',
} as const satisfies Record<SidebarSide, string>
export const TOPBAR_SIDE_MIN_PX = 38

export function publishSidebarLiveWidth(side: SidebarSide, size: SidebarPanelSize): void {
  document.documentElement.style.setProperty(
    SIDEBAR_LIVE_WIDTH_VAR[side],
    `${Math.max(Math.round(size.inPixels), TOPBAR_SIDE_MIN_PX)}px`,
  )
}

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

export function widthFromPanelResize(
  layoutReady: boolean,
  userInitiated: boolean,
  windowHidden: boolean,
  size: SidebarPanelSize,
  previous: SidebarPanelSize | undefined,
  min: number,
  max: number,
): number | null {
  if (
    !layoutReady ||
    !userInitiated ||
    windowHidden ||
    !previous ||
    size.inPixels < min ||
    Math.abs(size.inPixels - previous.inPixels) < 1
  ) {
    return null
  }
  return Math.max(min, Math.min(max, Math.round(size.inPixels)))
}
