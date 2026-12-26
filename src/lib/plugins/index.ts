import { useSyncExternalStore } from 'react'

import { getPluginEntries, subscribePlugins } from './host'
import type { PluginRuntimeEntry } from './types'

export { PLUGIN_API_VERSION } from './constants'
export {
  activateForView,
  ensureActivated,
  getPluginEntries,
  initPluginHost,
  refreshLocalPlugins,
  reportPluginCrash,
  runCommand,
  setPluginEnabled,
  subscribePlugins,
} from './host'
export { isKnownPluginIcon, pluginIcon } from './icons'
export { commandLabel, sidebarTabLabel, sidebarTabPanelLabel } from './labels'
export {
  applyGitControlDefaults,
  applyLegacyPluginMigrations,
  GIT_CONTROL_PLUGIN_ID,
  JEV_PLUGIN_ID,
  recordLegacyGitFlag,
  recordLegacyTodosFlag,
  TODOS_PLUGIN_ID,
} from './legacyMigration'
export type { AletheGlobal } from './localTransport'
export { activationEvents } from './manifestCheck'
export { canInvoke, capabilityMatches, grants, isValidCapability } from './permissions'
export {
  commandContributions,
  ContributionList,
  modalContributions,
  overlayContributions,
  paneContributions,
  settingsContributions,
  sidebarTabContributions,
  themeContributions,
  useContributions,
} from './registry'
export type { PluginStorage } from './storage'
export { requiresTrustConfirmation } from './trust'
export type {
  AgentHookEvent,
  AgentPermissionBehavior,
  AgentPermissionReleased,
  AgentToolSummary,
  AgentTranscript,
  AgentTranscriptMessage,
  CommandContribution,
  Disposable,
  ModalContribution,
  OpenAgentTerminalOptions,
  OverlayContribution,
  PaneContribution,
  PaneProps,
  PluginAgents,
  PluginAppearance,
  PluginContext,
  PluginModule,
  PluginRuntimeEntry,
  PluginSource,
  PluginTerminals,
  PluginToast,
  PluginVoice,
  PluginWorkspace,
  SettingsCategory,
  SettingsContribution,
  SidebarSide,
  SidebarTabContribution,
  SidebarTabProps,
  TerminalExit,
  TerminalSession,
  TerminalSessionStatus,
  TerminalSubmitError,
  TerminalSubmitErrorCode,
  ThemeContribution,
  VoiceCapturedAudio,
  VoiceCloudProvider,
  VoiceHudPlacement,
  VoiceHudPosition,
  VoiceHudRect,
  VoiceInputDevice,
  VoiceModelState,
  VoiceNativeLocale,
  VoicePrefetchOptions,
  VoicePrepareOptions,
  VoiceProgressEvent,
  VoiceProviderCatalog,
  VoiceShortcutEvent,
  VoiceSpeakOptions,
  VoiceSttProvider,
  VoiceTranscribeOptions,
  VoiceTranscriptionOptions,
  VoiceTtsProvider,
  VoiceTtsVoice,
  VoiceUtteranceEvent,
  VoiceVadStatus,
  VoiceVoicesOptions,
  WorkspaceAgent,
  WorkspaceProject,
  WorkspaceSnapshot,
  WorkspaceTerminal,
} from './types'

export function usePlugins(): readonly PluginRuntimeEntry[] {
  return useSyncExternalStore(subscribePlugins, getPluginEntries, getPluginEntries)
}

/** True when an enabled plugin asks for voice: the mic, the voice settings and the voice engine
 * exist only then. */
export function hasVoicePlugin(entries: readonly PluginRuntimeEntry[]): boolean {
  return entries.some(
    (entry) => entry.enabled && entry.manifest.capabilities.some((cap) => cap.startsWith('voice')),
  )
}

export function useHasVoicePlugin(): boolean {
  return hasVoicePlugin(usePlugins())
}
