import { type DragDropEvent, getCurrentWebview } from '@tauri-apps/api/webview'

import { createSharedListener } from './sharedListener'

export type WebviewDragDrop = {
  payload: DragDropEvent
  /** The element under the pointer, looked up once per event for every subscriber; null on leave. */
  target: Element | null
}

function elementAt(position: { x: number; y: number }): Element | null {
  const dpr = window.devicePixelRatio || 1
  return document.elementFromPoint(position.x / dpr, position.y / dpr)
}

const dragDrop = createSharedListener<WebviewDragDrop>((emit) =>
  getCurrentWebview().onDragDropEvent(({ payload }) =>
    emit({ payload, target: payload.type === 'leave' ? null : elementAt(payload.position) }),
  ),
)

/**
 * Subscribes to native file drag-and-drop over the window. Every pane shares one webview listener,
 * and the element under the pointer is resolved once per event instead of once per pane.
 */
export function onWebviewDragDrop(handler: (event: WebviewDragDrop) => void): () => void {
  return dragDrop.add(handler).remove
}

/** Whether a drag event's target lies inside `container`. */
export function isDragOver(event: WebviewDragDrop, container: Element | null | undefined): boolean {
  return Boolean(event.target && container?.contains(event.target))
}
