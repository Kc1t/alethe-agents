import type { ActiveView, RightSidebarMode } from '../../stores/uiStore'
import { readScopedStorage, writeScopedStorage } from '../storageNamespace'

/** Local storage key (scoped per profile) holding where the window was left. */
export const UI_RESTORE_STORAGE_KEY = 'ui-restore'

const RESTORABLE_VIEWS = ['home', 'workspace', 'agentSandbox', 'chat'] as const
/** Right sidebar modes that show something not kept across launches (an open file, a chat). */
const TRANSIENT_RIGHT_MODES: readonly RightSidebarMode[] = ['markdown', 'chat']

export type SavedUi = {
  view?: ActiveView
  rightSidebarMode?: RightSidebarMode
  leftSidebarTab?: string
}

export type UiSnapshot = {
  activeView: ActiveView
  rightSidebarMode: RightSidebarMode
  leftSidebarTab: string
}

function isView(value: unknown): value is ActiveView {
  return RESTORABLE_VIEWS.some((view) => view === value)
}

export function readSavedUi(): SavedUi {
  try {
    const value: unknown = JSON.parse(readScopedStorage(UI_RESTORE_STORAGE_KEY) ?? '{}')
    if (!value || typeof value !== 'object') return {}
    const { view, rightSidebarMode, leftSidebarTab } = value as Record<string, unknown>
    return {
      ...(isView(view) ? { view } : {}),
      ...(typeof rightSidebarMode === 'string' && !TRANSIENT_RIGHT_MODES.includes(rightSidebarMode)
        ? { rightSidebarMode }
        : {}),
      ...(typeof leftSidebarTab === 'string' && leftSidebarTab ? { leftSidebarTab } : {}),
    }
  } catch {
    return {}
  }
}

export function saveUi(snapshot: UiSnapshot): void {
  const saved: SavedUi = {
    view: snapshot.activeView,
    leftSidebarTab: snapshot.leftSidebarTab,
    // A transient mode keeps the last lasting one, so the next launch opens on that.
    rightSidebarMode: TRANSIENT_RIGHT_MODES.includes(snapshot.rightSidebarMode)
      ? readSavedUi().rightSidebarMode
      : snapshot.rightSidebarMode,
  }
  try {
    writeScopedStorage(UI_RESTORE_STORAGE_KEY, JSON.stringify(saved))
  } catch (error) {
    console.warn('[ui] window state not saved', error)
  }
}

/** Home when the preference asks for it, else the view the window was left on (workspace first). */
export function startViewFor(alwaysStartOnHome: boolean, saved: SavedUi): ActiveView {
  if (alwaysStartOnHome) return 'home'
  return saved.view ?? 'workspace'
}
