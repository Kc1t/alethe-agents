import type { PluginContext, PluginModule } from '../../lib/plugins'
import { ESCRITORIO_MODAL_ID } from './manifest'
import { createOfficeModal } from './OfficeModal'
import { contextSource } from './source'

const plugin: PluginModule = {
  activate(context: PluginContext) {
    context.contributes.modal({
      id: ESCRITORIO_MODAL_ID,
      component: createOfficeModal(contextSource(context)),
    })
    context.registerCommand('escritorio.open', () => {
      context.ui.openModal(ESCRITORIO_MODAL_ID)
    })
  },
}

export default plugin
