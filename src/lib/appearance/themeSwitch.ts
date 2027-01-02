const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)'

function canCrossfade(): boolean {
  return (
    typeof document.startViewTransition === 'function' &&
    !window.matchMedia(REDUCED_MOTION_QUERY).matches
  )
}

export function switchAppearance(apply: () => void): void {
  if (!canCrossfade()) {
    apply()
    return
  }
  document.startViewTransition(apply)
}
