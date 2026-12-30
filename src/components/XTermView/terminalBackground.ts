/**
 * The viewport stays transparent (see XTermView.module.css), so the pane behind it has to take the
 * background xterm asks for. Without this, a program that changes it (OSC 11) would have no effect
 * under the DOM renderer. Returns the cleanup.
 */
export function mirrorTerminalBackground(container: HTMLElement): () => void {
  const viewport = container.querySelector<HTMLElement>('.xterm-viewport')
  if (!viewport) return () => {}
  const observer = new MutationObserver(() => {
    const color = viewport.style.backgroundColor
    if (color && container.style.backgroundColor !== color) container.style.background = color
  })
  observer.observe(viewport, { attributes: true, attributeFilter: ['style'] })
  return () => observer.disconnect()
}
