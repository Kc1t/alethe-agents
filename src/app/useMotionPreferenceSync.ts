import { useEffect } from 'react'

import { useProjectsStore } from '../stores/projectsStore'

/** Puts the Motion setting on the document root, where the stylesheets read it. */
export function useMotionPreferenceSync(hydrated: boolean): void {
  const motionPreference = useProjectsStore((s) => s.preferences.motionPreference)

  useEffect(() => {
    if (!hydrated) return
    document.documentElement.dataset.motion = motionPreference
  }, [hydrated, motionPreference])
}
