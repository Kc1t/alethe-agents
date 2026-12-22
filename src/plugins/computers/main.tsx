import type { PluginContext, PluginModule } from '../../lib/plugins'
import {
  turnOffForLinkedComputers,
  turnOnForLinkedComputers,
} from '../../lib/remote/linkedRemoteControl'
import { setLinkedComputersActive } from '../../lib/tauri'
import { useProjectsStore } from '../../stores/projectsStore'
import { ComputersModal } from './ComputersModal'
import { ComputersSidebar } from './ComputersSidebar'
import {
  COMPUTERS_COMMAND_ID,
  COMPUTERS_MODAL_ID,
  COMPUTERS_OVERLAY_ID,
  COMPUTERS_VIEW_ID,
} from './manifest'
import { RequestNotice } from './RequestNotice'
import { useComputersStore } from './store'

/** Emitted by `src-tauri/src/remote/computers/app.rs`. */
const COMPUTERS_EVENTS = {
  /** A link was made or removed, here or by the other side. */
  changed: 'computers-changed',
  linked: 'computers-linked',
  /** Someone was found or left, or a request moved on. */
  desk: 'computers-desk-changed',
} as const

const plugin: PluginModule = {
  async activate(context: PluginContext) {
    const { refresh, refreshDesk } = useComputersStore.getState()
    context.registerView(COMPUTERS_VIEW_ID, ComputersSidebar)
    context.contributes.modal({ id: COMPUTERS_MODAL_ID, component: ComputersModal })
    context.contributes.overlay({ id: COMPUTERS_OVERLAY_ID, component: RequestNotice })
    context.registerCommand(COMPUTERS_COMMAND_ID, () => context.ui.openModal(COMPUTERS_MODAL_ID))
    context.listen(COMPUTERS_EVENTS.changed, () => void refresh())
    context.listen(COMPUTERS_EVENTS.desk, () => void refreshDesk())
    context.listen(COMPUTERS_EVENTS.linked, () => void turnOnForLinkedComputers())

    // Last, so a plugin that failed to start never leaves this computer reachable.
    await setLinkedComputersActive(true)
    void refreshDesk()
    if (useProjectsStore.getState().hydrated) void turnOnForLinkedComputers()
  },

  // The links stay stored: turning the plugin on again needs no new link.
  async deactivate() {
    await setLinkedComputersActive(false)
    await turnOffForLinkedComputers()
    useComputersStore.getState().reset()
  },
}

export default plugin
