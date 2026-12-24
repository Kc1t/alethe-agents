import { beforeEach, describe, expect, it, vi } from 'vitest'

const dialog = vi.hoisted(() => ({ pickFile: vi.fn(), saveFile: vi.fn() }))
vi.mock('../../lib/platform/dialog', () => dialog)

const tauri = vi.hoisted(() => ({ exportTextFile: vi.fn(), readTextFile: vi.fn() }))
vi.mock('../../lib/tauri', () => tauri)

const pushToast = vi.hoisted(() => vi.fn())
vi.mock('../../stores/uiStore', () => ({ useUiStore: { getState: () => ({ pushToast }) } }))
vi.mock('../../stores/projectsStore', () => ({ useProjectsStore: { getState: vi.fn() } }))

import type { Project } from '../../lib/types'
import type { SidebarMenuDeps } from './sidebarMenus.types'
import { createProjectMenu } from './sidebarProjectMenu'

const TARGET = '/home/me/site.alethe-project.json'
const project = { id: 'p1', name: 'Site', terminals: [] } as unknown as Project

function clickExport(): void {
  const items = createProjectMenu({
    t: (key: string) => key,
    groups: [],
    actions: {},
    openModal: vi.fn(),
    setActiveView: vi.fn(),
  } as unknown as SidebarMenuDeps)(project)
  const item = items.find(
    (entry) => entry.kind === 'item' && entry.label === 'ui.sidebar.exportProjectConfig',
  )
  if (item?.kind !== 'item') throw new Error('no export item')
  item.onClick()
}

beforeEach(() => vi.clearAllMocks())

describe('exporting a project config', () => {
  it('saves to the picked path and says it worked', async () => {
    dialog.saveFile.mockResolvedValueOnce(TARGET)
    tauri.exportTextFile.mockResolvedValueOnce(undefined)
    clickExport()
    await vi.waitFor(() => expect(pushToast).toHaveBeenCalledOnce())
    expect(tauri.exportTextFile).toHaveBeenCalledWith(TARGET, JSON.stringify(project, null, 2))
    expect(pushToast.mock.calls[0][0].title).toBe('ui.sidebar.exportProjectConfigDone')
  })

  it('says when the file could not be written', async () => {
    dialog.saveFile.mockResolvedValueOnce(TARGET)
    tauri.exportTextFile.mockRejectedValueOnce('folder not found')
    clickExport()
    await vi.waitFor(() => expect(pushToast).toHaveBeenCalledOnce())
    expect(pushToast).toHaveBeenCalledWith({
      title: 'ui.sidebar.exportProjectConfigFailed',
      body: 'folder not found',
    })
  })
})
