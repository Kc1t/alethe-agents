import { lazy, type ReactElement, Suspense } from 'react'

// A detached orchestration board loads only its own code, so the main window never downloads it.
const OrchestrationWindow = lazy(() =>
  import('./OrchestrationWindow').then((m) => ({ default: m.OrchestrationWindow })),
)

export function OrchestrationWindowRoot({ terminalId }: { terminalId: string }): ReactElement {
  return (
    <Suspense fallback={null}>
      <OrchestrationWindow terminalId={terminalId} />
    </Suspense>
  )
}
