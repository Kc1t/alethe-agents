import { create } from 'zustand'

import { groupAntigravityModels } from '../lib/chat/antigravityModels'
import { isChatAgent } from '../lib/chat/chatAgents'
import type { ChatLive } from '../lib/chat/chatStream'
import { scanSkills } from '../lib/skills/skillsScan'
import {
  chatClaudeCatalog,
  chatClaudeModels,
  chatListFiles,
  chatStop,
  discoverProviderModels,
  orchestratorCodexModels,
} from '../lib/tauri'
import type { ChatAgent, ChatConversation } from '../lib/types'
import { AGENT_KEY, DEFAULT_MODEL, WIDE_KEY } from './chatStore.constants'
import { createConversationsSlice } from './chatStore.conversationsSlice'
import { type ChatSliceCtx, createChatEngine } from './chatStore.engine'
import { liveOf, readPreference } from './chatStore.helpers'
import {
  loadChatStore,
  messagesLoader,
  messagesOnDisk,
  saveConversations,
  withoutSavedMessages,
} from './chatStore.persistence'
import { withConversation } from './chatStore.records'
import { withFileIndexEntry } from './chatStore.retention'
import { detach, processes } from './chatStore.runtime'
import { type ConversationChange, createStreamQueue } from './chatStore.streamQueue'
import { createTurnsSlice } from './chatStore.turnsSlice'
import type { ChatSessionImport, ChatState } from './chatStore.types'
import { useProjectsStore } from './projectsStore'
import { useUiStore } from './uiStore'

export { DEFAULT_MODEL, PERMISSION_CYCLE } from './chatStore.constants'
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

const SAVE_DEBOUNCE_MS = 500
const SAVE_MAX_WAIT_MS = 5000

const filesLoading = new Set<string>()
const catalogsLoading = new Set<string>()
const FILE_INDEX_TTL_MS = 30_000
let saveBlocked = false
let saveTimer: ReturnType<typeof setTimeout> | null = null
let saveSince = 0
let loading: Promise<void> | null = null
let codexModelsLoading: Promise<void> | null = null
let claudeModelsLoading: Promise<void> | null = null
let antigravityModelsLoading: Promise<void> | null = null

const storedAgent = readPreference(AGENT_KEY)
const savedAgent: ChatAgent = isChatAgent(storedAgent) ? storedAgent : 'claude'

export const useChatStore = create<ChatState>((set, get, api) => {
  const diskMessages = messagesLoader<ChatState>(set)
  const saveQueueNow = () => {
    if (!get().loaded || saveBlocked) return
    void saveConversations(
      () => get().conversations,
      () => get().queued,
    )
  }
  const scheduleSave = () => {
    if (!get().loaded || saveBlocked) return
    if (saveTimer) {
      // A long stream keeps pushing the debounce back; let a pending save run after the cap
      if (Date.now() - saveSince >= SAVE_MAX_WAIT_MS) return
      clearTimeout(saveTimer)
    } else {
      saveSince = Date.now()
    }
    saveTimer = setTimeout(() => {
      saveTimer = null
      void saveConversations(
        () => get().conversations,
        () => get().queued,
      ).then(() => set((state) => withoutSavedMessages(state) ?? state))
    }, SAVE_DEBOUNCE_MS)
  }
  const applyChange = (id: string, change: ConversationChange<ChatConversation, ChatLive>) => {
    if (messagesOnDisk(id))
      return void diskMessages.show(id).then(() => !messagesOnDisk(id) && update(id, change))
    let finished = false
    set((state) => {
      const conv = state.conversations.find((item) => item.id === id)
      if (!conv) return state
      const before = liveOf(state, id)
      const next = change(conv, before)
      finished = before.busy && !next.live.busy
      return {
        conversations: withConversation(state.conversations, next.conv),
        live: { ...state.live, [id]: next.live },
      }
    })
    scheduleSave()
    if (finished) {
      if (get().approvals[id]?.length)
        set((state) => ({ approvals: { ...state.approvals, [id]: [] } }))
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
    antigravityModels: null,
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
      if (get().claudeModels) return Promise.resolve()
      claudeModelsLoading ??= chatClaudeModels()
        .then((models) => {
          set({ claudeModels: models })
          const { draftAgent, draftModel } = get()
          if (draftAgent === 'claude' && draftModel === DEFAULT_MODEL.claude) {
            const opus = models.find((model) => model.id.includes('opus'))
            if (opus) set({ draftModel: opus.id })
          }
        })
        .catch((error) => {
          console.warn('[chat] claude models unavailable', error)
          set({ claudeModels: [] })
        })
        .finally(() => {
          claudeModelsLoading = null
        })
      return claudeModelsLoading
    },

    loadCodexModels: () => {
      if (get().codexModels) return Promise.resolve()
      codexModelsLoading ??= orchestratorCodexModels()
        .then((models) => set({ codexModels: models }))
        .catch((error) => {
          console.warn('[chat] codex models unavailable', error)
          set({ codexModels: [] })
        })
        .finally(() => {
          codexModelsLoading = null
        })
      return codexModelsLoading
    },

    loadAntigravityModels: () => {
      if (get().antigravityModels) return Promise.resolve()
      antigravityModelsLoading ??= discoverProviderModels('antigravity')
        .then((models) =>
          // A session that opened meanwhile reported better names
          set((state) => ({
            antigravityModels: state.antigravityModels ?? groupAntigravityModels(models),
          })),
        )
        .catch((error) => console.warn('[chat] antigravity models unavailable', error))
        .finally(() => {
          antigravityModelsLoading = null
        })
      return antigravityModelsLoading
    },

    ...createConversationsSlice(sliceCtx),
    ...createTurnsSlice(sliceCtx),
  }
})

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
