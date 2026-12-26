import { enableOrchestratorFeature } from '../../lib/orchestrator/orchestratorUsageAccess'
import type { ReleaseAction } from '../../lib/platform/releasePages/releasePage.types'
import { sidebarTabContributions } from '../../lib/plugins'
import { revealContributedView } from '../../lib/plugins/navigation'
import { openChatPane } from '../../lib/sessions/quickSessions'
import { useChatStore } from '../../stores/chatStore'
import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import { saveChatDraft } from '../ChatView/chatDrafts'
import { openSample } from '../modals/onboarding/openStarter'

/** A new conversation with the command written, for the person to say what they need. */
async function tryOrchestrate(): Promise<void> {
  enableOrchestratorFeature()
  const projectId = useProjectsStore.getState().activeProjectId
  await useChatStore.getState().load()
  const pane = projectId ? openChatPane(projectId) : null
  if (!pane) return openSample()
  saveChatDraft(`${pane.paneId}:${pane.conversationId}`, '/orchestrate ')
}

function openSourceControl(): void {
  const view = sidebarTabContributions.get('git')
  if (view) revealContributedView(view)
  else useUiStore.getState().openModal_('preferences', { category: 'plugins' })
}

export function runReleaseAction(action: ReleaseAction): void {
  if (action === 'orchestrate') void tryOrchestrate()
  else if (action === 'sample') void openSample()
  else if (action === 'sourceControl') openSourceControl()
  else useUiStore.getState().openModal_('preferences', { category: 'orchestration' })
}
