import { describe, expect, it, vi } from 'vitest'

import { isDragOver, onWebviewDragDrop } from './webviewDragDrop'

type DragHandler = (event: { payload: unknown }) => void
const webview = vi.hoisted(() => ({
  handler: undefined as DragHandler | undefined,
  onDragDropEvent: vi.fn(),
}))
vi.mock('@tauri-apps/api/webview', () => ({
  getCurrentWebview: () => ({ onDragDropEvent: webview.onDragDropEvent }),
}))

describe('onWebviewDragDrop', () => {
  it('looks up the element under the pointer once for every pane', async () => {
    webview.onDragDropEvent.mockImplementation(async (handler: DragHandler) => {
      webview.handler = handler
      return () => {
        webview.handler = undefined
      }
    })
    const inside = document.createElement('div')
    const child = document.createElement('span')
    inside.appendChild(child)
    document.body.appendChild(inside)
    const elementFromPoint = vi.fn(() => child)
    document.elementFromPoint = elementFromPoint

    const seen: boolean[] = []
    const offs = [inside, document.createElement('div')].map((container) =>
      onWebviewDragDrop((event) => seen.push(isDragOver(event, container))),
    )
    await vi.waitFor(() => expect(webview.handler).toBeDefined())

    webview.handler?.({ payload: { type: 'over', position: { x: 10, y: 10 } } })
    webview.handler?.({ payload: { type: 'leave' } })

    expect(webview.onDragDropEvent).toHaveBeenCalledTimes(1)
    expect(elementFromPoint).toHaveBeenCalledTimes(1)
    expect(seen).toEqual([true, false, false, false])
    for (const off of offs) off()
    expect(webview.handler).toBeUndefined()
    inside.remove()
  })
})
