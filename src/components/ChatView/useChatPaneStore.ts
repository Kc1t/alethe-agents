import { useShallow } from 'zustand/react/shallow'

import { IDLE_LIVE } from '../../lib/chat/chatStream'
import type { ChatApproval } from '../../lib/types'
import {
  type ChatPaneKey,
  paneConversation,
  type QueuedMessage,
  useChatStore,
} from '../../stores/chatStore'
import { conversationById, knownSessionIds } from '../../stores/chatStore.records'

const NO_QUEUE: QueuedMessage[] = []
const NO_APPROVALS: ChatApproval[] = []

export function useChatPaneState(pane: ChatPaneKey, embedded: boolean) {
  return useChatStore(
    useShallow((s) => ({
      id: paneConversation(s, pane),
      paneCount: embedded ? 1 : s.panes.length,
      focused: s.focusedPane === pane,
      conv: conversationById(s.conversations, paneConversation(s, pane)),
      live: s.live[paneConversation(s, pane) ?? ''] ?? IDLE_LIVE,
      knownSessions: knownSessionIds(s.conversations),
      draftAgent: s.draftAgent,
      claudeModels: s.claudeModels,
      codexModels: s.codexModels,
      openCodeModels: s.openCodeModels,
      openCodeFreeway: s.openCodeFreeway,
      openCodeEfforts: s.openCodeEfforts,
      openCodeCommands: s.openCodeCommands,
      draftModel: s.draftModel,
      draftEffort: s.draftEffort,
      draftPermissionMode: s.draftPermissionMode,
      draftTarget: s.draftTarget,
      error: s.errors[pane] ?? null,
      wide: s.wide,
      catalogs: s.catalogs,
      codexSkills: s.codexSkills,
      files: s.fileIndex,
      queued: s.queued[paneConversation(s, pane) ?? ''] ?? NO_QUEUE,
      approvals: s.approvals[paneConversation(s, pane) ?? ''] ?? NO_APPROVALS,
      composerInsert: s.composerInsert?.pane === pane ? s.composerInsert : null,
    })),
  )
}

export function useChatPaneActions() {
  return useChatStore(
    useShallow((s) => ({
      send: s.send,
      interrupt: s.interrupt,
      setModel: s.setModel,
      setEffort: s.setEffort,
      setPermissionMode: s.setPermissionMode,
      setDraftTarget: s.setDraftTarget,
      setDraftAgent: s.setDraftAgent,
      loadCodexModels: s.loadCodexModels,
      loadClaudeModels: s.loadClaudeModels,
      loadOpenCodeModels: s.loadOpenCodeModels,
      refreshOpenCodeModels: s.refreshOpenCodeModels,
      focusPane: s.focusPane,
      insertIntoComposer: s.insertIntoComposer,
      split: s.split,
      closePane: s.closePane,
      toggleWide: s.toggleWide,
      release: s.release,
      reclaim: s.reclaim,
      rename: s.rename,
      compactCodex: s.compactCodex,
      continueSession: s.continueSession,
      continueElsewhere: s.continueElsewhere,
      select: s.select,
      newConversation: s.newConversation,
      loadCatalog: s.loadCatalog,
      loadCodexSkills: s.loadCodexSkills,
      loadFiles: s.loadFiles,
      unqueue: s.unqueue,
      sendQueued: s.sendQueued,
      answerApproval: s.answerApproval,
      rewind: s.rewind,
      cycleMode: s.cycleMode,
    })),
  )
}

export type ChatPaneState = ReturnType<typeof useChatPaneState>
export type ChatPaneActions = ReturnType<typeof useChatPaneActions>
