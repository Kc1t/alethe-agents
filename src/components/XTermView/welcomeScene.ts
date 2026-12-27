import type { IBuffer, IDecoration, Terminal } from '@xterm/xterm'

import { WELCOME_LOGO } from '../../lib/onboarding/starter'
import { playWelcomeScene, type WelcomeScene } from '../../lib/onboarding/welcomeScene/play'
import { mixColors } from '../../lib/onboarding/welcomeScene/sprites'
import type { SceneColors } from '../../lib/onboarding/welcomeScene/stage'
import { type AgentType, isShellAgentType } from '../../lib/types'
import { useChatStore } from '../../stores/chatStore'

const SAMPLE_FOLDER = /[\\/]Alethe[\\/]demo[\\/]?$/
const HEX = /^#[0-9a-f]{6}/i
/** Blank rows of the welcome text that belong to the scene, above and below the logo. */
const ROWS_ABOVE = 2
const ROWS_BELOW = 3
const LOOK_AFTER_MS = 60

export type WelcomeRows = { last: number; count: number }

export function isSampleShell(command: AgentType | null | undefined, cwd?: string | null): boolean {
  return (!command || isShellAgentType(command)) && SAMPLE_FOLDER.test(cwd ?? '')
}

/** The rows of the newest logo in the terminal, once the message under it has arrived. */
export function findWelcomeRows(buffer: IBuffer): WelcomeRows | null {
  const text = (row: number) => buffer.getLine(row)?.translateToString(true).trim() ?? null
  const height = WELCOME_LOGO.length
  for (let top = buffer.length - height; top >= 0; top--) {
    if (!WELCOME_LOGO.every((line, index) => text(top + index) === line.trim())) continue
    let first = top
    while (first > 0 && top - first < ROWS_ABOVE && text(first - 1) === '') first--
    let last = top + height - 1
    while (last - top - height + 1 < ROWS_BELOW && text(last + 1) === '') last++
    return text(last + 1) ? { last, count: last - first + 1 } : null
  }
  return null
}

function sceneColors(terminal: Terminal): SceneColors {
  const theme = terminal.options.theme
  const hex = (value: string | undefined, fallback: string) =>
    value && HEX.test(value) ? value.slice(0, 7) : fallback
  const background = hex(theme?.background, '#101114')
  const text = hex(theme?.foreground, '#f3f4f6')
  return {
    background,
    text,
    accent: '#8b83f0',
    deep: '#5a51c9',
    dim: mixColors(background, text, 0.3),
    faint: mixColors(background, text, 0.18),
  }
}

/** Whether the agent of the sample is answering in the conversation beside the terminal. */
function isAnsweringIn(cwd: string): boolean {
  const { live, conversations } = useChatStore.getState()
  return conversations.some((conv) => live[conv.id]?.busy === true && conv.cwd === cwd)
}

/**
 * Plays the living name over the plain one that `welcome.txt` printed in the sample project. The
 * text stays under it, for the first moment, for a narrow pane and for copying.
 */
export function attachWelcomeScene(terminal: Terminal, cwd: string): { dispose: () => void } {
  let decoration: IDecoration | null = null
  let scene: WelcomeScene | null = null
  let timer: number | null = null

  const remove = () => {
    scene?.dispose()
    scene = null
    decoration?.dispose()
    decoration = null
  }

  const place = (element: HTMLElement, canvas: HTMLCanvasElement, count: number) => {
    const screen = terminal.element?.querySelector<HTMLElement>('.xterm-screen')
    if (!screen) return
    const row = screen.clientHeight / terminal.rows
    const background = sceneColors(terminal).background
    element.style.pointerEvents = 'none'
    canvas.style.cssText = `position:absolute;left:0;top:${-(count - 1) * row}px;width:${screen.clientWidth}px;height:${count * row}px;background:${background}`
  }

  const show = ({ last, count }: WelcomeRows) => {
    const buffer = terminal.buffer.active
    // Held by its last row, so it stays while the prompt below pushes the first ones out of view.
    const marker = terminal.registerMarker(last - buffer.baseY - buffer.cursorY)
    decoration = terminal.registerDecoration({ marker, layer: 'top' }) ?? null
    const canvas = document.createElement('canvas')
    canvas.setAttribute('aria-hidden', 'true')
    let theme = ''
    decoration?.onRender((element) => {
      if (canvas.parentElement !== element) element.append(canvas)
      place(element, canvas, count)
      const colors = sceneColors(terminal)
      const next = colors.background + colors.text
      if (next === theme) return
      theme = next
      scene?.dispose()
      scene = playWelcomeScene(canvas, colors)
      scene.setBusy(isAnsweringIn(cwd))
    })
  }

  const look = () => {
    timer = null
    if (terminal.buffer.active.type !== 'normal') return
    const found = findWelcomeRows(terminal.buffer.active)
    const shown = decoration && !decoration.isDisposed ? decoration.marker.line : null
    if (found ? found.last === shown : shown === null) return
    remove()
    if (found) show(found)
  }

  const written = terminal.onWriteParsed(() => {
    timer ??= window.setTimeout(look, LOOK_AFTER_MS)
  })
  const stopWatching = useChatStore.subscribe(() => scene?.setBusy(isAnsweringIn(cwd)))

  return {
    dispose: () => {
      if (timer !== null) window.clearTimeout(timer)
      written.dispose()
      stopWatching()
      remove()
    },
  }
}
