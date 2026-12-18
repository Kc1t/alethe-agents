import { type ReactElement, type ReactNode, Suspense, useState } from 'react'

import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'

type ModalSlotProps = {
  /** The `openModal` value that shows this modal. */
  kind: string
  /**
   * Keep the modal mounted after it first opens, so it keeps its state and plays its closing
   * animation like a modal that is always mounted. Otherwise it unmounts as soon as it closes.
   */
  keepMounted?: boolean
  children: ReactNode
}

/**
 * Renders a lazily loaded modal only once it is needed. A modal that has never been opened costs
 * nothing: its code is not loaded at startup and it does not re-render on store changes.
 */
export function ModalSlot({
  kind,
  keepMounted = false,
  children,
}: ModalSlotProps): ReactElement | null {
  const open = useUiStore((s) => s.openModal === kind)
  const [opened, setOpened] = useState(open)
  // Adjusting state during render: React re-renders this component before committing.
  if (open && !opened) setOpened(true)
  if (!(keepMounted ? opened : open)) return null
  return <Suspense fallback={null}>{children}</Suspense>
}

type OnboardingSlotProps = {
  children: ReactNode
}

/** Loads the first-launch flow only on a hydrated store whose onboarding is not done. */
export function OnboardingSlot({ children }: OnboardingSlotProps): ReactElement | null {
  const hydrated = useProjectsStore((s) => s.hydrated)
  const onboardingDone = useProjectsStore((s) => s.preferences.onboardingDone)
  if (!hydrated || onboardingDone) return null
  return <Suspense fallback={null}>{children}</Suspense>
}
