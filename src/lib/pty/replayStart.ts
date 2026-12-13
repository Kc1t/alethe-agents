const ESC = '\x1b'
const MAX_DROPPED_LEAD_BYTES = 3
const MAX_UTF8_BYTES_PER_UNIT = 3

function wasCut(replay: string, maxBytes: number): boolean {
  const cutFloor = maxBytes - MAX_DROPPED_LEAD_BYTES
  if (replay.length * MAX_UTF8_BYTES_PER_UNIT < cutFloor) return false
  return new TextEncoder().encode(replay).length >= cutFloor
}

// attach_pty cuts a long scrollback at any byte, often inside an escape sequence
export function dropCutReplayStart(replay: string, maxBytes: number): string {
  if (replay.startsWith(ESC) || !wasCut(replay, maxBytes)) return replay
  const escape = replay.indexOf(ESC)
  const newline = replay.indexOf('\n')
  if (newline >= 0 && (escape < 0 || newline < escape)) return replay.slice(newline + 1)
  return escape >= 0 ? replay.slice(escape) : replay
}
