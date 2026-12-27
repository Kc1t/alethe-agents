import { agentLabel, resolveAgentCliCommand } from '../../../lib/agents/agentProviders'
import { getLocale, type MessageKey, translate } from '../../../lib/i18n'
import {
  isChatAgent,
  type StarterAgent,
  starterLayout,
  welcomeText,
} from '../../../lib/onboarding/starter'
import { projectOfFolder } from '../../../lib/projects/openFolder'
import { createDemoProject, findCliLauncher, listDirectory } from '../../../lib/tauri'
import type { Project } from '../../../lib/types'
import { useChatStore } from '../../../stores/chatStore'
import { useProjectsStore } from '../../../stores/projectsStore'
import { useUiStore } from '../../../stores/uiStore'
import { saveChatDraft } from '../../ChatView/chatDrafts'

/** Quick and cheap: the sample asks for a few lines of text. */
const DEMO_CLAUDE_MODEL = 'haiku'
/** An alias in PowerShell, so the same line works on every platform. */
const SHOW_WELCOME = 'cat welcome.txt'
const README = /^readme\.(md|markdown)$/i

type Starter = {
  agent: StarterAgent | null
  /** Written in the conversation for the person to send. Nothing is spent before that. */
  firstMessage: string
  claudeModel?: string
  terminalInput?: string
  page: string | null
}

const say = (key: MessageKey, params?: Record<string, string>) =>
  translate(getLocale(), key, params)

async function addConversation(project: Project, cwd: string, starter: Starter): Promise<string> {
  const { agent, firstMessage } = starter
  if (!agent) return ''
  const projects = useProjectsStore.getState()
  if (!isChatAgent(agent.id)) {
    const firstTab = { type: agent.id, cwd }
    return projects.createTerminal(project.id, { name: agent.label, cwd, firstTab }).id
  }
  await useChatStore.getState().load()
  const chat = useChatStore.getState()
  chat.setDraftAgent(agent.id)
  const conversationId = chat.createConversation({
    agent: agent.id,
    model: agent.id === 'claude' ? starter.claudeModel : undefined,
    cwd,
    projectId: project.id,
    starter: true,
  })
  const name = say('chatMode.new')
  const pane = projects.createChatPane(project.id, { conversationId, name, cwd })
  saveChatDraft(`${pane.id}:${conversationId}`, firstMessage)
  chat.focusPane(pane.id)
  return pane.id
}

/** Fills an empty project with a conversation ready to send, a terminal and a page to read. */
async function fillProject(project: Project, cwd: string, starter: Starter): Promise<void> {
  const projects = useProjectsStore.getState()
  const agent = (await addConversation(project, cwd, starter)) || null
  const page = starter.page
    ? projects.createFilePane(project.id, { filePath: starter.page }).id
    : null
  const terminal = projects.createTerminal(project.id, {
    name: say('onboarding.starter.terminal'),
    cwd,
    firstTab: { type: 'shell', cwd, initialInput: starter.terminalInput },
  }).id
  projects.setProjectGridLayout(project.id, starterLayout({ terminal, agent, page }))
  // Three panes need the room, and the tasks panel is one click away in the title bar.
  projects.setPreferences({ rightSidebarVisible: false })
  if (agent) useUiStore.getState().setActiveTerminal(project.id, agent)
}

function show(project: Project): void {
  useProjectsStore.getState().openProjectWorkspace(project.id)
  useUiStore.getState().setActiveView('workspace')
}

function pageKey(agent: StarterAgent | null): MessageKey {
  if (!agent) return 'onboarding.starter.pageNoAgent'
  return isChatAgent(agent.id) ? 'onboarding.starter.page' : 'onboarding.starter.pageTerminal'
}

function welcomeKey(agent: StarterAgent | null): MessageKey {
  if (!agent) return 'onboarding.starter.welcomeNoAgent'
  return isChatAgent(agent.id) ? 'onboarding.starter.welcome' : 'onboarding.starter.welcomeTerminal'
}

/** Opens the sample project in `~/Alethe/demo`, where the agent writes the page beside it. */
export async function openDemo(agent: StarterAgent | null): Promise<void> {
  const firstMessage = say('onboarding.starter.firstMessage')
  const names = { agent: agent?.label ?? '', message: firstMessage }
  try {
    const demo = await createDemoProject(
      say(pageKey(agent), names),
      welcomeText(say(welcomeKey(agent), names)),
    )
    const project = await projectOfFolder(demo.dir, say('onboarding.starter.project'))
    if (project.terminals.length === 0) {
      await fillProject(project, demo.dir, {
        agent,
        firstMessage,
        claudeModel: DEMO_CLAUDE_MODEL,
        terminalInput: SHOW_WELCOME,
        page: demo.page,
      })
    }
    show(project)
  } catch (error) {
    useUiStore
      .getState()
      .pushToast({ title: say('onboarding.starter.failed'), body: String(error) })
  }
}

/** The sample again, for whoever skipped the setup or closed it: with the agent found here. */
export async function openSample(): Promise<void> {
  const { enabledAgents } = useProjectsStore.getState().preferences
  for (const id of new Set([useChatStore.getState().draftAgent, 'claude', 'codex'] as const)) {
    const command = enabledAgents[id] ? resolveAgentCliCommand(id) : undefined
    const found = command ? await findCliLauncher(command).catch(() => null) : null
    if (found) return openDemo({ id, label: agentLabel(id) })
  }
  return openDemo(null)
}

async function readmeOf(directory: string): Promise<string | null> {
  const entries = await listDirectory(directory).catch(() => [])
  return entries.find((entry) => !entry.is_dir && README.test(entry.name))?.path ?? null
}

/** Opens the person's own folder with the agent ready to explain it. */
export async function openOwnFolder(directory: string, agent: StarterAgent | null): Promise<void> {
  const project = await projectOfFolder(directory)
  if (project.terminals.length === 0) {
    await fillProject(project, directory, {
      agent,
      firstMessage: say('onboarding.starter.ownMessage'),
      page: await readmeOf(directory),
    })
  }
  show(project)
}
