import { getCurrentWindow } from '@tauri-apps/api/window'
import { type MutableRefObject, useEffect, useRef } from 'react'

export function useWindowFocusedRef(): MutableRefObject<boolean> {
  const focusedRef = useRef(true)

  useEffect(() => {
    const update = (focused: boolean) => {
      focusedRef.current = focused && document.visibilityState === 'visible'
    }
    update(document.hasFocus())
    const onVisibility = () => update(document.hasFocus())
    document.addEventListener('visibilitychange', onVisibility)
    let disposed = false
    let unlisten: (() => void) | undefined
    void getCurrentWindow()
      .onFocusChanged(({ payload }) => update(payload))
      .then((off) => {
        if (disposed) off()
        else unlisten = off
      })
      .catch(() => {})
    return () => {
      disposed = true
      document.removeEventListener('visibilitychange', onVisibility)
      unlisten?.()
    }
  }, [])

  return focusedRef
}

export function useWindowTitle(title: string): void {
  useEffect(() => {
    document.title = title
    void getCurrentWindow()
      .setTitle(title)
      .catch(() => {})
  }, [title])
}
