import { useState } from 'react'

import { openSample } from './openStarter'

/** Opens the sample project, one time per click. */
export function useOpenSample(): { opening: boolean; showSample: () => void } {
  const [opening, setOpening] = useState(false)
  const showSample = (): void => {
    setOpening(true)
    void openSample().finally(() => setOpening(false))
  }
  return { opening, showSample }
}
