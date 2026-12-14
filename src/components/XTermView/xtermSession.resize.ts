import type { FitAddon } from '@xterm/addon-fit'

import { resizePty } from '../../lib/tauri'
import { useProjectsStore } from '../../stores/projectsStore'
import {
  loadTerminalFonts,
  remeasuredFontFamily,
  resolveTerminalFontFamily,
  terminalFontsReady,
} from './terminalFont'
import { restoreViewport, viewportDistanceFromBottom } from './terminalViewport'
import type { XtermSessionScope } from './xtermSession.types'

export type XtermResize = {
  scheduleResize: (force?: boolean) => void
  onResizeRequest: (event: Event) => void
  ro: ResizeObserver
  onZoomChanged: () => void
  onFontChanged: () => void
  initialFitTimer: number
}

/** Fits the grid to the pane and tells the PTY its new size once the size has settled. */
export function createXtermResize(scope: XtermSessionScope): XtermResize {
  const { ptyIdRef } = scope.params
  const { container, terminal, fitAddon, horizontalScroll, state } = scope
  let lastCols = 0
  let lastRows = 0
  let forceNextResize = false

  let settlingSize: string | null = null
  const isDividerDragging = () => {
    for (
      let group = container.closest('[data-group]');
      group;
      group = group.parentElement?.closest('[data-group]') ?? null
    ) {
      if (group.querySelector(':scope > [data-separator="active"]')) return true
    }
    return false
  }
  const runResize = () => {
    state.resizeTimer = null
    const id = ptyIdRef.current
    if (!id) return
    // Reflowing the buffer on every pause of a divider drag is the costly part: fit on release.
    if (isDividerDragging()) return scheduleResize()
    const rect = container.getBoundingClientRect()
    if (rect.width < 50 || rect.height < 30) return
    let proposed: ReturnType<FitAddon['proposeDimensions']>
    try {
      proposed = fitAddon.proposeDimensions()
    } catch (error) {
      if (import.meta.env.DEV) console.error('[Alethe][xterm] fit failed', error)

      return
    }
    const gridChanged =
      proposed !== undefined && (proposed.cols !== terminal.cols || proposed.rows !== terminal.rows)
    if (gridChanged || forceNextResize) {
      const distanceFromBottom = viewportDistanceFromBottom(terminal)
      try {
        fitAddon.fit()
      } catch (error) {
        if (import.meta.env.DEV) console.error('[Alethe][xterm] fit failed', error)

        return
      }
      restoreViewport(terminal, distanceFromBottom)
      try {
        terminal.refresh(0, Math.max(0, terminal.rows - 1))
      } catch (error) {
        if (import.meta.env.DEV) console.error('[Alethe][xterm] refresh failed', error)
      }
    }
    horizontalScroll.reset()
    const force = forceNextResize
    forceNextResize = false
    if (!force && terminal.cols === lastCols && terminal.rows === lastRows) {
      settlingSize = null
      return
    }
    const size = `${terminal.cols}x${terminal.rows}`
    if (settlingSize !== size || isDividerDragging()) {
      settlingSize = size
      scheduleResize(force)
      return
    }
    settlingSize = null
    lastCols = terminal.cols
    lastRows = terminal.rows
    if (import.meta.env.DEV) {
      console.debug(`[pty-debug] ${id}: fit() -> resizePty ${terminal.cols}x${terminal.rows}`)
    }
    void resizePty(id, terminal.cols, terminal.rows)
  }
  const scheduleResize = (force = false) => {
    // Ignore delayed resize callbacks after unmount.

    if (state.disposed) return
    forceNextResize ||= force
    if (state.resizeTimer !== null) window.clearTimeout(state.resizeTimer)
    state.resizeTimer = window.setTimeout(runResize, 80)
  }
  const scheduleObservedResize = () => scheduleResize()
  const onResizeRequest = (event: Event) => {
    const targetPtyId = (event as CustomEvent<{ ptyId?: string }>).detail?.ptyId
    if (targetPtyId && targetPtyId !== ptyIdRef.current) return
    scheduleResize(true)
    window.setTimeout(() => scheduleResize(true), 120)
    window.setTimeout(() => scheduleResize(true), 320)
  }
  const ro = new ResizeObserver(scheduleObservedResize)
  ro.observe(container)
  const remeasureFont = () => {
    terminal.options.fontFamily = remeasuredFontFamily(
      terminal.options.fontFamily,
      resolveTerminalFontFamily(useProjectsStore.getState().preferences.terminalFontFamily),
    )
    scheduleResize(true)
  }
  const onZoomChanged = remeasureFont
  const onFontChanged = remeasureFont
  window.addEventListener('alethe:zoom-changed', onZoomChanged)
  window.addEventListener('alethe:terminal-font-changed', onFontChanged)
  window.addEventListener('alethe:terminal-resize-request', onResizeRequest)

  const initialFitTimer = window.setTimeout(() => {
    scheduleResize()
  }, 150)
  if (!terminalFontsReady()) {
    void loadTerminalFonts().then(() => {
      if (!state.disposed) remeasureFont()
    })
  }
  return {
    scheduleResize,
    onResizeRequest,
    ro,
    onZoomChanged,
    onFontChanged,
    initialFitTimer,
  }
}
