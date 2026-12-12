import { type ComponentType, lazy, type LazyExoticComponent } from 'react'

/**
 * Modals the shell renders through `ModalSlot`, loaded on first use instead of at startup.
 * Each `import()` becomes its own chunk.
 */
function lazyNamed<T extends ComponentType<object>>(
  load: () => Promise<T>,
): LazyExoticComponent<T> {
  return lazy(async () => ({ default: await load() }))
}

export const AddBrowserModal = lazyNamed(() =>
  import('./AddBrowserModal').then((m) => m.AddBrowserModal),
)
export const AddContentModal = lazyNamed(() =>
  import('./AddContentModal').then((m) => m.AddContentModal),
)
export const AiUsageModal = lazyNamed(() => import('./AiUsageModal').then((m) => m.AiUsageModal))
export const EditGroupModal = lazyNamed(() =>
  import('./EditGroupModal').then((m) => m.EditGroupModal),
)
export const EditProjectModal = lazyNamed(() =>
  import('./EditProjectModal').then((m) => m.EditProjectModal),
)
export const FindJumpModal = lazyNamed(() => import('./FindJumpModal').then((m) => m.FindJumpModal))
export const HandoffModal = lazyNamed(() => import('./HandoffModal').then((m) => m.HandoffModal))
export const McpIntroModal = lazyNamed(() => import('./McpIntroModal').then((m) => m.McpIntroModal))
export const McpManagerModal = lazyNamed(() =>
  import('./McpManagerModal').then((m) => m.McpManagerModal),
)
export const NewGroupModal = lazyNamed(() => import('./NewGroupModal').then((m) => m.NewGroupModal))
export const NewProjectModal = lazyNamed(() =>
  import('./NewProjectModal').then((m) => m.NewProjectModal),
)
export const NewSubTabModal = lazyNamed(() =>
  import('./NewSubTabModal').then((m) => m.NewSubTabModal),
)
export const NewTerminalModal = lazyNamed(() =>
  import('./NewTerminalModal').then((m) => m.NewTerminalModal),
)
export const OnboardingModal = lazyNamed(() =>
  import('./OnboardingModal').then((m) => m.OnboardingModal),
)
export const ProfilesModal = lazyNamed(() => import('./ProfilesModal').then((m) => m.ProfilesModal))
export const ProjectGridModal = lazyNamed(() =>
  import('./ProjectGridModal').then((m) => m.ProjectGridModal),
)
export const ProjectGridManagerModal = lazyNamed(() =>
  import('./ProjectGridManagerModal').then((m) => m.ProjectGridManagerModal),
)
export const RecentChatsModal = lazyNamed(() =>
  import('./RecentChatsModal').then((m) => m.RecentChatsModal),
)
export const ResetCreditModal = lazyNamed(() =>
  import('./ResetCreditModal').then((m) => m.ResetCreditModal),
)
export const SuspendGroupModal = lazyNamed(() =>
  import('./SuspendGroupModal').then((m) => m.SuspendGroupModal),
)
export const ThemePickerModal = lazyNamed(() =>
  import('./ThemePickerModal').then((m) => m.ThemePickerModal),
)
export const TopbarSettingsModal = lazyNamed(() =>
  import('./TopbarSettingsModal').then((m) => m.TopbarSettingsModal),
)
export const UpdateModal = lazyNamed(() => import('./UpdateModal').then((m) => m.UpdateModal))
export const WelcomeModal = lazyNamed(() => import('./WelcomeModal').then((m) => m.WelcomeModal))
export const LayoutDesignerModal = lazyNamed(() =>
  import('./LayoutDesignerModal').then((m) => m.LayoutDesignerModal),
)
export const MemoryAnalyticsModal = lazyNamed(() =>
  import('./MemoryAnalyticsModal').then((m) => m.MemoryAnalyticsModal),
)
export const AuditModal = lazyNamed(() => import('./AuditModal').then((m) => m.AuditModal))
export const FsBrowserModal = lazyNamed(() =>
  import('./FsBrowserModal').then((m) => m.FsBrowserModal),
)
export const PluginMarketplaceModal = lazyNamed(() =>
  import('./PluginMarketplaceModal').then((m) => m.PluginMarketplaceModal),
)
export const PreferencesModal = lazyNamed(() =>
  import('./PreferencesModal').then((m) => m.PreferencesModal),
)
export const RemoteControlModal = lazyNamed(() =>
  import('./RemoteControlModal').then((m) => m.RemoteControlModal),
)
export const SyncModal = lazyNamed(() => import('./SyncModal').then((m) => m.SyncModal))
export const WhatsNewModal = lazyNamed(() => import('./WhatsNewModal').then((m) => m.WhatsNewModal))
