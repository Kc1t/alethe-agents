/** Conversation, pane and draft actions of the chat store. */

import { agentLabel } from '../lib/agents/agentProviders'
import { handoffContext, titleFromPrompt } from '../lib/chat/chatStream'
import { getLocale, translate } from '../lib/i18n'
import { chatStop } from '../lib/tauri'
import type { ChatConversation } from '../lib/types'
import { approvalsSkippedBy, switchesLive } from './chatStore.approvals'
import {
  AGENT_KEY,
  DEFAULT_MODEL,
  MAX_PANES,
  PERMISSION_CYCLE,
  WIDE_KEY,
} from './chatStore.constants'
import type { ChatSliceCtx } from './chatStore.engine'
import { newestOpus, newId, paneConversation, writePreference } from './chatStore.helpers'
import { withoutKey } from './chatStore.records'
import { acpLinks, detach, processes, starting } from './chatStore.runtime'
import type { ChatState } from './chatStore.types'

type ConversationsSlice = Pick<
  ChatState,
  | 'newConversation'
  | 'createConversation'
  | 'bindGridPane'
  | 'select'
  | 'focusPane'
  | 'split'
  | 'closePane'
  | 'remove'
  | 'setDraftTarget'
  | 'setDraftAgent'
  | 'continueElsewhere'
  | 'spinOff'
  | 'openBeside'
  | 'dismissOffer'
  | 'setModel'
  | 'setEffort'
  | 'setPermissionMode'
  | 'cycleMode'
  | 'toggleWide'
>

export function createConversationsSlice({
  set,
  get,
  update,
  scheduleSave,
  deliverTurn,
  paneShowing,
  claudeControl,
  openInFocused,
}: ChatSliceCtx): ConversationsSlice {
  return {
    newConversation: (pane) => {
      if (typeof pane === 'string') {
        const current = get().conversations.find((conv) => conv.id === get().gridPanes[pane])
        const id = get().createConversation({
          agent: current?.agent ?? get().draftAgent,
          model: current?.model,
          cwd: current?.cwd ?? '',
          projectId: current?.projectId ?? null,
        })
        get().bindGridPane(pane, id)
        return
      }
      if (pane !== undefined) set({ focusedPane: pane })
      openInFocused(null)
    },

    createConversation: ({ agent, model, cwd, projectId, permissionMode, starter }) => {
      const id = newId()
      const now = Date.now()
      const conv: ChatConversation = {
        id,
        agent,
        title: translate(getLocale(), 'chatMode.new'),
        untitled: true,
        cwd,
        projectId,
        model: model ?? (agent === get().draftAgent ? get().draftModel : DEFAULT_MODEL[agent]),
        permissionMode: permissionMode ?? get().draftPermissionMode,
        sessionId: null,
        createdAt: now,
        updatedAt: now,
        messages: [],
        ...(starter ? { starter } : {}),
      }
      set((state) => ({ conversations: [conv, ...state.conversations] }))
      scheduleSave()
      return id
    },

    bindGridPane: (key, conversationId) =>
      set((state) => {
        if (conversationId === null) {
          if (!(key in state.gridPanes)) return state
          const { [key]: _gone, ...gridPanes } = state.gridPanes
          return { gridPanes }
        }
        if (state.gridPanes[key] === conversationId) return state
        return { gridPanes: { ...state.gridPanes, [key]: conversationId } }
      }),

    select: (id) => openInFocused(id),

    focusPane: (pane) => {
      if (get().focusedPane !== pane) set({ focusedPane: pane })
    },

    split: () =>
      set((state) => {
        if (state.panes.length >= MAX_PANES) return state
        return { panes: [...state.panes, null], focusedPane: state.panes.length }
      }),

    closePane: (pane) =>
      set((state) => {
        const focused = state.focusedPane
        if (typeof pane === 'string') return state
        if (state.panes.length <= 1) return state
        const panes = state.panes.filter((_, index) => index !== pane)
        return {
          panes,
          focusedPane:
            typeof focused === 'string'
              ? focused
              : Math.min(focused > pane ? focused - 1 : focused, panes.length - 1),
          errors: {},
        }
      }),

    remove: (id) => {
      const pending = starting.get(id)
      if (pending) pending.cancelled = true
      if (processes.has(id)) {
        detach(id)
        void chatStop(id)
      }
      set((state) => ({
        conversations: state.conversations.filter((conv) => conv.id !== id),
        panes: state.panes.map((pane) => (pane === id ? null : pane)),
        gridPanes: Object.fromEntries(
          Object.entries(state.gridPanes).map(([key, pane]) => [key, pane === id ? null : pane]),
        ),
        live: withoutKey(state.live, id),
        approvals: withoutKey(state.approvals, id),
        queued: withoutKey(state.queued, id),
      }))
      scheduleSave()
    },

    setDraftTarget: (target) => set({ draftTarget: target }),

    setDraftAgent: (agent, model) => {
      writePreference(AGENT_KEY, agent)
      const fallback =
        (agent === 'claude' ? newestOpus(get().claudeModels) : undefined) ?? DEFAULT_MODEL[agent]
      set({ draftAgent: agent, draftModel: model ?? fallback, draftEffort: '' })
      if (agent === 'codex') void get().loadCodexModels()
      else if (agent === 'opencode') void get().loadOpenCodeModels()
      else void get().loadClaudeModels()
    },

    continueElsewhere: (id, agent, model) => {
      const source = get().conversations.find((conv) => conv.id === id)
      if (!source) return
      const now = Date.now()
      const conv: ChatConversation = {
        id: newId(),
        agent,
        title: source.title,
        cwd: source.cwd,
        projectId: source.projectId,
        model,
        permissionMode: source.permissionMode,
        sessionId: null,
        createdAt: now,
        updatedAt: now,
        messages: [],
        handoff: {
          fromId: source.id,
          fromAgent: source.agent,
          fromTitle: source.title,
          context: handoffContext(source, agentLabel(source.agent)),
        },
      }
      set((state) => ({
        conversations: [conv, ...state.conversations],
        panes: state.panes.map((pane) => (pane === id ? conv.id : pane)),
        gridPanes: Object.fromEntries(
          Object.entries(state.gridPanes).map(([key, pane]) => [key, pane === id ? conv.id : pane]),
        ),
      }))
      if (paneShowing(conv.id) === null) openInFocused(conv.id)
      scheduleSave()
    },

    spinOff: (sourceId, toolId, offer) => {
      const source = get().conversations.find((conv) => conv.id === sourceId)
      const brief = offer.brief.trim()
      if (!source || !brief || source.offers?.[toolId] !== undefined) return null
      const agent = offer.agent ?? source.agent
      const same = agent === source.agent
      const now = Date.now()
      const conv: ChatConversation = {
        id: newId(),
        agent,
        title: offer.title.trim() || titleFromPrompt(brief),
        cwd: source.cwd,
        projectId: source.projectId,
        model: same ? source.model : DEFAULT_MODEL[agent],
        effort: same ? source.effort : undefined,
        permissionMode: source.permissionMode,
        sessionId: null,
        createdAt: now,
        updatedAt: now,
        messages: [],
        handoff: {
          fromId: source.id,
          fromAgent: source.agent,
          fromTitle: source.title,
          context: '',
          delivered: true,
        },
      }
      set((state) => ({
        conversations: [
          conv,
          ...state.conversations.map((item) =>
            item.id === sourceId
              ? { ...item, offers: { ...item.offers, [toolId]: conv.id } }
              : item,
          ),
        ],
      }))
      scheduleSave()
      void deliverTurn(conv.id, brief, [])
      return conv.id
    },

    openBeside: (sourceId, id) =>
      set((state) => {
        const already = state.panes.indexOf(id)
        if (already >= 0) return { focusedPane: already }
        if (state.panes.length < MAX_PANES) {
          return { panes: [...state.panes, id], focusedPane: state.panes.length }
        }
        const slot = state.panes.findIndex((pane) => pane !== sourceId)
        const panes = [...state.panes]
        panes[slot] = id
        return { panes, focusedPane: slot }
      }),

    dismissOffer: (sourceId, toolId) => {
      update(sourceId, (conv, live) => ({
        conv: { ...conv, offers: { ...conv.offers, [toolId]: null } },
        live,
      }))
    },

    setModel: (pane, model) => {
      const id = paneConversation(get(), pane)
      if (!id) {
        set({ draftModel: model, draftEffort: '' })
        return
      }
      const current = get().conversations.find((conv) => conv.id === id)
      if (current?.agent === 'opencode') {
        // Asked for again even when it is the same: the agent may have left it by itself
        const link = acpLinks.get(id)
        if (link) link.model = null
        update(id, (conv, live) => ({
          conv: { ...conv, model, effort: undefined, resolvedModel: undefined },
          live,
        }))
        return
      }
      const effortBefore = current?.effort
      update(id, (conv, live) => ({ conv: { ...conv, model, effort: undefined }, live }))
      if (effortBefore) return
      void claudeControl(id, { subtype: 'set_model', model }).then((applied) => {
        const running = processes.get(id)
        if (applied && running) running.model = model
      })
    },

    setEffort: (pane, effort) => {
      const id = paneConversation(get(), pane)
      if (!id) {
        set({ draftEffort: effort })
        return
      }
      update(id, (conv, live) => ({ conv: { ...conv, effort: effort || undefined }, live }))
    },

    setPermissionMode: (pane, mode) => {
      const id = paneConversation(get(), pane)
      if (!id) {
        set({ draftPermissionMode: mode })
        return
      }
      update(id, (conv, live) => ({ conv: { ...conv, permissionMode: mode }, live }))
      for (const approval of approvalsSkippedBy(mode, get().approvals[id] ?? []))
        void get().answerApproval(id, approval.requestId, { decision: 'allow' })
      if (!switchesLive(mode)) return
      void claudeControl(id, { subtype: 'set_permission_mode', mode }).then((applied) => {
        const running = processes.get(id)
        if (applied && running) running.permissionMode = mode
      })
    },

    cycleMode: (pane) => {
      const id = paneConversation(get(), pane)
      const current = id
        ? get().conversations.find((conv) => conv.id === id)?.permissionMode
        : get().draftPermissionMode
      const index = PERMISSION_CYCLE.indexOf(current ?? 'acceptEdits')
      get().setPermissionMode(pane, PERMISSION_CYCLE[(index + 1) % PERMISSION_CYCLE.length])
    },

    toggleWide: () => {
      const wide = !get().wide
      writePreference(WIDE_KEY, wide ? '1' : '0')
      set({ wide })
    },
  }
}
