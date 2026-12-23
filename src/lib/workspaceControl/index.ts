import { useProjectsStore } from '../../stores/projectsStore'
import {
  describeWork,
  openGrid,
  openProject,
  openTerminal,
  readScreen,
  resumeTerminal,
  sendMessage,
  suspendTerminals,
  wakePlanner,
} from './actions'
import { chatOf } from './chats'
import { workspaceSnapshot } from './snapshot'
import type { WorkspaceRequest } from './types'

/** Does what an agent asked of this window. What it throws is what the agent reads. */
export async function handleWorkspaceRequest(request: WorkspaceRequest): Promise<unknown> {
  // Before the saved file is read there are no projects, and changing them would lose it.
  if (!useProjectsStore.getState().hydrated) throw new Error('Alethe is still opening: try again')
  switch (request.kind) {
    case 'workspace':
      return workspaceSnapshot()
    case 'openProject':
      return openProject(request.folder, request.name)
    case 'openGrid':
      return openGrid(request.projectId, request.name)
    case 'describe':
      return describeWork(request.projectId, request.gridId, request.text)
    case 'openTerminal':
      return openTerminal(request)
    case 'send':
      return sendMessage(request.terminalId, request.message)
    case 'resume':
      return resumeTerminal(request.terminalId)
    case 'suspend':
      return suspendTerminals(request.terminalIds)
    case 'screen':
      return readScreen(request.terminalId)
    case 'chat':
      return chatOf(request.plannerId)
    case 'wake':
      return wakePlanner(request.plannerId, request.notice)
  }
}
