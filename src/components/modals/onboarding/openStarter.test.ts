import { beforeEach, describe, expect, it, vi } from 'vitest'

const native = vi.hoisted(() => ({
  createDemoProject: vi.fn(),
  findCliLauncher: vi.fn(),
  listDirectory: vi.fn(),
  readProjectMarker: vi.fn(async () => null),
}))
vi.mock('../../../lib/tauri', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../lib/tauri')>()),
  ...native,
}))

import type { Project } from '../../../lib/types'
import { useChatStore } from '../../../stores/chatStore'
import { useProjectsStore } from '../../../stores/projectsStore'
import { useUiStore } from '../../../stores/uiStore'
import { readChatDraft } from '../../ChatView/chatDrafts'
import { openDemo, openOwnFolder, openSample } from './openStarter'

const DEMO = { dir: '/home/ana/Alethe/demo', page: '/home/ana/Alethe/demo/start-here.md' }
const CLAUDE = { id: 'claude', label: 'Claude Code' }

const project = (): Project => useProjectsStore.getState().projects[0]
const pane = (kind: string | undefined) => project().terminals.find((item) => item.kind === kind)

beforeEach(() => {
  vi.clearAllMocks()
  native.createDemoProject.mockResolvedValue(DEMO)
  native.listDirectory.mockResolvedValue([])
  native.findCliLauncher.mockResolvedValue(null)
  useProjectsStore.setState({ projects: [], ungroupedOrder: [], activeProjectId: null })
  useChatStore.setState({ loaded: true, conversations: [], draftAgent: 'claude' })
  useUiStore.setState({ toasts: [], activeView: 'home' })
})

describe('openDemo', () => {
  it('opens three panes with the first message written and nothing sent', async () => {
    await openDemo(CLAUDE)

    const [conversation] = useChatStore.getState().conversations
    expect(conversation).toMatchObject({ agent: 'claude', starter: true, messages: [] })
    expect(conversation.projectId).toBe(project().id)
    expect(readChatDraft(`any:${conversation.id}`)).toContain('start-here.md')

    expect(project()).toMatchObject({ name: 'Sample', defaultCwd: DEMO.dir, layoutMode: 'grid' })
    expect(pane('chat')?.chatConversationId).toBe(conversation.id)
    expect(pane('markdown')?.filePath).toBe(DEMO.page)
    expect(pane(undefined)?.tabs[0]).toMatchObject({
      type: 'shell',
      initialInput: 'cat welcome.txt',
    })
    expect(useUiStore.getState().activeView).toBe('workspace')
  })

  it('names the agent in the page and in the terminal', async () => {
    await openDemo({ id: 'codex', label: 'Codex' })
    const [page, welcome] = native.createDemoProject.mock.calls[0]
    expect(page).toContain('Codex')
    expect(welcome).toContain('Codex writes on the page')
    expect(useChatStore.getState().draftAgent).toBe('codex')
  })

  it('opens the terminal of an agent the app cannot chat with, and types nothing in it', async () => {
    await openDemo({ id: 'opencode', label: 'OpenCode' })
    const terminal = project().terminals.find((item) => item.tabs[0]?.type === 'opencode')
    expect(terminal?.tabs[0].initialInput).toBeUndefined()
    expect(native.createDemoProject.mock.calls[0][0]).toContain('> At the top of start-here.md')
    expect(useChatStore.getState().conversations).toHaveLength(0)
  })

  it('goes back to the sample already open instead of making another', async () => {
    await openDemo(CLAUDE)
    await openDemo(CLAUDE)
    expect(useProjectsStore.getState().projects).toHaveLength(1)
    expect(project().terminals).toHaveLength(3)
    expect(useChatStore.getState().conversations).toHaveLength(1)
  })

  it('says so when the folder cannot be created', async () => {
    native.createDemoProject.mockRejectedValue('read-only')
    await openDemo(CLAUDE)
    expect(useProjectsStore.getState().projects).toHaveLength(0)
    expect(useUiStore.getState().toasts[0].title).toBe('The sample could not be created')
  })
})

describe('openOwnFolder', () => {
  it('shows the README beside a conversation ready to explain the project', async () => {
    const readme = { name: 'README.md', path: '/work/shop/README.md', is_dir: false, size: 10 }
    native.listDirectory.mockResolvedValue([readme])
    await openOwnFolder('/work/shop', CLAUDE)
    expect(pane('markdown')?.filePath).toBe(readme.path)
    expect(pane(undefined)?.tabs[0].initialInput).toBeUndefined()
    expect(native.createDemoProject).not.toHaveBeenCalled()
  })
})

describe('openSample', () => {
  it('uses the agent installed here', async () => {
    native.findCliLauncher.mockImplementation(async (command: string) =>
      command === 'codex' ? '/bin/codex' : null,
    )
    await openSample()
    expect(useChatStore.getState().conversations[0].agent).toBe('codex')
  })

  it('still opens without any agent', async () => {
    await openSample()
    expect(project().terminals).toHaveLength(2)
  })
})
