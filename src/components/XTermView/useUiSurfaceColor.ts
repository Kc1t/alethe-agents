import { useSyncExternalStore } from 'react'

const WATCHED_ATTRIBUTES = ['data-theme', 'data-visual-style']
const CLEAN_STYLE = 'clean'
const SURFACE_VAR = '--bg'

function readSurfaceColor(): string | null {
  const root = document.documentElement
  if (root.dataset.visualStyle !== CLEAN_STYLE) return null
  return getComputedStyle(root).getPropertyValue(SURFACE_VAR).trim() || null
}

function subscribe(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange)
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: WATCHED_ATTRIBUTES,
  })
  return () => observer.disconnect()
}

export function useUiSurfaceColor(): string | null {
  return useSyncExternalStore(subscribe, readSurfaceColor, () => null)
}
