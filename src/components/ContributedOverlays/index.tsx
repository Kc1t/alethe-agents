import { overlayContributions, useContributions } from '../../lib/plugins'
import { PluginBoundary } from '../PluginBoundary'

/** Mounts every overlay that an active plugin contributed. */
export function ContributedOverlays() {
  const overlays = useContributions(overlayContributions)
  return (
    <>
      {overlays.map(({ id, component: Overlay }) => (
        // An overlay sits on top of the whole window, so a failing one must vanish, not cover it.
        <PluginBoundary
          key={id}
          pluginId={overlayContributions.ownerOf(id)}
          surface={`overlay:${id}`}
          fallback={null}
        >
          <Overlay />
        </PluginBoundary>
      ))}
    </>
  )
}
