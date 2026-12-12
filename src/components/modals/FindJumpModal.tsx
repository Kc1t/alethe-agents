import {
  Bot,
  Boxes,
  ChevronRight,
  Cloud,
  Code2,
  FolderOpen,
  Gift,
  type LucideIcon,
  MessageSquare,
  Moon,
  MousePointer2,
  Sparkles,
  Terminal,
  Waves,
  Zap,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'

import { useT } from '../../lib/i18n'
import { commandContributions, commandLabel, useContributions } from '../../lib/plugins'
import type { AgentType, BuiltinAgentType, ChatConversation, Project } from '../../lib/types'
import { useChatStore } from '../../stores/chatStore'
import { hasMessages } from '../../stores/chatStore.persistence'
import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import { ChatAgentIcon } from '../ChatView/ChatAgentIcon'
import controls from './controls.module.css'
import { openChatConversation, showTerminal } from './findJumpActions'
import styles from './FindJumpModal.module.css'
import { type JumpCandidate, rankJumpCandidates } from './findJumpRanking'
import { Modal } from './Modal'

const ICONS: Record<BuiltinAgentType, LucideIcon> = {
  shell: Terminal,
  wsl: Terminal,
  claude: Sparkles,
  codex: Code2,
  copilot: Bot,
  cursor: MousePointer2,
  antigravity: Sparkles,
  opencode: Boxes,
  freebuff: Gift,
  mimo: Bot,
  kiro: Cloud,
  kimi: Moon,
  grok: Zap,
  codewhale: Waves,
}

type TerminalHit = JumpCandidate & {
  kind: 'terminal'
  projectId: string
  terminalId: string
  type: AgentType
  cwd: string
  chatPane: boolean
}

type ProjectHit = JumpCandidate & {
  kind: 'project'
  projectId: string
  sandbox: boolean
}

type ChatHit = JumpCandidate & {
  kind: 'chat'
  conversation: ChatConversation
}

type CommandHit = JumpCandidate & {
  kind: 'command'
  icon: LucideIcon | undefined
  run: () => void | Promise<void>
}

type Hit = TerminalHit | ProjectHit | ChatHit | CommandHit

const GROUP_LABEL_KEYS = {
  terminal: 'term.findTerminalGroup',
  project: 'term.findProjectGroup',
  chat: 'term.findChatGroup',
  command: 'term.findCommandGroup',
} as const satisfies Record<Hit['kind'], string>

function hitIcon(hit: Hit): LucideIcon {
  switch (hit.kind) {
    case 'command':
      return hit.icon ?? ChevronRight
    case 'project':
      return FolderOpen
    case 'chat':
      return MessageSquare
    case 'terminal':
      return hit.chatPane ? MessageSquare : (ICONS[hit.type as BuiltinAgentType] ?? Bot)
  }
}

/** Every place quick open can jump to, unranked. */
function collectHits(
  projects: Project[],
  conversations: ChatConversation[],
  commands: CommandHit[],
): Hit[] {
  const projectNames = new Map(projects.map((p) => [p.id, p.name]))
  const terminalHits: TerminalHit[] = projects.flatMap((p) =>
    p.terminals.map((term) => {
      const active = term.tabs.find((s) => s.id === term.activeTabId) ?? term.tabs[0]
      const cwd = active?.cwd ?? term.cwd
      return {
        kind: 'terminal' as const,
        key: `terminal:${p.id}:${term.id}`,
        name: term.name,
        context: p.name,
        extra: cwd,
        recency: term.lastUsedAt ?? 0,
        projectId: p.id,
        terminalId: term.id,
        type: active?.type ?? 'shell',
        cwd,
        chatPane: term.kind === 'chat',
      }
    }),
  )
  const projectHits: ProjectHit[] = projects
    .filter((p) => !p.archived && !p.hidden)
    .map((p) => ({
      kind: 'project' as const,
      key: `project:${p.id}`,
      name: p.name,
      recency: Math.max(0, ...p.terminals.map((term) => term.lastUsedAt ?? 0)),
      projectId: p.id,
      sandbox: p.mode === 'agentSandbox',
    }))
  // A chat already open as a pane is listed once, as that pane.
  const inPanes = new Set(projects.flatMap((p) => p.terminals.map((t) => t.chatConversationId)))
  const chatHits: ChatHit[] = conversations
    .filter((conv) => hasMessages(conv) && !inPanes.has(conv.id))
    .map((conv) => ({
      kind: 'chat' as const,
      key: `chat:${conv.id}`,
      name: conv.title,
      context: conv.projectId ? projectNames.get(conv.projectId) : undefined,
      recency: conv.updatedAt,
      conversation: conv,
    }))
  return [...terminalHits, ...projectHits, ...chatHits, ...commands]
}

export function FindJumpModal() {
  const t = useT()
  const open = useUiStore((s) => s.openModal === 'findJump')
  const closeModal = useUiStore((s) => s.closeModal)
  const projects = useProjectsStore((s) => s.projects)
  const conversations = useChatStore((s) => s.conversations)

  const [query, setQuery] = useState('')
  const [cursor, setCursor] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (open) {
      setQuery('')
      setCursor(0)
      // Chat titles come from the chat index, which loads on first use of the chat view.
      void useChatStore.getState().load()
      setTimeout(() => inputRef.current?.focus(), 50)
    }
  }, [open])

  const commands = useContributions(commandContributions)

  const hits = useMemo<Hit[]>(() => {
    const commandHits: CommandHit[] = commands.map((command) => ({
      kind: 'command' as const,
      key: `command:${command.id}`,
      name: commandLabel(t, command),
      extra: command.keywords ?? '',
      icon: command.icon as LucideIcon | undefined,
      run: command.run,
    }))
    return rankJumpCandidates(collectHits(projects, conversations, commandHits), query)
  }, [commands, conversations, projects, query, t])

  const jump = (hit: Hit) => {
    closeModal()
    switch (hit.kind) {
      case 'command':
        void hit.run()
        return
      case 'project':
        useProjectsStore.getState().openProjectWorkspace(hit.projectId)
        useUiStore.getState().setActiveView(hit.sandbox ? 'agentSandbox' : 'workspace')
        return
      case 'chat':
        openChatConversation(hit.conversation)
        return
      case 'terminal':
        showTerminal(hit.projectId, hit.terminalId)
    }
  }

  const moveCursor = (next: number) => {
    setCursor(next)
    listRef.current?.children[next]?.scrollIntoView({ block: 'nearest' })
  }

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      moveCursor(Math.max(0, Math.min(cursor + 1, hits.length - 1)))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      moveCursor(Math.max(cursor - 1, 0))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const hit = hits[cursor]
      if (hit) jump(hit)
    }
  }

  return (
    <Modal open={open} onClose={closeModal} title={t('term.findTerminalTitle')} width={520}>
      <input
        ref={inputRef}
        className={controls.input}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value)
          setCursor(0)
          if (listRef.current) listRef.current.scrollTop = 0
        }}
        onKeyDown={onKey}
        placeholder={t('term.findPlaceholder')}
        autoFocus
      />

      <div ref={listRef} className={styles.list}>
        {hits.length === 0 ? (
          <div className={styles.empty}>{t('term.nothingFound')}</div>
        ) : (
          hits.map((hit, i) => {
            const Icon = hitIcon(hit)
            return (
              <button
                key={hit.key}
                type="button"
                className={styles.item}
                data-active={i === cursor || undefined}
                onClick={() => jump(hit)}
                onMouseEnter={() => setCursor(i)}
              >
                {hit.kind === 'chat' ? (
                  <ChatAgentIcon agent={hit.conversation.agent} size={14} />
                ) : (
                  <Icon size={14} />
                )}
                <span className={styles.name}>{hit.name}</span>
                <span className={styles.meta}>
                  ·{' '}
                  {hit.kind === 'terminal' && hit.context
                    ? hit.context
                    : t(GROUP_LABEL_KEYS[hit.kind])}
                </span>
                {hit.kind === 'chat' && hit.context ? (
                  <span className={styles.meta}>· {hit.context}</span>
                ) : null}
                {hit.kind === 'terminal' && hit.cwd ? (
                  <span className={styles.path} title={hit.cwd}>
                    {hit.cwd}
                  </span>
                ) : null}
              </button>
            )
          })
        )}
      </div>
    </Modal>
  )
}
