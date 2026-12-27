import { useLayoutEffect, useMemo, useRef } from 'react'

type Handlers = Record<string, (...args: never[]) => unknown>

// Identity never changes, while each call still runs the latest render's version
export function useStableHandlers<T extends Handlers>(handlers: T): T {
  const latest = useRef(handlers)
  useLayoutEffect(() => {
    latest.current = handlers
  })
  return useMemo(
    () =>
      Object.fromEntries(
        Object.keys(latest.current).map((name) => [
          name,
          (...args: never[]) => latest.current[name](...args),
        ]),
      ) as T,
    [],
  )
}
