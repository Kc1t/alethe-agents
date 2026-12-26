// Shapes and text for the hand-drawn orchestration diagrams

function jitter(seed: number): number {
  const value = Math.sin(seed * 12.9898) * 43758.5453
  return (value - Math.floor(value) - 0.5) * 2.4
}

export function sketchRect(
  x: number,
  y: number,
  w: number,
  h: number,
  seed: number,
  rough = true,
): string {
  const r = Math.min(14, w / 6, h / 6)
  const j = (n: number) => (rough ? jitter(seed + n) : 0)
  return [
    `M${x + r + j(1)} ${y + j(2)}`,
    `L${x + w - r + j(3)} ${y + j(4)}`,
    `Q${x + w + j(5)} ${y + j(6)} ${x + w + j(7)} ${y + r + j(8)}`,
    `L${x + w + j(9)} ${y + h - r + j(10)}`,
    `Q${x + w + j(11)} ${y + h + j(12)} ${x + w - r + j(13)} ${y + h + j(14)}`,
    `L${x + r + j(15)} ${y + h + j(16)}`,
    `Q${x + j(17)} ${y + h + j(18)} ${x + j(19)} ${y + h - r + j(20)}`,
    `L${x + j(21)} ${y + r + j(22)}`,
    `Q${x + j(23)} ${y + j(24)} ${x + r + j(1)} ${y + j(2)}`,
  ].join(' ')
}

export function wrapText(text: string, max: number, lines: number): string[] {
  const words = text.replace(/\s+/g, ' ').trim().split(' ')
  const out: string[] = []
  let current = ''
  for (const word of words) {
    if ((current + ' ' + word).trim().length > max && current) {
      out.push(current)
      current = word
      if (out.length === lines) break
    } else current = (current + ' ' + word).trim()
  }
  if (out.length < lines && current) out.push(current)
  if (out.length === lines && words.join(' ').length > out.join(' ').length) {
    const last = out[lines - 1]
    out[lines - 1] = `${last.slice(0, Math.max(0, max - 1))}…`
  }
  return out
}

export function agentTone(agent: string): string {
  return agent === 'claude' || agent === 'codex' ? `tone_${agent}` : 'tone_other'
}
