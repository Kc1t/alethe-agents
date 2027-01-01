import type { ReactElement } from 'react'

import { useT } from '../../lib/i18n'
import { AGENT_TYPE_LABELS, type AgentType, type Project } from '../../lib/types'
import { useChatStore } from '../../stores/chatStore'
import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import { AgentIcon } from '../icons/AgentIcons'
import { Button } from '../ui/Button'
import styles from './ProjectAgents.module.css'

type Props = { project: Project; primary: AgentType }
const OTHER_AGENTS_LIMIT = 3
const AGENT_LABELS = new Map<string, string>(Object.entries(AGENT_TYPE_LABELS))
export function ProjectAgents({ project, primary }: Props): ReactElement {
  const t = useT()
  const theme = useProjectsStore((s) => s.preferences.uiTheme)
  const chats = useChatStore((s) => s.conversations)
  const terminals = project.terminals.flatMap((terminal) =>
    terminal.tabs.map((tab) => ({ agent: tab.type, terminalId: terminal.id, tabId: tab.id })),
  )
  const chatAgents = chats
    .filter((chat) => chat.projectId === project.id)
    .map((chat) => ({ agent: chat.agent, chatId: chat.id }))
  const agents = [
    ...new Map(
      [...terminals, ...chatAgents]
        .filter((item) => item.agent !== primary)
        .map((item) => [item.agent, item]),
    ).values(),
  ]
  return (
    <div className={styles.agents}>
      {agents.slice(0, OTHER_AGENTS_LIMIT).map((item) => (
        <Button
          variant="link"
          size="sm"
          key={item.agent}
          title={AGENT_LABELS.get(item.agent) ?? item.agent}
          aria-label={t('home.openAgent', { agent: AGENT_LABELS.get(item.agent) ?? item.agent })}
          onClick={() => {
            if ('chatId' in item) {
              useChatStore.getState().select(item.chatId)
              useUiStore.getState().setActiveView('chat')
              return
            }
            const state = useProjectsStore.getState()
            state.setActiveProjectOnly(project.id)
            state.focusWorkspaceTerminal(project.id, item.terminalId)
            state.setActiveTab(project.id, item.terminalId, item.tabId)
            useUiStore.getState().setActiveTerminal(project.id, item.terminalId)
            useUiStore.getState().setActiveView('workspace')
          }}
        >
          <AgentIcon type={item.agent} size={15} theme={theme} />
        </Button>
      ))}
      {agents.length > OTHER_AGENTS_LIMIT && (
        <Button
          size="sm"
          variant="link"
          onClick={() => {
            useProjectsStore.getState().openContainerWithAllPanes(project.id)
            useUiStore.getState().setActiveView('workspace')
          }}
        >
          +{agents.length - OTHER_AGENTS_LIMIT}
        </Button>
      )}
    </div>
  )
}
