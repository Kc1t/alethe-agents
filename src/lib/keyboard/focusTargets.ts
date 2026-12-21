/** xterm.js's root element; keys typed into a terminal target its helper textarea inside it. */
export const TERMINAL_ROOT_SELECTOR = '.xterm'
/** Dialog content: the app's Modal, Radix dialogs and anything else marked as a modal dialog. */
export const MODAL_CONTENT_SELECTOR =
  '[data-alethe-modal-content], [role="dialog"], [aria-modal="true"]'
/** Marks the root of a code editor (CodeMirror), which owns its editing keys. */
export const CODE_EDITOR_ATTRIBUTE = 'data-alethe-code-editor'
const CODE_EDITOR_SELECTOR = `[${CODE_EDITOR_ATTRIBUTE}]`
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

/** Whether a key event was aimed inside a dialog, whose own controls own the keyboard. */
export function isInsideModal(target: EventTarget | null): boolean {
  return closestFrom(target, MODAL_CONTENT_SELECTOR) !== null
}

/** Whether a key event was aimed at a code editor, whose own keymap owns editing chords. */
export function isInsideCodeEditor(target: EventTarget | null): boolean {
  return closestFrom(target, CODE_EDITOR_SELECTOR) !== null
}
