/** How often the page reads browser access (v1) again while it is open. */
export const REMOTE_LEGACY_POLL_MS = 1000

/**
 * How often Tailscale is checked. Each check spawns the Tailscale CLI, so it is slower than the
 * state poll on purpose.
 */
export const REMOTE_LEGACY_TAILSCALE_POLL_MS = 5000

/** The fold's id in the settings' collapsed-sections store, so a search can open it. */
export const REMOTE_LEGACY_SECTION_ID = 'remote-legacy'

export const REMOTE_LEGACY_SESSION_OPTIONS = [900, 3600, 86400] as const

export const REMOTE_LEGACY_MAX_DEVICES = [1, 2, 3, 4] as const
