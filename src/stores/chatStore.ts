import { create } from 'zustand'

import { type ChatLive, modelLabel } from '../lib/chat/chatStream'
import { scanSkills } from '../lib/skills/skillsScan'
import {
  chatClaudeCatalog,
  chatClaudeModels,
  chatListFiles,
  chatStop,
  discoverProviderModels,
  openCodeFreewayInUse,
  orchestratorCodexModels,
} from '../lib/tauri'
import type { ChatAgent, ChatConversation } from '../lib/types'
import {
  AGENT_KEY,
  CHAT_AGENTS,
  DEFAULT_MODEL,
  MODEL_LIST_MAX_AGE_MS,
  WIDE_KEY,
} from './chatStore.constants'
import { createConversationsSlice } from './chatStore.conversationsSlice'
import { type ChatSliceCtx, createChatEngine } from './chatStore.engine'
import { liveOf, newestOpus, readPreference } from './chatStore.helpers'
import {
  loadChatStore,
  messagesLoader,
  messagesOnDisk,
  saveConversations,
  withoutSavedMessages,
} from './chatStore.persistence'
import { withConversation } from './chatStore.records'
import { withFileIndexEntry } from './chatStore.retention'
import { acpLinks, detach, processes } from './chatStore.runtime'
import { createSaveSchedule, type SaveUrgency } from './chatStore.saveSchedule'
import { type ConversationChange, createStreamQueue } from './chatStore.streamQueue'
import { createTurnsSlice } from './chatStore.turnsSlice'
import type { ChatSessionImport, ChatState } from './chatStore.types'
import { useProjectsStore } from './projectsStore'
import { useUiStore } from './uiStore'

export { CHAT_AGENTS, DEFAULT_MODEL, PERMISSION_CYCLE } from './chatStore.constants'
export { chatPlannerId, mentionedSkills, paneConversation } from './chatStore.helpers'
export type {
  ApprovalAnswer,
  ChatDraftTarget,
  ChatOffer,
  ChatPaneKey,
  ChatSessionImport,
  CodexSkill,
  NewChatArgs,
  QueuedMessage,
} from './chatStore.types'

const filesLoading = new Set<string>()
const catalogsLoading = new Set<string>()
const FILE_INDEX_TTL_MS = 30_000
let saveBlocked = false
let flushSaves: () => Promise<void> = () => Promise.resolve()
let loading: Promise<void> | null = null
let codexModelsLoading: Promise<void> | null = null
let claudeModelsLoading: Promise<void> | null = null
let openCodeModelsLoading: Promise<boolean> | null = null
let codexModelsAt = 0
let claudeModelsAt = 0

const fresh = (loadedAt: number) => Date.now() - loadedAt < MODEL_LIST_MAX_AGE_MS

const savedAgent: ChatAgent =
  CHAT_AGENTS.find((agent) => agent === readPreference(AGENT_KEY)) ?? 'claude'

export const useChatStore = create<ChatState>((set, get, api) => {
  const diskMessages = messagesLoader<ChatState>(set)
  const saveQueueNow = () => {
    if (!get().loaded || saveBlocked) return
    void saveConversations(
      () => get().conversations,
      () => get().queued,
    )
  }
  const saves = createSaveSchedule(() =>
    saveConversations(
      () => get().conversations,
      () => get().queued,
    ).then(() => set((state) => withoutSavedMessages(state) ?? state)),
  )
  flushSaves = saves.flush
  const scheduleSave = (urgency: SaveUrgency = 'soon') => {
    if (get().loaded && !saveBlocked) saves.schedule(urgency)
  }
  const applyChange = (id: string, change: ConversationChange<ChatConversation, ChatLive>) => {
    if (messagesOnDisk(id))
      return void diskMessages.show(id).then(() => !messagesOnDisk(id) && update(id, change))
    let finished = false
    let midTurn = false
    let over = false
    set((state) => {
      const conv = state.conversations.find((item) => item.id === id)
      if (!conv) return state
      const before = liveOf(state, id)
      const next = change(conv, before)
      finished = before.busy && !next.live.busy
      midTurn = before.busy && next.live.busy
      over = finished || (conv.agent === 'opencode' && !next.live.busy)
      return {
        conversations: withConversation(state.conversations, next.conv),
        live: { ...state.live, [id]: next.live },
      }
    })
    scheduleSave(midTurn ? 'midTurn' : 'soon')
    // OpenCode withdraws what it no longer asks, and a subagent may go on asking after the turn
    if (over && !acpLinks.has(id) && get().approvals[id]?.length)
      set((state) => ({ approvals: { ...state.approvals, [id]: [] } }))
    if (finished) {
      notifyTurnDone(id)
      window.setTimeout(() => flushQueue(id), 0)
    }
  }
  const { update, push: updateStream } = createStreamQueue(applyChange)

  const engine = createChatEngine({ set, get, update, updateStream })
  const { notifyTurnDone, flushQueue } = engine
  const sliceCtx: ChatSliceCtx = { set, get, update, updateStream, scheduleSave, ...engine }

  return {
    loaded: false,
    conversations: [],
    panes: [null],
    gridPanes: {},
    focusedPane: 0,
    live: {},
    draftAgent: savedAgent,
    draftModel: DEFAULT_MODEL[savedAgent],
    draftEffort: '',
    draftPermissionMode: 'acceptEdits',
    draftTarget: null,
    errors: {},
    wide: readPreference(WIDE_KEY) === '1',
    codexModels: null,
    claudeModels: null,
    openCodeModels: null,
    openCodeFreeway: null,
    openCodeEfforts: {},
    openCodeCommands: {},
    catalogs: {},
    composerInsert: null,
    codexSkills: null,
    fileIndex: {},
    queued: {},
    steering: {},
    approvals: {},

    load: () => {
      loading ??= (async () => {
        try {
          api.subscribe(diskMessages.showShown)
          const stored = await loadChatStore()
          set({ conversations: stored.conversations, queued: stored.queued, loaded: true })
          api.subscribe((state, previous) => {
            if (state.queued !== previous.queued) saveQueueNow()
          })
        } catch (error) {
          console.warn('[chat] load failed; saving is off until the next launch', error)
          saveBlocked = true
          set({ loaded: true })
        }
      })()
      return loading
    },

    loadFiles: async (cwd) => {
      if (!cwd || filesLoading.has(cwd)) return
      const cached = get().fileIndex[cwd]
      if (cached && Date.now() - cached.at < FILE_INDEX_TTL_MS) return
      filesLoading.add(cwd)
      try {
        const files = await chatListFiles(cwd)
        set((state) => ({ fileIndex: withFileIndexEntry(state.fileIndex, cwd, files, Date.now()) }))
      } catch (error) {
        console.warn('[chat] file list unavailable', error)
        set((state) => ({ fileIndex: withFileIndexEntry(state.fileIndex, cwd, [], Date.now()) }))
      } finally {
        filesLoading.delete(cwd)
      }
    },

    loadCodexSkills: async () => {
      try {
        const snapshots = await scanSkills()
        const seen = new Set<string>()
        const skills = snapshots
          .filter((snapshot) => snapshot.agent === 'codex' || snapshot.agent === 'shared')
          .flatMap((snapshot) => snapshot.skills)
          .filter((skill) => !seen.has(skill.name) && Boolean(seen.add(skill.name)))
          .map((skill) => ({
            name: skill.name,
            description: skill.description,
            path: /\.md$/i.test(skill.resolvedPath)
              ? skill.resolvedPath
              : `${skill.resolvedPath}/SKILL.md`,
          }))
        set({ codexSkills: skills })
      } catch (error) {
        console.warn('[chat] codex skills unavailable', error)
        set({ codexSkills: [] })
      }
    },

    insertIntoComposer: (text) =>
      set((state) => ({
        composerInsert: {
          pane: state.focusedPane,
          text,
          nonce: (state.composerInsert?.nonce ?? 0) + 1,
        },
      })),

    loadCatalog: async (cwd, force = false) => {
      const current = get().catalogs[cwd]
      if (catalogsLoading.has(cwd) || (current && current !== 'failed' && !force)) return
      const previous = current && typeof current === 'object' ? current : null
      catalogsLoading.add(cwd)
      if (!previous) set((state) => ({ catalogs: { ...state.catalogs, [cwd]: 'loading' } }))
      try {
        const catalog = await chatClaudeCatalog(cwd)
        set((state) => ({ catalogs: { ...state.catalogs, [cwd]: catalog } }))
      } catch (error) {
        console.warn('[chat] claude catalog unavailable', error)
        set((state) => ({ catalogs: { ...state.catalogs, [cwd]: previous ?? 'failed' } }))
      } finally {
        catalogsLoading.delete(cwd)
      }
    },

    loadClaudeModels: () => {
      if (get().claudeModels && fresh(claudeModelsAt)) return Promise.resolve()
      claudeModelsLoading ??= chatClaudeModels()
        .then((models) => {
          const autoPicked = newestOpus(get().claudeModels)
          set({ claudeModels: models })
          const { draftAgent, draftModel } = get()
          const opus = newestOpus(models)
          const followsNewest = draftModel === DEFAULT_MODEL.claude || draftModel === autoPicked
          if (draftAgent === 'claude' && followsNewest && opus) set({ draftModel: opus })
        })
        .catch((error) => {
          console.warn('[chat] claude models unavailable', error)
          if (!get().claudeModels) set({ claudeModels: [] })
        })
        .finally(() => {
          claudeModelsAt = Date.now()
          claudeModelsLoading = null
        })
      return claudeModelsLoading
    },

    loadCodexModels: () => {
      if (get().codexModels && fresh(codexModelsAt)) return Promise.resolve()
      codexModelsLoading ??= orchestratorCodexModels()
        .then((models) => set({ codexModels: models }))
        .catch((error) => {
          console.warn('[chat] codex models unavailable', error)
          if (!get().codexModels) set({ codexModels: [] })
        })
        .finally(() => {
          codexModelsAt = Date.now()
          codexModelsLoading = null
        })
      return codexModelsLoading
    },

    loadOpenCodeFreeway: async () => {
      try {
        set({ openCodeFreeway: await openCodeFreewayInUse() })
      } catch {
        // What was known still stands
      }
    },

    loadOpenCodeModels: async () => {
      if (get().openCodeModels?.length) await get().loadOpenCodeFreeway()
      else await get().refreshOpenCodeModels()
    },

    refreshOpenCodeModels: async (folder) => {
      await get().loadOpenCodeFreeway()
      openCodeModelsLoading ??= discoverProviderModels('opencode', folder)
        .then(async (models) => {
          if (models.length === 0) return false
          // OpenCode may have started only for this, and then Freeway has news
          await get().loadOpenCodeFreeway()
          const { openCodeModels, openCodeFreeway } = get()
          // The list has only ids: the names come from a session that was open, or from Freeway
          const names = new Map(openCodeModels?.map(({ id, name }) => [id, name]))
          for (const { ref, name } of openCodeFreeway?.state?.models ?? []) names.set(ref, name)
          set({
            openCodeModels: models.map(({ id }) => ({ id, name: names.get(id) ?? modelLabel(id) })),
          })
          return true
        })
        .catch((error) => {
          console.warn('[chat] opencode models unavailable', error)
          return false
        })
        .finally(() => {
          openCodeModelsLoading = null
        })
      return openCodeModelsLoading
    },

    ...createConversationsSlice(sliceCtx),
    ...createTurnsSlice(sliceCtx),
  }
})

export function flushChatStore(): Promise<void> {
  return flushSaves()
}

// Opens the session as a new chat pane next to its terminal, never replacing a chat already on screen
export async function openSessionInChat(session: ChatSessionImport) {
  const chats = useChatStore.getState()
  const id = await chats.continueSession(session, false)
  const projects = useProjectsStore.getState()
  const project = projects.projects.find((item) => item.id === session.projectId)
  if (project) {
    if (!project.terminals.some((terminal) => terminal.chatConversationId === id)) {
      const title =
        useChatStore.getState().conversations.find((conv) => conv.id === id)?.title ??
        session.title ??
        ''
      projects.createChatPane(project.id, {
        conversationId: id,
        name: title,
        cwd: session.cwd,
        gridId: session.gridId,
      })
    }
    projects.openProjectWorkspace(project.id)
    useUiStore.getState().setActiveView('workspace')
    return
  }
  useChatStore.getState().openBeside('', id)
  useUiStore.getState().setActiveView('chat')
}

const IDLE_STOP_MS = 3 * 60_000
const idleTimers = new Map<string, ReturnType<typeof setTimeout>>()

function idleAndHidden(state: ChatState, id: string): boolean {
  const shown = state.panes.includes(id) || Object.values(state.gridPanes).includes(id)
  return !shown && !liveOf(state, id).busy && (state.approvals[id]?.length ?? 0) === 0
}

// A chat nobody shows keeps its agent and MCP servers alive; stop it after a while, the next send resumes it
useChatStore.subscribe((state) => {
  for (const [id, timer] of idleTimers) {
    if (!processes.has(id) || !idleAndHidden(state, id)) {
      clearTimeout(timer)
      idleTimers.delete(id)
    }
  }
  for (const id of processes.keys()) {
    if (idleTimers.has(id) || !idleAndHidden(state, id)) continue
    idleTimers.set(
      id,
      setTimeout(() => {
        idleTimers.delete(id)
        if (!processes.has(id) || !idleAndHidden(useChatStore.getState(), id)) return
        detach(id)
        void chatStop(id).catch(() => undefined)
      }, IDLE_STOP_MS),
    )
  }
})
