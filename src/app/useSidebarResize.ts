import type { KeyboardEvent, MutableRefObject, RefObject } from 'react'
import { useCallback, useEffect, useRef } from 'react'

import {
  sidebarChangesToSave,
  type SidebarPanelSize,
  type SidebarState,
} from '../lib/sidebar/sidebarPanelState'

/** Longer than the 220 ms panel transition, which still runs while resizing with the keyboard. */
const KEYBOARD_SAVE_DELAY_MS = 240
const RESIZE_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'Home', 'End', 'Enter'])

type UseSidebarResizeOptions = {
  panelRef: RefObject<{ getSize: () => SidebarPanelSize } | null>
  layoutReadyRef: RefObject<boolean>
  windowHiddenRef: RefObject<boolean>
  min: number
  max: number
  getSaved: () => SidebarState
  save: (changes: Partial<SidebarState>) => void
}

type UseSidebarResizeResult = {
  activeRef: MutableRefObject<boolean>
  finish: () => void
  cancel: () => void
  separatorProps: {
    onPointerDown: () => void
    onLostPointerCapture: () => void
    onKeyDown: (event: Pick<KeyboardEvent, 'key'>) => void
    onKeyUp: () => void
    onBlurCapture: () => void
  }
}

/** Tracks one sidebar's resize and saves the result once, after the user lets go. */
export function useSidebarResize(options: UseSidebarResizeOptions): UseSidebarResizeResult {
  const activeRef = useRef(false)
  const saveDelayRef = useRef(0)
  const saveTimerRef = useRef<number | null>(null)
  const optionsRef = useRef(options)
  optionsRef.current = options

  const clearSaveTimer = useCallback((): void => {
    if (saveTimerRef.current === null) return
    window.clearTimeout(saveTimerRef.current)
    saveTimerRef.current = null
  }, [])

  const start = useCallback(
    (saveDelay: number): void => {
      activeRef.current = true
      saveDelayRef.current = saveDelay
      clearSaveTimer()
    },
    [clearSaveTimer],
  )

  const finish = useCallback((): void => {
    if (!activeRef.current) return
    activeRef.current = false
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null
      const { panelRef, layoutReadyRef, windowHiddenRef, min, max, getSaved, save } =
        optionsRef.current
      const size = panelRef.current?.getSize()
      if (!size || !layoutReadyRef.current || windowHiddenRef.current) return
      const changes = sidebarChangesToSave(size, getSaved(), min, max)
      if (changes) save(changes)
    }, saveDelayRef.current)
  }, [])

  const cancel = useCallback((): void => {
    activeRef.current = false
    clearSaveTimer()
  }, [clearSaveTimer])

  useEffect(() => clearSaveTimer, [clearSaveTimer])

  return {
    activeRef,
    finish,
    cancel,
    separatorProps: {
      onPointerDown: () => start(0),
      onLostPointerCapture: finish,
      onKeyDown: ({ key }) => {
        if (RESIZE_KEYS.has(key)) start(KEYBOARD_SAVE_DELAY_MS)
      },
      onKeyUp: finish,
      // The library sets its own onBlur after ours and drops it.
      onBlurCapture: finish,
    },
  }
}
