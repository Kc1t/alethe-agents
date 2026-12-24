import type { PluginManifest } from '../tauri'
import { PLUGIN_API_VERSION } from './constants'
import { grants, isValidCapability } from './permissions'

export const STARTUP_EVENT = 'onStartupFinished'
const VIEW_EVENT = 'onView:'
const COMMAND_EVENT = 'onCommand:'

export function activationEvents(manifest: PluginManifest): string[] {
  const declared = manifest.activation ?? []
  return declared.length > 0 ? declared : [STARTUP_EVENT]
}

/** Why the manifest cannot be used, or null when it can. */
export function validateManifest(manifest: PluginManifest): string | null {
  if (
    !Number.isInteger(manifest.apiVersion) ||
    manifest.apiVersion < 1 ||
    manifest.apiVersion > PLUGIN_API_VERSION
  ) {
    return `unsupported_api_version:${manifest.apiVersion}`
  }
  const invalid = manifest.capabilities.filter((capability) => !isValidCapability(capability))
  if (invalid.length > 0) return `invalid_capability:${invalid.join(',')}`

  const views = manifest.contributes?.views ?? []
  const commands = manifest.contributes?.commands ?? []
  if (views.length > 0 && !grants(manifest.capabilities, 'ui.sidebarTab')) {
    return `capability_denied:${manifest.id}:ui.sidebarTab`
  }
  if (commands.length > 0 && !grants(manifest.capabilities, 'ui.command')) {
    return `capability_denied:${manifest.id}:ui.command`
  }

  const viewIds = new Set(views.map((view) => view.id))
  const commandIds = new Set(commands.map((command) => command.id))
  for (const event of activationEvents(manifest)) {
    if (event === STARTUP_EVENT) continue
    if (event.startsWith(VIEW_EVENT)) {
      if (!viewIds.has(event.slice(VIEW_EVENT.length))) return `unknown_activation_target:${event}`
      continue
    }
    if (event.startsWith(COMMAND_EVENT)) {
      if (!commandIds.has(event.slice(COMMAND_EVENT.length))) {
        return `unknown_activation_target:${event}`
      }
      continue
    }
    return `unknown_activation_event:${event}`
  }
  return null
}
