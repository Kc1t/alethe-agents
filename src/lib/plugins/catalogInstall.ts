import { pluginInstallFromCatalog } from '../tauri'
import { PLUGIN_API_VERSION } from './constants'
import { getPluginEntries, refreshLocalPlugins, setPluginEnabled } from './host'
import { grants } from './permissions'

/** How a plugin of the catalogue ended up after the person accepted what its listing shows. */
export type CatalogInstall =
  | { state: 'on' }
  | { state: 'failed'; error: string }
  /** It asks for more than the listing showed, so it stays off until the person sees this list. */
  | { state: 'asksMore'; capabilities: readonly string[] }

export async function turnOnInstalled(id: string): Promise<CatalogInstall> {
  await setPluginEnabled(id, true)
  const error = getPluginEntries().find((entry) => entry.manifest.id === id)?.error
  return error ? { state: 'failed', error } : { state: 'on' }
}

/**
 * Downloads a plugin and turns it on, in the one step the person agreed to.
 *
 * The listing is a label, and what the app enforces is the manifest inside the package. A yes to
 * the first only covers the second when it asks for nothing else.
 */
export async function installFromCatalog(
  id: string,
  accepted: readonly string[],
): Promise<CatalogInstall> {
  const { capabilities } = await pluginInstallFromCatalog(PLUGIN_API_VERSION, id)
  await refreshLocalPlugins()
  if (!capabilities.every((capability) => grants(accepted, capability))) {
    return { state: 'asksMore', capabilities }
  }
  return turnOnInstalled(id)
}

/** Replaces the files of a plugin that is already here. On or off, it stays as it was. */
export async function updateFromCatalog(id: string): Promise<void> {
  await pluginInstallFromCatalog(PLUGIN_API_VERSION, id)
  await refreshLocalPlugins()
}
