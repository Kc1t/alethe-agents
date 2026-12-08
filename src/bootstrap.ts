import { applyBootAppearance } from './lib/bootAppearance'

if (import.meta.env.DEV) {
  document.title = '(DEV) Alethe'
}

// Paint the startup screen with the last known theme; App.tsx takes over after hydration.
applyBootAppearance()
