import { collectTerminalPtyIds } from '../lib/terminals/terminalFactory'
import { cleanupPtys } from '../lib/terminals/terminalLifecycle'
import type { Terminal } from '../lib/types'
import type { ProjectsState } from './projectsStore'
import type { SliceCtx } from './projectsStore.slices'

type ChatPanesSlice = Pick<ProjectsState, 'turnTerminalIntoChat'>

function chatPaneFrom(terminal: Terminal, conversationId: string): Terminal {
  return {
    id: terminal.id,
    name: terminal.name,
    cwd: terminal.cwd,
    tabs: [],
    activeTabId: '',
    disabled: false,
    laneVisible: true,
    lastUsedAt: Date.now(),
    kind: 'chat',
    chatConversationId: conversationId,
    ...(terminal.gridId ? { gridId: terminal.gridId } : {}),
    ...(terminal.customName ? { customName: true } : {}),
    ...(terminal.topbarPinned ? { topbarPinned: true } : {}),
    ...(terminal.orchestrate ? { orchestrate: true } : {}),
    ...(terminal.worktreeAgentId ? { worktreeAgentId: terminal.worktreeAgentId } : {}),
  }
}

export function createChatPanesSlice({ get, updateTerminal }: SliceCtx): ChatPanesSlice {
  return {
    turnTerminalIntoChat: (projectId, terminalId, conversationId) => {
      const terminal = get()
        .projects.find((project) => project.id === projectId)
        ?.terminals.find((item) => item.id === terminalId)
      if (!terminal || terminal.kind === 'chat') return
      cleanupPtys(collectTerminalPtyIds([terminal]))
      updateTerminal(projectId, terminalId, (current) => chatPaneFrom(current, conversationId))
    },
  }
}
