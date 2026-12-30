import { create } from 'zustand'

/** The Todo plugin's view. The sidebar falls back when it is not installed. */
const TODOS_VIEW_ID = 'todos'

import { basename } from '../lib/platform/paths'
import type { UpdateInfo } from '../lib/platform/updater'
import {
  addMarkdownSidebarHistoryEntry,
  readMarkdownSidebarHistory,
  writeMarkdownSidebarHistory,
} from '../lib/sidebar/markdownSidebarHistory'
import type {
  AntigravityUsage,
  ClaudeUsage,
  CodexUsage,
  KimiUsage,
  MemoryStats,
  OpenCodeUsage,
  OpenRouterUsage,
  RuntimeSnapshot,
} from '../lib/tauri'
import type { AgentType } from '../lib/types'

/** Ephemeral UI state. Persisted state belongs in `projectsStore`. */

type ModalKind =
  | 'resetCredit'
  | 'projectGrid'
  | 'projectGridManager'
  | 'newProject'
  | 'newGroup'
  | 'editGroup'
  | 'editProject'
  | 'newTerminal'
  | 'addContent'
  | 'addBrowser'
  | 'newSubTab'
  | 'preferences'
  | 'findJump'
  | 'onboarding'
  | 'welcome'
  | 'layoutDesigner'
  | 'suspendGroup'
  | 'memoryAnalytics'
  | 'aiUsage'
  | 'themePicker'
  | 'profiles'
  | 'sync'
  | 'topbarSettings'
  | 'updateAvailable'
  | 'remoteControl'
  | 'audit'
  | 'fsBrowser'
  | 'recentChats'
  | 'handoff'
  | 'mcpManager'
  | 'mcpIntro'
  | 'crashResume'
  /** Open on purpose: plugins contribute their own modals at runtime. */
  | (string & {})
  | null

export type ActiveView = 'home' | 'workspace' | 'agentSandbox' | 'chat' | 'whatsNew'
/** Open on purpose: plugins contribute right-sidebar tabs at runtime. */
export type RightSidebarMode =
  'markdown' | 'gsdSync' | 'mcp' | 'prs' | 'plugins' | 'agents' | 'chat' | (string & {})
export type MarkdownSidebarTab = { path: string; title: string }

export type MemorySample = MemoryStats & {
  ts: number
}

export type InAppToast = {
  id: string
  title: string
  body: string
  createdAt: number
  /** Agent that originated the notification and determines its icon and color. */
  agent?: AgentType
  /** Offers next steps. A toast carrying any waits longer before dismissing itself. */
  actions?: { label: string; run: () => void; quiet?: boolean }[]
}

const MAX_MEMORY_HISTORY = 720
const MAX_TOASTS = 4
const MAX_NOTIFICATIONS = 12
// Defense in depth against any upstream source re-firing the same
// notification in a tight loop — the backend already debounces this for
// memory pressure, but a duplicate title+body within this window is never
// worth showing twice.
const DUPLICATE_TOAST_WINDOW_MS = 5_000

type UiState = {
  openModal: ModalKind
  modalContext: Record<string, unknown> | null
  showMainMenu: boolean
  ramMb: number | null
  memoryStats: MemoryStats | null
  runtimeSnapshot: RuntimeSnapshot | null
  memoryHistory: MemorySample[]
  claudeUsage: ClaudeUsage | null
  /** Why the last Claude usage read failed; null after a successful one. */
  claudeUsageError: 'no_token' | 'unavailable' | null
  codexUsage: CodexUsage | null
  antigravityUsage: AntigravityUsage | null
  kimiUsage: KimiUsage | null
  opencodeUsage: OpenCodeUsage | null
  openrouterUsage: OpenRouterUsage | null

  focusedTerminalId: string | null
  /**
   * Panes of workspace tabs that stay mounted while hidden. They keep streaming so switching
   * back to their tab needs no resync — see WorkspaceView's keep-alive.
   */
  keptAlivePaneIds: string[]
  /**
   * Panes of every mounted workspace tab, streaming or not. They are one switch away from being
   * looked at, so the resource supervisor must not suspend them for being idle.
   */
  mountedPaneIds: string[]
  /** Pulse that requests focus for a specific pane. */
  focusRequest: { terminalId: string; ts: number } | null
  /** Pulse that flashes a specific pane so a voice-driven focus is visible. */
  focusFlash: { terminalId: string; ts: number } | null
  activeTerminal: { projectId: string; terminalId: string } | null
  selectedPanes: { projectId: string; terminalId: string }[]
  /** View principal sendo exibida no main. */
  activeView: ActiveView
  /** Whether the What's new page has its tab in the top bar. */
  whatsNewOpen: boolean

  rightSidebarMode: RightSidebarMode
  /**
   * Sidebar state from before focus mode auto-opened the Agents tab on a planner, so leaving the
   * planner can put the panel back exactly as it was. Null while no auto-open is in effect.
   */
  agentsSidebarPrev: { mode: RightSidebarMode; visible: boolean } | null
  /** Active left-sidebar tab. Shared so both shells and commands address the same one. */
  leftSidebarTab: string
  /** Reveals projects marked as hidden; resets on every app start. */
  revealHiddenProjects: boolean
  rightSidebarMarkdown: { path: string; title: string } | null
  rightSidebarMarkdownTabs: MarkdownSidebarTab[]

  /**
   * The shell PTY shown in the orchestration board's inspector overlay. It belongs to no workspace
   * pane, so it has to be named here for `computeVisibleFocusedPtyIds` to report it visible —
   * otherwise it gets no scrollback replay and its output stream is switched off. null = closed.
   */
  inspectorPtyId: string | null

  /** Ephemeral in-app notifications. */
  toasts: InAppToast[]
  /** Recent notification history used by Home. */
  notifications: InAppToast[]

  updateInfo: UpdateInfo | null
  /** URL open in the in-app viewer (iframe overlay); null when closed. */
  linkViewerUrl: string | null
  /** GSD Sync child session open in the read-only activity feed (its own
   *  overlay, no PTY terminal involved). null = closed. */
  gsdSyncActivityView: { worktreePath: string; sessionId: string; title: string } | null

  openModal_: (kind: Exclude<ModalKind, null>, context?: Record<string, unknown>) => void
  closeModal: () => void
  closeMainMenu: () => void
  toggleMainMenu: () => void
  setKeptAlivePanes: (ids: string[]) => void
  setMountedPanes: (ids: string[]) => void
  setRamMb: (value: number | null) => void
  addMemorySample: (value: MemoryStats) => void
  setRuntimeSnapshot: (value: RuntimeSnapshot | null) => void
  clearMemoryHistory: () => void
  setClaudeUsage: (value: ClaudeUsage | null) => void
  setClaudeUsageError: (value: 'no_token' | 'unavailable' | null) => void
  setCodexUsage: (value: CodexUsage | null) => void
  setAntigravityUsage: (value: AntigravityUsage | null) => void
  setKimiUsage: (value: KimiUsage | null) => void
  setOpenCodeUsage: (value: OpenCodeUsage | null) => void
  setOpenRouterUsage: (value: OpenRouterUsage | null) => void
  setFocusedTerminal: (id: string | null) => void
  requestPaneFocus: (terminalId: string) => void
  requestPaneFlash: (terminalId: string) => void
  setActiveTerminal: (projectId: string, terminalId: string) => void
  selectPane: (projectId: string, terminalId: string, extend: boolean) => void
  clearPaneSelection: () => void
  setActiveView: (v: ActiveView) => void
  openWhatsNew: () => void
  showWhatsNewTab: () => void
  closeWhatsNew: () => void
  toggleHome: () => void
  openMarkdownSidebar: (path: string, title?: string) => void
  closeMarkdownSidebarTab: (path: string) => void
  restoreMarkdownSidebarHistory: () => void
  showMarkdownSidebar: () => void
  showTodoSidebar: () => void
  setRightSidebarMode: (mode: RightSidebarMode) => void
  setLeftSidebarTab: (tab: string) => void
  setRevealHiddenProjects: (reveal: boolean) => void
  showGsdSyncSidebar: () => void
  showMcpSidebar: () => void
  showPrsSidebar: () => void
  showAgentsSidebar: () => void
  agentsScope: string[] | null
  showPlannerAgents: (plannerIds: string[]) => void
  setAgentsSidebarPrev: (prev: { mode: RightSidebarMode; visible: boolean } | null) => void
  setInspectorPty: (ptyId: string | null) => void
  pushToast: (toast: {
    title: string
    body: string
    agent?: AgentType
    actions?: { label: string; run: () => void; quiet?: boolean }[]
    /** Record in history without showing an ephemeral banner. */
    silent?: boolean
  }) => void
  dismissToast: (id: string) => void
  clearNotifications: () => void
  setUpdateInfo: (info: UpdateInfo | null) => void
  openLinkViewer: (url: string) => void
  closeLinkViewer: () => void
  setGsdSyncActivityView: (
    view: { worktreePath: string; sessionId: string; title: string } | null,
  ) => void
}

export const useUiStore = create<UiState>((set) => ({
  openModal: null,
  modalContext: null,
  showMainMenu: false,
  ramMb: null,
  memoryStats: null,
  runtimeSnapshot: null,
  memoryHistory: [],
  claudeUsage: null,
  claudeUsageError: null,
  codexUsage: null,
  antigravityUsage: null,
  kimiUsage: null,
  opencodeUsage: null,
  openrouterUsage: null,
  focusedTerminalId: null,
  keptAlivePaneIds: [],
  mountedPaneIds: [],
  focusRequest: null,
  focusFlash: null,
  activeTerminal: null,
  selectedPanes: [],
  activeView: 'workspace',
  whatsNewOpen: false,
  rightSidebarMode: TODOS_VIEW_ID,
  agentsSidebarPrev: null,
  leftSidebarTab: 'projects',
  revealHiddenProjects: false,
  rightSidebarMarkdown: null,
  rightSidebarMarkdownTabs: [],
  inspectorPtyId: null,
  toasts: [],
  notifications: [],
  updateInfo: null,
  linkViewerUrl: null,
  gsdSyncActivityView: null,

  openModal_: (kind, context) =>
    set({ openModal: kind, modalContext: context ?? null, showMainMenu: false }),
  closeModal: () => set({ openModal: null, modalContext: null }),
  closeMainMenu: () => set({ showMainMenu: false }),
  toggleMainMenu: () => set((s) => ({ showMainMenu: !s.showMainMenu })),
  setKeptAlivePanes: (ids) =>
    set((state) => {
      const unchanged =
        state.keptAlivePaneIds.length === ids.length &&
        state.keptAlivePaneIds.every((id, index) => id === ids[index])
      return unchanged ? state : { keptAlivePaneIds: ids }
    }),
  setMountedPanes: (ids) =>
    set((state) => {
      const unchanged =
        state.mountedPaneIds.length === ids.length &&
        state.mountedPaneIds.every((id, index) => id === ids[index])
      return unchanged ? state : { mountedPaneIds: ids }
    }),
  setRamMb: (value) => set({ ramMb: value }),
  addMemorySample: (value) =>
    set((s) => ({
      ramMb: value.total_mb,
      memoryStats: value,
      memoryHistory: [...s.memoryHistory, { ...value, ts: Date.now() }].slice(-MAX_MEMORY_HISTORY),
    })),
  setRuntimeSnapshot: (value) => set({ runtimeSnapshot: value }),
  clearMemoryHistory: () => set({ memoryHistory: [] }),
  setClaudeUsage: (value) => set({ claudeUsage: value }),
  setClaudeUsageError: (value) => set({ claudeUsageError: value }),
  setCodexUsage: (value) => set({ codexUsage: value }),
  setAntigravityUsage: (value) => set({ antigravityUsage: value }),
  setKimiUsage: (value) => set({ kimiUsage: value }),
  setOpenCodeUsage: (value) => set({ opencodeUsage: value }),
  setOpenRouterUsage: (value) => set({ openrouterUsage: value }),
  setFocusedTerminal: (id) => set({ focusedTerminalId: id }),
  requestPaneFocus: (terminalId) => set({ focusRequest: { terminalId, ts: Date.now() } }),
  requestPaneFlash: (terminalId) => set({ focusFlash: { terminalId, ts: Date.now() } }),
  setActiveTerminal: (projectId, terminalId) => set({ activeTerminal: { projectId, terminalId } }),
  selectPane: (projectId, terminalId, extend) =>
    set((state) => {
      if (!extend) return { selectedPanes: [{ projectId, terminalId }] }
      const exists = state.selectedPanes.some(
        (pane) => pane.projectId === projectId && pane.terminalId === terminalId,
      )
      return {
        selectedPanes: exists
          ? state.selectedPanes.filter(
              (pane) => !(pane.projectId === projectId && pane.terminalId === terminalId),
            )
          : [...state.selectedPanes, { projectId, terminalId }],
      }
    }),
  clearPaneSelection: () => set({ selectedPanes: [] }),
  setActiveView: (v) => set((s) => (s.activeView === v ? s : { activeView: v })),
  openWhatsNew: () =>
    set({ activeView: 'whatsNew', whatsNewOpen: true, openModal: null, modalContext: null }),
  showWhatsNewTab: () => set({ whatsNewOpen: true }),
  closeWhatsNew: () =>
    set((s) => ({
      whatsNewOpen: false,
      activeView: s.activeView === 'whatsNew' ? 'workspace' : s.activeView,
    })),
  toggleHome: () => set((s) => ({ activeView: s.activeView === 'home' ? 'workspace' : 'home' })),
  openMarkdownSidebar: (path, title) =>
    set((state) => {
      const tab = { path, title: title || basename(path) || path }
      const tabs = addMarkdownSidebarHistoryEntry(state.rightSidebarMarkdownTabs, tab)
      if (tabs !== state.rightSidebarMarkdownTabs) {
        writeMarkdownSidebarHistory(tabs, tab.path)
      }
      return {
        rightSidebarMode: 'markdown',
        rightSidebarMarkdown: tab,
        rightSidebarMarkdownTabs: tabs,
      }
    }),
  closeMarkdownSidebarTab: (path) =>
    set((state) => {
      const tabs = state.rightSidebarMarkdownTabs.filter((entry) => entry.path !== path)
      if (state.rightSidebarMarkdown?.path !== path) {
        writeMarkdownSidebarHistory(tabs, state.rightSidebarMarkdown?.path ?? null)
        return { rightSidebarMarkdownTabs: tabs }
      }
      const next = tabs[tabs.length - 1] ?? null
      writeMarkdownSidebarHistory(tabs, next?.path ?? null)
      return {
        rightSidebarMarkdownTabs: tabs,
        rightSidebarMarkdown: next,
        rightSidebarMode: next ? 'markdown' : TODOS_VIEW_ID,
      }
    }),
  restoreMarkdownSidebarHistory: () =>
    set(() => {
      const history = readMarkdownSidebarHistory()
      const active = history.tabs.find((tab) => tab.path === history.activePath) ?? null
      return {
        rightSidebarMarkdownTabs: history.tabs,
        rightSidebarMarkdown: active,
      }
    }),
  showMarkdownSidebar: () => set({ rightSidebarMode: 'markdown' }),
  showTodoSidebar: () => set({ rightSidebarMode: TODOS_VIEW_ID }),
  setRightSidebarMode: (mode) => set({ rightSidebarMode: mode }),
  setLeftSidebarTab: (tab) => set({ leftSidebarTab: tab }),
  setRevealHiddenProjects: (reveal) => set({ revealHiddenProjects: reveal }),
  showGsdSyncSidebar: () => set({ rightSidebarMode: 'gsdSync' }),
  showMcpSidebar: () => set({ rightSidebarMode: 'mcp' }),
  showPrsSidebar: () => set({ rightSidebarMode: 'prs' }),
  showAgentsSidebar: () => set({ rightSidebarMode: 'agents' }),
  agentsScope: null,
  showPlannerAgents: (plannerIds) =>
    set({ rightSidebarMode: 'agents', agentsScope: plannerIds.length > 0 ? plannerIds : null }),
  setAgentsSidebarPrev: (prev) => set({ agentsSidebarPrev: prev }),
  setInspectorPty: (ptyId) => set({ inspectorPtyId: ptyId }),
  pushToast: ({ title, body, agent, actions, silent }) =>
    set((s) => {
      const now = Date.now()
      const last = s.notifications[0]
      if (
        last &&
        last.title === title &&
        last.body === body &&
        now - last.createdAt < DUPLICATE_TOAST_WINDOW_MS
      ) {
        return s
      }
      const entry: InAppToast = {
        id: `${now}:${Math.random().toString(36).slice(2)}`,
        title,
        body,
        actions,
        createdAt: now,
        agent,
      }
      const notifications = [entry, ...s.notifications].slice(0, MAX_NOTIFICATIONS)
      if (silent) return { notifications }
      const toasts = [...s.toasts, entry].slice(-MAX_TOASTS)
      return { toasts, notifications }
    }),
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((toast) => toast.id !== id) })),
  clearNotifications: () => set({ notifications: [] }),
  setUpdateInfo: (info) => set({ updateInfo: info }),
  openLinkViewer: (url) => set({ linkViewerUrl: url }),
  closeLinkViewer: () => set({ linkViewerUrl: null }),
  setGsdSyncActivityView: (view) => set({ gsdSyncActivityView: view }),
}))
