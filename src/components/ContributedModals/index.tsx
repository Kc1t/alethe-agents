import { modalContributions, useContributions } from '../../lib/plugins'
import { useUiStore } from '../../stores/uiStore'
import { PluginBoundary } from '../PluginBoundary'

/** Mounts the plugin modal whose id matches the open one, if any. */
export function ContributedModals() {
  const modals = useContributions(modalContributions)
  const openModal = useUiStore((state) => state.openModal)
  const closeModal = useUiStore((state) => state.closeModal)
  const active = modals.find((modal) => modal.id === openModal)
  if (!active) return null
  const Component = active.component
  return (
    <PluginBoundary
      key={active.id}
      pluginId={modalContributions.ownerOf(active.id)}
      surface={`modal:${active.id}`}
      fallback={null}
      onError={closeModal}
    >
      <Component />
    </PluginBoundary>
  )
}
