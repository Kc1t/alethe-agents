import type { KeyboardEvent } from 'react'

/**
 * Enter and Space activate a sidebar row the way a click does. dnd-kit's attributes make each row
 * role="button" with tabIndex 0, so it takes keyboard focus, but only the pointer drags or
 * activates it. Keys aimed at a control inside the row (its + or menu button) are left to it.
 */
export function activateOnEnterOrSpace(
  activate: () => void,
): (event: KeyboardEvent<HTMLElement>) => void {
  return (event) => {
    if (event.target !== event.currentTarget) return
    if (event.key !== 'Enter' && event.key !== ' ') return
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    event.preventDefault()
    activate()
  }
}
