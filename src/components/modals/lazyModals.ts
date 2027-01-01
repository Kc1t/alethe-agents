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
  import('./panes/AddBrowserModal').then((m) => m.AddBrowserModal),
)
export const AddContentModal = lazyNamed(() =>
  import('./project/AddContentModal').then((m) => m.AddContentModal),
)
export const AiUsageModal = lazyNamed(() =>
  import('./usage/AiUsageModal').then((m) => m.AiUsageModal),
)
export const CrashResumeModal = lazyNamed(() =>
  import('../CrashResumeModal').then((m) => m.CrashResumeModal),
)
export const EditGroupModal = lazyNamed(() =>
  import('./group/EditGroupModal').then((m) => m.EditGroupModal),
)
export const EditProjectModal = lazyNamed(() =>
  import('./project/EditProjectModal').then((m) => m.EditProjectModal),
)
export const FindJumpModal = lazyNamed(() =>
  import('./find/FindJumpModal').then((m) => m.FindJumpModal),
)
export const HandoffModal = lazyNamed(() =>
  import('./sessions/HandoffModal').then((m) => m.HandoffModal),
)
export const McpIntroModal = lazyNamed(() =>
  import('./mcp/McpIntroModal').then((m) => m.McpIntroModal),
)
export const McpManagerModal = lazyNamed(() =>
  import('./mcp/McpManagerModal').then((m) => m.McpManagerModal),
)
export const NewGroupModal = lazyNamed(() =>
  import('./group/NewGroupModal').then((m) => m.NewGroupModal),
)
export const NewProjectModal = lazyNamed(() =>
  import('./project/NewProjectModal').then((m) => m.NewProjectModal),
)
export const NewSubTabModal = lazyNamed(() =>
  import('./panes/NewSubTabModal').then((m) => m.NewSubTabModal),
)
export const NewTerminalModal = lazyNamed(() =>
  import('./panes/NewTerminalModal').then((m) => m.NewTerminalModal),
)
export const OnboardingModal = lazyNamed(() =>
  import('./onboarding/OnboardingModal').then((m) => m.OnboardingModal),
)
export const ProfilesModal = lazyNamed(() =>
  import('./preferences/ProfilesModal').then((m) => m.ProfilesModal),
)
export const ProjectGridModal = lazyNamed(() =>
  import('./project/ProjectGridModal').then((m) => m.ProjectGridModal),
)
export const ProjectGridManagerModal = lazyNamed(() =>
  import('./project/ProjectGridManagerModal').then((m) => m.ProjectGridManagerModal),
)
export const RecentChatsModal = lazyNamed(() =>
  import('./sessions/RecentChatsModal').then((m) => m.RecentChatsModal),
)
export const ResetCreditModal = lazyNamed(() =>
  import('./usage/ResetCreditModal').then((m) => m.ResetCreditModal),
)
export const SuspendGroupModal = lazyNamed(() =>
  import('./group/SuspendGroupModal').then((m) => m.SuspendGroupModal),
)
export const ThemePickerModal = lazyNamed(() =>
  import('./preferences/ThemePickerModal').then((m) => m.ThemePickerModal),
)
export const TopbarSettingsModal = lazyNamed(() =>
  import('./preferences/TopbarSettingsModal').then((m) => m.TopbarSettingsModal),
)
export const UpdateModal = lazyNamed(() =>
  import('./onboarding/UpdateModal').then((m) => m.UpdateModal),
)
export const WelcomeModal = lazyNamed(() =>
  import('./onboarding/WelcomeModal').then((m) => m.WelcomeModal),
)
export const LayoutDesignerModal = lazyNamed(() =>
  import('./panes/LayoutDesignerModal').then((m) => m.LayoutDesignerModal),
)
export const MemoryAnalyticsModal = lazyNamed(() =>
  import('./diagnostics/MemoryAnalyticsModal').then((m) => m.MemoryAnalyticsModal),
)
export const AuditModal = lazyNamed(() =>
  import('./diagnostics/AuditModal').then((m) => m.AuditModal),
)
export const FsBrowserModal = lazyNamed(() =>
  import('./shared/FsBrowserModal').then((m) => m.FsBrowserModal),
)
export const PluginMarketplaceModal = lazyNamed(() =>
  import('./plugins/PluginMarketplaceModal').then((m) => m.PluginMarketplaceModal),
)
export const PreferencesModal = lazyNamed(() =>
  import('./preferences/PreferencesModal').then((m) => m.PreferencesModal),
)
export const RemoteControlModal = lazyNamed(() =>
  import('./remote/RemoteControlModal').then((m) => m.RemoteControlModal),
)
export const SyncModal = lazyNamed(() => import('./sync/SyncModal').then((m) => m.SyncModal))

export const ReportModal = lazyNamed(() =>
  import('./diagnostics/ReportModal').then((m) => m.ReportModal),
)
export const HomeUsageModal = lazyNamed(() =>
  import('./usage/HomeUsageModal').then((m) => m.HomeUsageModal),
)

export const LearnAletheModal = lazyNamed(() =>
  import('./onboarding/LearnAletheModal').then((m) => m.LearnAletheModal),
)
