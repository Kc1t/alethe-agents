import { beforeEach, describe, expect, it, vi } from 'vitest'

const readProjectMarker = vi.hoisted(() => vi.fn(async (): Promise<string | null> => null))
vi.mock('../tauri', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../tauri')>()),
  readProjectMarker,
}))

import { useProjectsStore } from '../../stores/projectsStore'
import { folderName, folderParent, projectOfFolder } from './openFolder'

beforeEach(() => {
  useProjectsStore.setState({ projects: [], ungroupedOrder: [], activeProjectId: null })
})

describe('folder text', () => {
  it('splits a path into its name and where it is', () => {
    expect(folderName('/Users/ana/Developer/shop/')).toBe('shop')
    expect(folderName('C:\\work\\shop')).toBe('shop')
    expect(folderParent('/Users/ana/Developer/shop', '/Users/ana')).toBe('~/Developer')
    expect(folderParent('/Users/ana/shop', '/Users/ana/')).toBe('~')
    expect(folderParent('/Users/anabel/shop', '/Users/ana')).toBe('/Users/anabel')
    expect(folderParent('C:\\work\\shop', null)).toBe('C:\\work')
  })
})

describe('projectOfFolder', () => {
  it('creates a project named after the folder, unless it is given a name', async () => {
    const shop = await projectOfFolder('/work/shop')
    expect(shop).toMatchObject({ name: 'shop', defaultCwd: '/work/shop' })
    expect((await projectOfFolder('/work/demo', 'Sample')).name).toBe('Sample')
    expect(useProjectsStore.getState().projects).toHaveLength(2)
  })

  it('goes back to the project that is already on the folder', async () => {
    await projectOfFolder('/work/shop')
    await projectOfFolder('/work/shop/')
    expect(useProjectsStore.getState().projects).toHaveLength(1)
  })

  it('uses the project saved inside the folder', async () => {
    readProjectMarker.mockResolvedValueOnce(JSON.stringify({ name: 'Shop', terminals: [] }))
    await projectOfFolder('/work/shop')
    expect(useProjectsStore.getState().projects[0].name).toBe('Shop')
  })

  it('ignores a saved project it cannot read', async () => {
    readProjectMarker.mockResolvedValueOnce('{')
    await projectOfFolder('/work/shop')
    expect(useProjectsStore.getState().projects[0].name).toBe('shop')
  })
})
