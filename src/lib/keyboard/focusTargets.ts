/** xterm.js's root element; keys typed into a terminal target its helper textarea inside it. */
export const TERMINAL_ROOT_SELECTOR = '.xterm'
/** Marks the open menu of a Dropdown or RowSelect. */
export const DROPDOWN_MENU_SELECTOR = '[data-alethe-dropdown-menu]'

function closestFrom(target: EventTarget | null, selector: string): Element | null {
  return target instanceof Element ? target.closest(selector) : null
}

/** Whether a key event was aimed at a terminal, so the program running in it owns the key. */
export function isInsideTerminal(target: EventTarget | null): boolean {
  return closestFrom(target, TERMINAL_ROOT_SELECTOR) !== null
}

/** Whether a Dropdown or RowSelect menu is open; Escape should close it before anything else. */
export function dropdownMenuOpen(): boolean {
  return document.querySelector(DROPDOWN_MENU_SELECTOR) !== null
}
