import { useEffect, useRef } from 'react'

import { onWebviewDragDrop, type WebviewDragDrop } from '../lib/events/webviewDragDrop'

/** Calls `handler` for native file drags over the window, through the shared webview listener. */
export function useWebviewDragDrop(handler: (event: WebviewDragDrop) => void): void {
  const savedHandler = useRef(handler)
  savedHandler.current = handler

  useEffect(() => onWebviewDragDrop((event) => savedHandler.current(event)), [])
}
