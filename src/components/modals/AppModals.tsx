import type { ReactElement } from 'react'

import { CRASH_RESUME_MODAL } from '../../stores/crashResumeStore'
import { ContributedModals } from '../ContributedModals'
import { ErrorBoundary } from '../ErrorBoundary'
import * as Modals from './lazyModals'
import { ModalSlot, OnboardingSlot } from './ModalSlot'

/**
 * Every shell modal. Each one loads and mounts the first time it opens, so this component never
 * re-renders the shell when a modal opens or closes.
 */
export function AppModals(): ReactElement {
  return (
    <ErrorBoundary label="modals">
      <ModalSlot kind="learnAlethe">
        <Modals.LearnAletheModal />
      </ModalSlot>
      <ModalSlot kind="report">
        <Modals.ReportModal />
      </ModalSlot>
      <ModalSlot kind="homeUsage">
        <Modals.HomeUsageModal />
      </ModalSlot>
      <ModalSlot kind="newProject" keepMounted>
        <Modals.NewProjectModal />
      </ModalSlot>
      <ModalSlot kind="newGroup" keepMounted>
        <Modals.NewGroupModal />
      </ModalSlot>
      <ModalSlot kind="editGroup" keepMounted>
        <Modals.EditGroupModal />
      </ModalSlot>
      <ModalSlot kind="editProject" keepMounted>
        <Modals.EditProjectModal />
      </ModalSlot>
      <ModalSlot kind="newTerminal">
        <Modals.NewTerminalModal />
      </ModalSlot>
      <ModalSlot kind="addContent" keepMounted>
        <Modals.AddContentModal />
      </ModalSlot>
      <ModalSlot kind="addBrowser" keepMounted>
        <Modals.AddBrowserModal />
      </ModalSlot>
      <ModalSlot kind="newSubTab" keepMounted>
        <Modals.NewSubTabModal />
      </ModalSlot>
      <ModalSlot kind="preferences">
        <Modals.PreferencesModal />
      </ModalSlot>
      <ModalSlot kind="pluginMarketplace">
        <Modals.PluginMarketplaceModal />
      </ModalSlot>
      <ModalSlot kind="profiles">
        <Modals.ProfilesModal />
      </ModalSlot>
      <ModalSlot kind="sync">
        <Modals.SyncModal />
      </ModalSlot>
      <ModalSlot kind="findJump">
        <Modals.FindJumpModal />
      </ModalSlot>
      <OnboardingSlot>
        <Modals.OnboardingModal />
      </OnboardingSlot>
      <ModalSlot kind="welcome" keepMounted>
        <Modals.WelcomeModal />
      </ModalSlot>
      <ModalSlot kind="layoutDesigner">
        <Modals.LayoutDesignerModal />
      </ModalSlot>
      <ModalSlot kind="suspendGroup">
        <Modals.SuspendGroupModal />
      </ModalSlot>
      <ModalSlot kind="projectGrid" keepMounted>
        <Modals.ProjectGridModal />
      </ModalSlot>
      <ModalSlot kind="projectGridManager" keepMounted>
        <Modals.ProjectGridManagerModal />
      </ModalSlot>
      <ModalSlot kind="resetCredit" keepMounted>
        <Modals.ResetCreditModal />
      </ModalSlot>
      <ModalSlot kind="memoryAnalytics">
        <Modals.MemoryAnalyticsModal />
      </ModalSlot>
      <ModalSlot kind="themePicker" keepMounted>
        <Modals.ThemePickerModal />
      </ModalSlot>
      <ModalSlot kind="topbarSettings" keepMounted>
        <Modals.TopbarSettingsModal />
      </ModalSlot>
      <ModalSlot kind="aiUsage" keepMounted>
        <Modals.AiUsageModal />
      </ModalSlot>
      <ModalSlot kind="updateAvailable" keepMounted>
        <Modals.UpdateModal />
      </ModalSlot>
      <ModalSlot kind="recentChats">
        <Modals.RecentChatsModal />
      </ModalSlot>
      <ModalSlot kind="handoff">
        <Modals.HandoffModal />
      </ModalSlot>
      <ModalSlot kind={CRASH_RESUME_MODAL}>
        <Modals.CrashResumeModal />
      </ModalSlot>
      <ModalSlot kind="mcpManager" keepMounted>
        <Modals.McpManagerModal />
      </ModalSlot>
      <ContributedModals />
      <ModalSlot kind="mcpIntro" keepMounted>
        <Modals.McpIntroModal />
      </ModalSlot>
      <ModalSlot kind="remoteControl">
        <Modals.RemoteControlModal />
      </ModalSlot>
      <ModalSlot kind="audit">
        <Modals.AuditModal />
      </ModalSlot>
      <ModalSlot kind="fsBrowser">
        <Modals.FsBrowserModal />
      </ModalSlot>
    </ErrorBoundary>
  )
}
