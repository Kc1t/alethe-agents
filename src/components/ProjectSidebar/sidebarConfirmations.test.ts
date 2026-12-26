import { beforeEach, describe, expect, it, vi } from 'vitest'

const dialog = vi.hoisted(() => ({ confirmAction: vi.fn(), pickFile: vi.fn(), saveFile: vi.fn() }))
vi.mock('../../lib/platform/dialog', () => dialog)

import type { Group, Project, Terminal } from '../../lib/types'
import type { MenuItem } from './ContextMenu'
import { createSidebarMenus, type SidebarMenuDeps } from './sidebarMenus'

const actions = {
  deleteGroup: vi.fn(),
  deleteProject: vi.fn(),
  deleteTerminalWithWorktreeCleanup: vi.fn(),
}

const menus = createSidebarMenus({
  t: (key: string) => key,
  groups: [],
  openPaneSets: {},
  actions,
  openModal: vi.fn(),
  setActiveView: vi.fn(),
} as unknown as SidebarMenuDeps)

const terminal = { id: 't1', name: 'Shell', tabs: [], kind: 'terminal' } as unknown as Terminal
const project = { id: 'p1', name: 'Site', terminals: [terminal] } as unknown as Project
const group = { id: 'g1', name: 'Work', projectIds: ['p1'] } as unknown as Group

function click(items: MenuItem[], label: string): void {
  const item = items.find((entry) => entry.kind === 'item' && entry.label === label)
  if (item?.kind !== 'item') throw new Error(`No menu item "${label}"`)
  item.onClick()
}

const DELETIONS = [
  {
    name: 'a project',
    click: () => click(menus.projectMenu(project), 'ui.sidebar.deleteProject'),
    action: actions.deleteProject,
  },
  {
    name: 'a group with its projects',
    click: () => click(menus.groupMenu(group), 'ui.sidebar.deleteGroupAndProjects'),
    action: actions.deleteGroup,
  },
  {
    name: 'a terminal',
    click: () => click(menus.terminalMenu('p1', terminal), 'ui.sidebar.deleteTerminal'),
    action: actions.deleteTerminalWithWorktreeCleanup,
  },
]

beforeEach(() => vi.clearAllMocks())

describe.each(DELETIONS)('deleting $name from the sidebar', ({ click: clickDelete, action }) => {
  it('waits for the answer and deletes nothing on "no"', async () => {
    let answer: (accepted: boolean) => void = () => undefined
    dialog.confirmAction.mockReturnValueOnce(new Promise<boolean>((resolve) => (answer = resolve)))

    clickDelete()
    await Promise.resolve()
    expect(dialog.confirmAction).toHaveBeenCalledOnce()
    expect(action).not.toHaveBeenCalled()

    answer(false)
    await new Promise((resolve) => setTimeout(resolve))
    expect(action).not.toHaveBeenCalled()
  })

  it('deletes once on "yes"', async () => {
    dialog.confirmAction.mockResolvedValueOnce(true)
    clickDelete()
    await vi.waitFor(() => expect(action).toHaveBeenCalledOnce())
  })
})
