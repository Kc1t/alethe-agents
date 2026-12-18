import { useEffect } from 'react'

import { setWindowOpacity } from '../lib/tauri'
import { useProjectsStore } from '../stores/projectsStore'

function applyWindowOpacity(opacity: number): void {
  // Keep the window opaque where native opacity is unavailable
  void setWindowOpacity(opacity).catch(() => {})
}

// Subscribes outside React, so dragging the opacity slider never re-renders the app root
export function useWindowOpacitySync(hydrated: boolean): void {
  useEffect(() => {
    if (!hydrated) return
    applyWindowOpacity(useProjectsStore.getState().preferences.windowOpacity)
    return useProjectsStore.subscribe((state, previous) => {
      if (state.preferences.windowOpacity !== previous.preferences.windowOpacity)
        applyWindowOpacity(state.preferences.windowOpacity)
    })
  }, [hydrated])
}
