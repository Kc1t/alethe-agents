import { type PluginReload, reloadChatPlugins } from '../../lib/chat/reloadPlugins'
import type { TFunction } from '../../lib/i18n'
import { useChatStore } from '../../stores/chatStore'
import { useUiStore } from '../../stores/uiStore'
import type { SlashCommand } from './ChatComposer'

function reloadNotice(t: TFunction, result: PluginReload): { title: string; body: string } {
  switch (result.status) {
    case 'reloaded':
      return {
        title: t('chatMode.slash.pluginsReloaded'),
        body:
          result.errors > 0
            ? t('chatMode.slash.pluginsWithErrors', {
                count: result.plugins,
                errors: result.errors,
              })
            : t('chatMode.slash.pluginsActive', { count: result.plugins }),
      }
    case 'notRunning':
      return {
        title: t('chatMode.slash.pluginsReloaded'),
        body: t('chatMode.slash.pluginsNextMessage'),
      }
    case 'busy':
      return { title: t('chatMode.slash.pluginsFailed'), body: t('chatMode.slash.pluginsBusy') }
    case 'failed':
      return { title: t('chatMode.slash.pluginsFailed'), body: result.reason }
  }
}

/** `/reload-plugins`: reloads the live chat, then the command, subagent and MCP lists it shows. */
export function reloadPluginsCommand(
  t: TFunction,
  conversationId: string | null,
  cwd: string,
): SlashCommand {
  const reload = async (): Promise<void> => {
    const result: PluginReload = conversationId
      ? await reloadChatPlugins(conversationId)
      : { status: 'notRunning' }
    useUiStore.getState().pushToast(reloadNotice(t, result))
    if (result.status === 'reloaded' || result.status === 'notRunning') {
      await useChatStore.getState().loadCatalog(cwd, true)
    }
  }
  return {
    name: 'reload-plugins',
    description: t('chatMode.slash.reloadPlugins'),
    run: () => void reload(),
  }
}
