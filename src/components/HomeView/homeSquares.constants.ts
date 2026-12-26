import type { BuiltinAgentType } from '../../lib/types'

// Eleven logos: with 2x + 5y over them no neighbour, diagonals included, repeats a logo
export const SQUARE_LOGOS: readonly BuiltinAgentType[] = [
  'claude',
  'codex',
  'cursor',
  'copilot',
  'opencode',
  'antigravity',
  'kimi',
  'kiro',
  'grok',
  'codewhale',
  'freebuff',
]

export const SQUARE_COLUMNS = 26
export const SQUARE_ROWS = 9
export const SQUARE_SIZE_PX = 72
export const SQUARE_PITCH_PX = 80
export const SQUARE_LOGO_PX = 30
export const SQUARE_EDGE_PX = 12

export const SQUARE_LIT_SHARE = 0.36
export const SQUARE_LOGO_SHARE = 0.7
export const SQUARE_MIN_LIT_MS = 2600
export const SQUARE_SEED_AGE_MS = 20_000
export const SQUARE_BEAT_MS = 320
export const SQUARE_BEAT_JITTER_MS = 320
export const SQUARE_RESUME_MS = 700
