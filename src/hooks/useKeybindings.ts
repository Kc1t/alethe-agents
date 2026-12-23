import { useEffect } from 'react'

import { APP_SHELL_ID } from '../lib/appShell'
import { getLocale, translate } from '../lib/i18n'
import {
  isQuickShellChord,
  matchesSharedShortcut,
  TERMINAL_SHARED_SHORTCUT_KEYS,
} from '../lib/keyboard/appShortcuts'
import { dropdownMenuOpen, isInsideModal, isInsideTerminal } from '../lib/keyboard/focusTargets'
import { keybindingsSuspended } from '../lib/keyboard/keybindingSuspension'
import { handleLayoutShortcut } from '../lib/keyboard/layoutShortcuts'
import { focusEmphasisApplies } from '../lib/layout/focusEmphasis'
import {
  duplicateTerminal,
  openChatPane,
  openQuickShellHere,
  visibleGridId,
} from '../lib/sessions/quickSessions'
import { inSidebarOrder } from '../lib/sidebar/sidebarOrder'
import { closeFocusedPane } from '../lib/workspace/paneActions'
import {
  MAX_RECENT_PROJECT_TABS,
  selectActiveProject,
  selectFirstWorkspaceTerminal,
  UI_ZOOM_LIMITS,
  useProjectsStore,
} from '../stores/projectsStore'
import { useUiStore } from '../stores/uiStore'
import { onScreenCellCount, toggleExpandFocusedPane } from './useFocusEmphasis'
import { useRefocusAfterPaneClose } from './useRefocusAfterPaneClose'

export function useKeybindings() {
  useRefocusAfterPaneClose()

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (keybindingsSuspended()) return
      if (e.key === 'Escape') {
        // An open menu (also one inside a modal) closes first, on its own listener.
        if (dropdownMenuOpen()) return
        const ui = useUiStore.getState()
        if (ui.openModal) {
          e.preventDefault()
          ui.closeModal()
          return
        }
        const projects = useProjectsStore.getState()
        // Escape typed into a terminal is the program's (Claude Code's interrupt key), so it
        // must not also leave fullscreen.
        if (projects.preferences.fullscreenContainerId && !isInsideTerminal(e.target)) {
          e.preventDefault()
          projects.setFullscreenContainer(null)
          return
        }
      }

      const target = e.target as HTMLElement | null
      const inEditable =
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)

      const ctrl = e.ctrlKey || e.metaKey
      if (ctrl && !e.altKey && isZoomKey(e)) {
        e.preventDefault()
        const projects = useProjectsStore.getState()
        const current = projects.preferences.uiZoom
        if (isZoomResetKey(e)) {
          projects.setUiZoom(1)
        } else {
          const direction = isZoomInKey(e) ? 1 : -1
          projects.setUiZoom(current + direction * UI_ZOOM_LIMITS.step)
        }
        return
      }

      // While a dialog is open only Escape (and zoom, above) is global: shortcuts would replace
      // the dialog and lose its state, and Tab belongs to its own controls.
      if (useUiStore.getState().openModal || isInsideModal(e.target)) {
        if (ctrl && e.shiftKey && !e.altKey && (e.key === 'r' || e.key === 'R')) e.preventDefault()
        return
      }

      // Ctrl+Shift+R restarts the active agent. A bare R used to, which restarted it with no
      // confirmation whenever focus sat outside a text field. The default is always prevented so
      // the webview never turns the combination into a hard reload of the whole app.
      if (ctrl && e.shiftKey && !e.altKey && (e.key === 'r' || e.key === 'R')) {
        e.preventDefault()
        const projects = useProjectsStore.getState()
        const selected = useUiStore.getState().activeTerminal
        const project = selected
          ? projects.projects.find((item) => item.id === selected.projectId)
          : null
        const terminal = project?.terminals.find((item) => item.id === selected?.terminalId)
        if (
          !selected ||
          !terminal ||
          terminal.disabled ||
          (terminal.kind && terminal.kind !== 'terminal')
        ) {
          return
        }
        window.dispatchEvent(
          new CustomEvent('alethe:terminal-restart-request', {
            detail: { terminalId: selected.terminalId },
          }),
        )
        return
      }

      // Pane focus, resize and moves run in text fields too: a chat composer is a pane.
      if (handleLayoutShortcut(e, isInsideTerminal(e.target))) return

      if (!ctrl && inEditable) return

      // Plain Ctrl+B/N/T/P/W belong to the program in a focused terminal (readline, Claude
      // Code); Ctrl+Shift with the same letter runs the app action everywhere.
      const inTerminal = isInsideTerminal(e.target)
      const shared = (letter: (typeof TERMINAL_SHARED_SHORTCUT_KEYS)[number]) =>
        matchesSharedShortcut(e, letter, inTerminal)

      if (shared('b')) {
        e.preventDefault()
        const projects = useProjectsStore.getState()
        projects.setPreferences({
          leftSidebarVisible: !projects.preferences.leftSidebarVisible,
        })
        return
      }

      if (shared('t')) {
        e.preventDefault()
        const project = selectActiveProject(useProjectsStore.getState())
        if (!project) return
        useUiStore
          .getState()
          .openModal_('newTerminal', { projectId: project.id, gridId: visibleGridId(project) })
        return
      }

      // In the chat view Ctrl+N belongs to its own conversation list.
      if (shared('n') && useUiStore.getState().activeView !== 'chat') {
        e.preventDefault()
        const project = selectActiveProject(useProjectsStore.getState())
        if (project) openChatPane(project.id)
        return
      }

      if (ctrl && e.shiftKey && !e.altKey && (e.key === 'D' || e.key === 'd')) {
        const focused = useUiStore.getState().activeTerminal
        if (!focused) return
        e.preventDefault()
        duplicateTerminal(focused.projectId, focused.terminalId)
        return
      }

      // Ctrl+Alt+T repeats the last terminal configuration without reopening the picker.
      if (ctrl && e.altKey && !e.shiftKey && (e.key === 't' || e.key === 'T')) {
        e.preventDefault()
        const projects = useProjectsStore.getState()
        const project = selectActiveProject(projects)
        if (!project) return
        const creation = projects.preferences.lastTerminalCreation
        if (!creation) {
          useUiStore.getState().openModal_('newTerminal', { projectId: project.id })
          return
        }
        void projects
          .createAgentTerminal(project.id, {
            ...creation,
            firstTab: {
              ...creation.firstTab,
              extraArgs: creation.firstTab.extraArgs?.slice(),
            },
          })
          .catch((error) => {
            const locale = getLocale()
            useUiStore.getState().pushToast({
              title: translate(locale, 'term.repeatCreationFailed'),
              body: String(error),
            })
          })
        return
      }

      if (
        ctrl &&
        e.altKey &&
        !e.shiftKey &&
        (e.key === 'f' || e.key === 'F') &&
        focusEmphasisApplies(onScreenCellCount(useProjectsStore.getState()))
      ) {
        e.preventDefault()
        toggleExpandFocusedPane()
        return
      }

      // Ctrl+Alt+Shift+T reopens the last closed tab; Ctrl+Shift+T opens a new terminal.
      if (ctrl && e.altKey && e.shiftKey && (e.key === 'T' || e.key === 't')) {
        e.preventDefault()
        useProjectsStore.getState().reopenClosedWorkspaceTab()
        return
      }

      // Ctrl+Shift+` (the key left of 1): a shell in the focused chat's folder or the project's.
      if (isQuickShellChord(e)) {
        e.preventDefault()
        openQuickShellHere()
        return
      }

      if (ctrl && e.shiftKey && !e.altKey && (e.key === 'A' || e.key === 'a')) {
        e.preventDefault()
        const project = selectActiveProject(useProjectsStore.getState())
        if (!project) return
        useUiStore.getState().openModal_('addContent', { projectId: project.id })
        return
      }

      if (shared('w')) {
        e.preventDefault()
        closeFocusedPane()
        return
      }

      // Ctrl+P / Ctrl+Shift+P: find and jump (also runs commands).
      if (shared('p')) {
        e.preventDefault()
        useUiStore.getState().openModal_('findJump')
        return
      }

      if (ctrl && e.altKey && !e.shiftKey && (e.key === 'P' || e.key === 'p')) {
        e.preventDefault()
        useUiStore.getState().openModal_('newProject')
        return
      }

      if (ctrl && e.shiftKey && (e.key === 'G' || e.key === 'g')) {
        e.preventDefault()
        useUiStore.getState().openModal_('newGroup')
        return
      }

      // Ctrl+Shift+H → toggle Home ↔ workspace
      if (ctrl && e.shiftKey && (e.key === 'H' || e.key === 'h')) {
        e.preventDefault()
        useUiStore.getState().toggleHome()
        return
      }

      if (ctrl && !e.shiftKey && /^[1-9]$/.test(e.key)) {
        e.preventDefault()
        const idx = Number(e.key) - 1
        const projects = useProjectsStore.getState()
        // Number the projects as the sidebar lists them, not in storage order.
        const target = inSidebarOrder(
          projects.projects.filter((project) => !project.archived),
          projects.groups,
          projects.ungroupedOrder,
          projects.rootOrder,
        )[idx]
        if (target) projects.openProjectWorkspace(target.id)
        return
      }

      if (e.altKey && !ctrl && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        e.preventDefault()
        const projects = useProjectsStore.getState()
        projects.navigateWorkspaceHistory(e.key === 'ArrowLeft' ? -1 : 1)
        useUiStore.getState().setActiveView('workspace')
        return
      }

      // Ctrl+PageUp / Ctrl+PageDown cycle terminals. Plain Shift+Tab used to as well, which broke
      // reverse Tab in menus and the sidebar; it is left to the browser now.
      const cycleTerminalDirection =
        ctrl && !e.altKey && (e.key === 'PageUp' || e.key === 'PageDown')
          ? e.key === 'PageUp'
            ? -1
            : 1
          : 0
      if (cycleTerminalDirection !== 0) {
        e.preventDefault()
        const projects = useProjectsStore.getState()
        const ui = useUiStore.getState()
        const activeGroupId = projects.workspace.activeGroupId
        const scopedProjectIds = activeGroupId
          ? collectGroupProjectIds(activeGroupId, projects.groups)
          : projects.activeProjectId
            ? new Set([projects.activeProjectId])
            : null
        const terminals = projects.workspace.containers.flatMap((container) => {
          if (scopedProjectIds && !scopedProjectIds.has(container.projectId)) return []
          const project = projects.projects.find((item) => item.id === container.projectId)
          if (!project) return []
          return container.paneIds.flatMap((terminalId) => {
            const terminal = project.terminals.find((item) => item.id === terminalId)
            return terminal && !terminal.disabled
              ? [{ projectId: container.projectId, terminalId }]
              : []
          })
        })
        if (terminals.length === 0) return

        const activeTerminalId =
          ui.activeTerminal?.terminalId ?? projects.workspace.focusedTerminalId
        const currentIndex = terminals.findIndex((item) => item.terminalId === activeTerminalId)
        const nextIndex =
          currentIndex === -1
            ? 0
            : (currentIndex + cycleTerminalDirection + terminals.length) % terminals.length
        const next = terminals[nextIndex]
        projects.focusWorkspaceTerminal(next.projectId, next.terminalId)
        ui.setActiveTerminal(next.projectId, next.terminalId)
        ui.requestPaneFocus(next.terminalId)
        ui.setActiveView('workspace')
        return
      }

      if (ctrl && e.key === 'Tab') {
        e.preventDefault()
        const projects = useProjectsStore.getState()
        const ui = useUiStore.getState()
        const topTabs = projects.workspace.tabs.slice(0, MAX_RECENT_PROJECT_TABS)
        if (topTabs.length < 2) return
        const currentIndex = topTabs.findIndex((tab) => tab.id === projects.workspace.activeTabId)
        const direction = e.shiftKey ? -1 : 1
        const nextIndex =
          currentIndex === -1 ? 0 : (currentIndex + direction + topTabs.length) % topTabs.length
        const nextTab = topTabs[nextIndex]
        projects.activateWorkspaceTab(nextTab.id)
        ui.setActiveView('workspace')
        const entry = selectFirstWorkspaceTerminal(useProjectsStore.getState())
        if (entry) {
          projects.focusWorkspaceTerminal(entry.projectId, entry.terminalId)
          ui.setActiveTerminal(entry.projectId, entry.terminalId)
          ui.requestPaneFocus(entry.terminalId)
        }
        return
      }
    }

    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  // Coming back to the app can leave the webview with no focused element, and
  // WebView2 then keeps Ctrl+Tab for its own focus traversal instead of handing
  // the key to the page. Parking focus on the shell keeps the shortcuts alive
  // without pulling it away from a terminal, an input, or a modal.
  useEffect(() => {
    const restoreShellFocus = () => {
      if (document.visibilityState === 'hidden') return
      const active = document.activeElement
      if (active && active !== document.body) return
      document.getElementById(APP_SHELL_ID)?.focus({ preventScroll: true })
    }
    const onWindowFocus = () => {
      restoreShellFocus()
      window.requestAnimationFrame(restoreShellFocus)
    }
    window.addEventListener('focus', onWindowFocus)
    document.addEventListener('visibilitychange', onWindowFocus)
    onWindowFocus()
    return () => {
      window.removeEventListener('focus', onWindowFocus)
      document.removeEventListener('visibilitychange', onWindowFocus)
    }
  }, [])
}

function collectGroupProjectIds(
  groupId: string,
  groups: ReturnType<typeof useProjectsStore.getState>['groups'],
): Set<string> {
  const projectIds = new Set<string>()
  const pending = [groupId]
  while (pending.length > 0) {
    const currentId = pending.shift()!
    const group = groups.find((item) => item.id === currentId)
    if (!group) continue
    for (const projectId of group.projectIds) projectIds.add(projectId)
    for (const child of groups) {
      if (child.parentGroupId === currentId) pending.push(child.id)
    }
  }
  return projectIds
}

function isZoomKey(e: KeyboardEvent): boolean {
  return isZoomInKey(e) || isZoomOutKey(e) || isZoomResetKey(e)
}

function isZoomInKey(e: KeyboardEvent): boolean {
  return e.key === '+' || e.key === '=' || e.code === 'NumpadAdd'
}

function isZoomOutKey(e: KeyboardEvent): boolean {
  return e.key === '-' || e.key === '_' || e.code === 'NumpadSubtract'
}

function isZoomResetKey(e: KeyboardEvent): boolean {
  return e.key === '0' || e.code === 'Numpad0'
}
