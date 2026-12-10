import { Color } from 'three'

/**
 * The scene's colors, every one resolved from theme tokens at runtime so the office follows the
 * active theme. Mixes are done here instead of in CSS because WebGL needs plain numbers.
 */
export type OfficePalette = {
  /** Light theme: a daytime room. Dark theme: night, rain, neon. */
  day: boolean
  bg: Color
  /** The lighter of `--bg` / `--fg`: the neutral the lights are tinted from. */
  paper: Color
  /** The darker of `--bg` / `--fg`: gaps, bezels, the darkest furniture. */
  ink: Color
  floor: Color
  floorAlt: Color
  plankGap: Color
  wall: Color
  /** The thick cut edge around the diorama. */
  rim: Color
  furnitureLight: Color
  furnitureDark: Color
  metal: Color
  fabric: Color
  sky: Color
  city: Color
  cityFar: Color
  cityLights: Color[]
  warmLight: Color
  keyLight: Color
  /** Room neon (hex panels, sign, LED tube): amber from `--status-waiting`. */
  neon: Color
  leaf: Color
  pot: Color
  skin: Color
  hair: Color
  pants: Color
  working: Color
  waiting: Color
  offline: Color
  stopped: Color
  books: Color[]
  confetti: Color[]
}

let probe: HTMLElement | null = null

/** Resolves any CSS color expression (`var(--x)`, `var(--a, var(--b))`, a token name) to a Color. */
export function resolveCssColor(expression: string, fallback?: Color): Color {
  if (typeof document === 'undefined') return fallback?.clone() ?? new Color()
  if (!probe) {
    probe = document.createElement('span')
    probe.setAttribute('aria-hidden', 'true')
    probe.style.display = 'none'
    document.body.appendChild(probe)
  }
  const value = expression.startsWith('--') ? `var(${expression})` : expression
  probe.style.color = ''
  probe.style.color = value
  const computed = getComputedStyle(probe).color
  const match = computed.match(/rgba?\(([^)]+)\)/)
  if (!match) return fallback?.clone() ?? new Color()
  const [r, g, b] = match[1]
    .split(/[ ,/]+/)
    .filter(Boolean)
    .map(Number)
  return new Color().setRGB(r / 255, g / 255, b / 255, 'srgb')
}

function luminance(color: Color): number {
  return 0.2126 * color.r + 0.7152 * color.g + 0.0722 * color.b
}

function mix(a: Color, b: Color, amount: number): Color {
  return a.clone().lerp(b, amount)
}

export function readPalette(): OfficePalette {
  const token = (name: string) => resolveCssColor(name)
  const bg = token('--bg')
  const fg = token('--fg')
  const day = luminance(bg) > luminance(fg)
  const paper = day ? bg : fg
  const ink = day ? fg : bg
  const orange = token('--project-orange')
  const yellow = token('--project-yellow')
  const green = token('--project-green')
  const teal = token('--project-teal')
  const purple = token('--project-purple')
  const blue = token('--project-blue')
  const pink = token('--project-pink')
  const red = token('--project-red')
  const panel = token('--panel')
  const waiting = token('--status-waiting')

  // night: near-black walls, dark oak; day: pale walls, light oak
  const floor = day
    ? mix(mix(orange, yellow, 0.35), paper, 0.38)
    : mix(mix(orange, red, 0.2), ink, 0.8)
  return {
    day,
    bg,
    paper,
    ink,
    floor,
    floorAlt: day ? mix(floor, orange, 0.12) : mix(floor, ink, 0.3),
    plankGap: day ? mix(floor, ink, 0.35) : mix(ink, floor, 0.15),
    wall: day ? mix(paper, panel, 0.25) : mix(ink, panel, 0.22),
    rim: day ? mix(paper, ink, 0.1) : mix(paper, panel, 0.3),
    furnitureLight: mix(paper, panel, day ? 0.06 : 0.14),
    furnitureDark: mix(ink, panel, 0.3),
    metal: mix(panel, paper, 0.25),
    fabric: mix(ink, panel, 0.55),
    sky: day ? mix(paper, blue, 0.32) : mix(ink, blue, 0.16),
    city: day ? mix(mix(paper, blue, 0.2), ink, 0.25) : mix(ink, panel, 0.35),
    cityFar: day ? mix(mix(paper, blue, 0.3), ink, 0.12) : mix(ink, blue, 0.22),
    cityLights: [waiting, yellow, paper, mix(paper, blue, 0.4)],
    warmLight: mix(paper, orange, 0.42),
    keyLight: day ? mix(paper, yellow, 0.12) : mix(paper, blue, 0.45),
    neon: waiting,
    leaf: mix(green, ink, day ? 0.25 : 0.42),
    pot: day ? mix(paper, panel, 0.3) : mix(ink, panel, 0.4),
    skin: mix(mix(paper, orange, 0.3), yellow, 0.05),
    hair: mix(ink, orange, 0.18),
    pants: mix(ink, panel, 0.45),
    working: token('--status-working'),
    waiting,
    offline: token('--status-offline'),
    stopped: token('--status-stopped'),
    books: [orange, teal, purple, blue, red, yellow].map((color) => mix(color, ink, 0.35)),
    confetti: [orange, yellow, green, teal, purple, blue, pink],
  }
}
