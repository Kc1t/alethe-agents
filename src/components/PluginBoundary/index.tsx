import type { ReactNode } from 'react'

import { reportPluginCrash } from '../../lib/plugins'
import { ErrorBoundary } from '../ErrorBoundary'

export type PluginBoundaryProps = {
  /** Who owns the UI inside. Undefined for a contribution that is already gone. */
  pluginId: string | undefined
  /** Log label, such as `overlay:voice-hud`. */
  surface: string
  /** Shown in place of the error card. An overlay passes `null` so it never covers the window. */
  fallback?: ReactNode
  onError?: () => void
  children: ReactNode
}

/** Keeps a plugin's render error inside the spot it draws in, and turns the plugin off. */
export function PluginBoundary({
  pluginId,
  surface,
  fallback,
  onError,
  children,
}: PluginBoundaryProps) {
  return (
    <ErrorBoundary
      label={`plugin-${surface}`}
      fallback={fallback}
      onError={(error) => {
        onError?.()
        if (pluginId) void reportPluginCrash(pluginId, error)
      }}
    >
      {children}
    </ErrorBoundary>
  )
}
