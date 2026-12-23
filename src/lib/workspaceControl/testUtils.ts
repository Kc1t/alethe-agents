import { EMPTY_PROJECTS_FILE, type Project, type SubTab, type Terminal } from '../types'

export const FOLDER = '/work/shop'

export function tabOf(id: string, changes: Partial<SubTab> = {}): SubTab {
  return { id, name: 'claude', type: 'claude', cwd: FOLDER, ptyId: null, ...changes }
}

export function terminalOf(tab: SubTab, changes: Partial<Terminal> = {}): Terminal {
  return {
    id: `pane-${tab.id}`,
    name: 'Claude',
    cwd: FOLDER,
    tabs: [tab],
    activeTabId: tab.id,
    disabled: false,
    laneVisible: null,
    ...changes,
  }
}

export function projectOf(terminals: Terminal[], changes: Partial<Project> = {}): Project {
  return {
    id: 'p1',
    name: 'Shop',
    mode: 'standard',
    groupId: null,
    defaultCwd: FOLDER,
    terminals,
    layoutMode: 'auto',
    collapsed: false,
    createdAt: 1,
    ...changes,
  }
}

/** The store as it is once the saved file was read, holding these projects. */
export function loadedStore(...projects: Project[]) {
  const file = structuredClone(EMPTY_PROJECTS_FILE)
  return {
    ...file,
    projects,
    ungroupedOrder: projects.map((project) => project.id),
    cliPaths: {},
    hydrated: true,
  }
}
