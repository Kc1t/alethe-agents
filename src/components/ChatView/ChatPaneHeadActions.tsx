import {
  ArrowRightLeft,
  Columns2,
  Download,
  MoveHorizontal,
  PanelRight,
  Search,
  SquareTerminal,
  X,
} from 'lucide-react'

import type { ChatLive } from '../../lib/chat/chatStream'
import { useT } from '../../lib/i18n'
import { openQuickShell } from '../../lib/sessions/quickSessions'
import { openInVscode } from '../../lib/tauri'
import type { ChatAgent, ChatConversation } from '../../lib/types'
import type { ChatPaneKey } from '../../stores/chatStore'
import { ShellIcon, VSCodeIcon } from '../icons/AgentIcons'
import { ExpandFocusButton } from '../WorkspaceView/ExpandFocusButton'
import { ChatHistoryMenu } from './ChatHistoryMenu'
import { agentName } from './chatOptions'
import { quickShellTarget } from './chatPane.helpers'
import styles from './ChatPane.module.css'
import { ChatPaneMoreMenu } from './ChatPaneMoreMenu'
import chatViewStyles from './ChatView.module.css'
import type { ChatPaneActions, ChatPaneState } from './useChatPaneStore'

const MAX_PANES = 3

export type ChatPaneHeadActionsProps = {
  pane: ChatPaneKey
  embedded: boolean
  conv: ChatConversation | null
  live: ChatLive
  state: ChatPaneState
  actions: ChatPaneActions
  historyRequest: number
  findOpen: boolean
  setFindOpen: (open: boolean) => void
  continueIn: (target: ChatAgent, model?: string) => void
  otherAgent: ChatAgent
  exportMarkdown: () => Promise<void>
  workCwd: string
  openFolder: (opener: (path: string) => Promise<void>) => void
  openInTerminal: () => Promise<void>
  toolsOpen: boolean
  toggleTools: () => void
}

export function ChatPaneHeadActions({
  pane,
  embedded,
  conv,
  live,
  state,
  actions,
  historyRequest,
  findOpen,
  setFindOpen,
  continueIn,
  otherAgent,
  exportMarkdown,
  workCwd,
  openFolder,
  openInTerminal,
  toolsOpen,
  toggleTools,
}: ChatPaneHeadActionsProps) {
  const t = useT()
  return (
    <span className={styles.headActions}>
      {typeof pane === 'string' ? (
        <ChatHistoryMenu
          openRequest={historyRequest}
          pane={pane}
          conversationId={conv?.id ?? null}
          projectId={conv?.projectId ?? null}
        />
      ) : null}
      {typeof pane === 'string' ? (
        <ExpandFocusButton terminalId={pane} className={chatViewStyles.iconBtn} size={14} />
      ) : null}
      {conv && conv.messages.length > 0 ? (
        <button
          type="button"
          className={`${chatViewStyles.iconBtn} ${chatViewStyles.headSecondary}`}
          disabled={live.busy}
          onClick={() => continueIn(otherAgent)}
          title={t('chatMode.continueIn', { agent: agentName(t, otherAgent) })}
          aria-label={t('chatMode.continueIn', { agent: agentName(t, otherAgent) })}
        >
          <ArrowRightLeft size={14} />
        </button>
      ) : null}
      {conv && conv.messages.length > 0 ? (
        <button
          type="button"
          className={chatViewStyles.iconBtn}
          aria-pressed={findOpen}
          onClick={() => setFindOpen(!findOpen)}
          title={t('chatMode.find.open')}
          aria-label={t('chatMode.find.open')}
        >
          <Search size={14} />
        </button>
      ) : null}
      {conv && conv.messages.length > 0 ? (
        <button
          type="button"
          className={`${chatViewStyles.iconBtn} ${chatViewStyles.headSecondary}`}
          onClick={() => void exportMarkdown()}
          title={t('chatMode.export')}
          aria-label={t('chatMode.export')}
        >
          <Download size={14} />
        </button>
      ) : null}
      {workCwd ? (
        <button
          type="button"
          className={`${chatViewStyles.iconBtn} ${chatViewStyles.headSecondary}`}
          onClick={() => openFolder(openInVscode)}
          title={t('chatMode.slash.code')}
          aria-label={t('chatMode.slash.code')}
        >
          <VSCodeIcon size={14} />
        </button>
      ) : null}
      {workCwd ? (
        <button
          type="button"
          className={`${chatViewStyles.iconBtn} ${chatViewStyles.headSecondary}`}
          onClick={() => openQuickShell(quickShellTarget(conv, state.draftTarget))}
          title={t('chatMode.quickShellTitle')}
          aria-label={t('chatMode.quickShellTitle')}
        >
          <ShellIcon size={14} />
        </button>
      ) : null}
      {conv?.sessionId ? (
        <button
          type="button"
          className={`${chatViewStyles.iconBtn} ${chatViewStyles.headSecondary}`}
          disabled={!conv.projectId || live.busy}
          onClick={() => void openInTerminal()}
          title={
            conv.projectId ? t('chatMode.openInTerminal') : t('chatMode.openInTerminalNoProject')
          }
          aria-label={
            conv.projectId ? t('chatMode.openInTerminal') : t('chatMode.openInTerminalNoProject')
          }
        >
          <SquareTerminal size={14} />
        </button>
      ) : null}
      {embedded ? null : (
        <button
          type="button"
          className={`${chatViewStyles.iconBtn} ${toolsOpen ? chatViewStyles.iconBtnOn : ''}`}
          onClick={toggleTools}
          title={t('chatMode.tools.title')}
          aria-label={t('chatMode.tools.title')}
          aria-pressed={toolsOpen}
        >
          <PanelRight size={14} />
        </button>
      )}
      {embedded ? null : (
        <button
          type="button"
          className={`${chatViewStyles.iconBtn} ${chatViewStyles.headSecondary} ${state.wide ? chatViewStyles.iconBtnOn : ''}`}
          onClick={actions.toggleWide}
          title={state.wide ? t('chatMode.width.narrow') : t('chatMode.width.wide')}
          aria-label={state.wide ? t('chatMode.width.narrow') : t('chatMode.width.wide')}
          aria-pressed={state.wide}
        >
          <MoveHorizontal size={14} />
        </button>
      )}
      {!embedded && state.paneCount < MAX_PANES ? (
        <button
          type="button"
          className={chatViewStyles.iconBtn}
          onClick={actions.split}
          title={t('chatMode.split')}
          aria-label={t('chatMode.split')}
        >
          <Columns2 size={14} />
        </button>
      ) : null}
      <ChatPaneMoreMenu
        pane={pane}
        conv={conv}
        busy={live.busy}
        otherAgent={otherAgent}
        continueIn={continueIn}
        exportMarkdown={exportMarkdown}
        workCwd={workCwd}
        openFolder={openFolder}
        openInTerminal={openInTerminal}
        openFind={() => setFindOpen(true)}
        rename={actions.rename}
      />
      {state.paneCount > 1 ? (
        <button
          type="button"
          className={chatViewStyles.iconBtn}
          onClick={() => actions.closePane(pane)}
          title={t('chatMode.closePane')}
          aria-label={t('chatMode.closePane')}
        >
          <X size={14} />
        </button>
      ) : null}
    </span>
  )
}
