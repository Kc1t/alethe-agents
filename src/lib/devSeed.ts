import { nanoid } from 'nanoid'

import { useChatStore } from '../stores/chatStore'
import { useProjectsStore } from '../stores/projectsStore'
import { makeDefaultTerminal } from './terminals/terminalFactory'
import type { AgentType, ChatAgent, ChatConversation, Project, Terminal } from './types'

type SeedTerminal =
  | { agent: AgentType; name?: string; extraTabs?: AgentType[]; disabled?: boolean; grid?: string }
  | { chat: ChatAgent; title: string; grid?: string }

type SeedProject = {
  name: string
  color: string
  logo?: { text: string; bg: string; fg: string; round?: boolean }
  grids?: string[]
  collapsed?: boolean
  terminals: SeedTerminal[]
  pastChats?: { agent: ChatAgent; title: string; hoursAgo: number }[]
}

const SEED: { group: string; projects: SeedProject[] }[] = [
  {
    group: 'Demo · Product',
    projects: [
      {
        name: 'Atlas Web',
        color: '#6366f1',
        logo: { text: 'A', bg: '#312e81', fg: '#c7d2fe' },
        grids: ['Frontend', 'API'],
        terminals: [
          { agent: 'claude', name: 'checkout refactor', grid: 'Frontend' },
          { chat: 'claude', title: 'Why is the cart total off by one?', grid: 'Frontend' },
          { agent: 'shell', name: 'vite dev', grid: 'Frontend' },
          { agent: 'codex', name: 'rate limiter', grid: 'API' },
          { agent: 'shell', name: 'docker compose', grid: 'API' },
        ],
        pastChats: [
          { agent: 'claude', title: 'Plan the auth migration', hoursAgo: 5 },
          { agent: 'codex', title: 'Flaky e2e on Safari', hoursAgo: 30 },
          { agent: 'claude', title: 'Explain the pricing service', hoursAgo: 80 },
        ],
      },
      {
        name: 'Ledger Mobile',
        color: '#10b981',
        logo: { text: 'L', bg: '#064e3b', fg: '#6ee7b7', round: true },
        terminals: [
          { agent: 'claude', extraTabs: ['shell', 'codex'] },
          { chat: 'codex', title: 'Offline sync conflicts' },
          { agent: 'copilot', name: 'copilot' },
        ],
      },
      {
        name: 'docs-site',
        color: '#f59e0b',
        terminals: [
          { agent: 'shell', name: 'astro dev' },
          { chat: 'claude', title: 'Rewrite the quickstart' },
        ],
      },
    ],
  },
  {
    group: 'Demo · Infra',
    projects: [
      {
        name: 'Terraform Core',
        color: '#8b5cf6',
        logo: { text: 'TF', bg: '#2e1065', fg: '#ddd6fe' },
        terminals: [
          { agent: 'codex', name: 'plan staging' },
          { agent: 'wsl', name: 'wsl · ubuntu' },
          { agent: 'shell', name: 'kubectl logs', disabled: true },
        ],
        pastChats: [{ agent: 'codex', title: 'Cost of the new NAT gateway', hoursAgo: 50 }],
      },
      {
        name: 'Observability',
        color: '#ef4444',
        logo: { text: 'O', bg: '#450a0a', fg: '#fca5a5', round: true },
        collapsed: true,
        terminals: [
          { agent: 'opencode', name: 'opencode' },
          { agent: 'shell', name: 'grafana' },
        ],
      },
    ],
  },
  {
    group: 'Demo · Labs',
    projects: [
      {
        name: 'ml-playground',
        color: '#06b6d4',
        logo: { text: 'ML', bg: '#083344', fg: '#67e8f9' },
        terminals: [
          { agent: 'cursor', name: 'cursor agent' },
          { agent: 'kiro', name: 'kiro' },
          { chat: 'claude', title: 'Compare the two tokenizers' },
          { chat: 'codex', title: 'Speed up the data loader' },
        ],
      },
      {
        name: 'Empty idea',
        color: '#64748b',
        terminals: [],
      },
    ],
  },
]

function logoDataUrl(logo: NonNullable<SeedProject['logo']>): string {
  const shape = logo.round
    ? `<circle cx="32" cy="32" r="32" fill="${logo.bg}"/>`
    : `<rect width="64" height="64" rx="14" fill="${logo.bg}"/>`
  const size = logo.text.length > 1 ? 24 : 32
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">${shape}<text x="32" y="33" text-anchor="middle" dominant-baseline="central" font-family="Segoe UI, sans-serif" font-weight="700" font-size="${size}" fill="${logo.fg}">${logo.text}</text></svg>`
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`
}

function conversation(
  agent: ChatAgent,
  title: string,
  cwd: string,
  hoursAgo: number,
): ChatConversation {
  const at = Date.now() - hoursAgo * 3_600_000
  return {
    id: nanoid(),
    agent,
    title,
    cwd,
    projectId: null,
    model: agent === 'codex' ? 'gpt-5.5' : 'opus',
    permissionMode: 'default',
    sessionId: null,
    createdAt: at,
    updatedAt: at,
    messages: [
      { role: 'user', id: nanoid(), text: title, at },
      {
        role: 'assistant',
        id: nanoid(),
        startedAt: at,
        endedAt: at + 4000,
        blocks: [
          { kind: 'text', text: 'Demo reply. This conversation was created by the dev seed.' },
        ],
      },
    ],
  }
}

export async function seedDemoWorkspace(): Promise<void> {
  await useChatStore.getState().load()
  const store = useProjectsStore.getState()
  const active = store.projects.find((project) => project.id === store.activeProjectId)
  const cwd = active?.defaultCwd || store.projects.find((p) => p.defaultCwd)?.defaultCwd || ''
  const conversations: ChatConversation[] = []

  for (const block of SEED) {
    const group = store.createGroup(block.group)
    for (const seed of block.projects) {
      const gridIds = new Map((seed.grids ?? []).map((name) => [name, nanoid()]))
      const projectChats: ChatConversation[] = []
      const terminals: Terminal[] = seed.terminals.map((item, index) => {
        const gridId = item.grid ? gridIds.get(item.grid) : undefined
        if ('chat' in item) {
          const conv = conversation(item.chat, item.title, cwd, index + 1)
          projectChats.push(conv)
          return {
            id: `chat-${nanoid()}`,
            name: item.title,
            cwd,
            tabs: [],
            activeTabId: '',
            disabled: false,
            laneVisible: true,
            lastUsedAt: Date.now() - index * 60_000,
            kind: 'chat',
            chatConversationId: conv.id,
            ...(gridId ? { gridId } : {}),
          }
        }
        const terminal = makeDefaultTerminal({
          name: item.name ?? item.agent,
          cwd,
          firstTab: { type: item.agent, cwd },
        })
        const extra = (item.extraTabs ?? []).map((type) => ({
          ...terminal.tabs[0],
          id: nanoid(),
          type,
          name: type,
        }))
        return {
          ...terminal,
          tabs: [...terminal.tabs, ...extra],
          disabled: item.disabled ?? false,
          ...(gridId ? { gridId } : {}),
        }
      })
      const data: Project = {
        id: nanoid(),
        name: seed.name,
        color: seed.color,
        iconUrl: seed.logo ? logoDataUrl(seed.logo) : undefined,
        groupId: group.id,
        defaultCwd: cwd || undefined,
        terminals,
        layoutMode: 'auto',
        collapsed: seed.collapsed ?? false,
        createdAt: Date.now(),
        grids: [...gridIds].map(([name, id]) => ({
          id,
          name,
          collapsed: false,
          layoutMode: 'auto',
        })),
      }
      const project = useProjectsStore.getState().importProjectFromFile(data, group.id)
      for (const conv of projectChats) conversations.push({ ...conv, projectId: project.id })
      for (const past of seed.pastChats ?? [])
        conversations.push({
          ...conversation(past.agent, past.title, cwd, past.hoursAgo),
          projectId: project.id,
        })
    }
  }

  useChatStore.setState((state) => ({ conversations: [...conversations, ...state.conversations] }))
  const chat = useChatStore.getState()
  // The store only saves after an action, so a throwaway conversation flushes the seeded ones
  chat.remove(chat.createConversation({ agent: 'claude', cwd, projectId: null }))
}
