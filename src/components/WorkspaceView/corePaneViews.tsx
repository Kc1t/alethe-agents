import { lazy } from 'react'

import type { MessageKey } from '../../lib/i18n'
import { useT } from '../../lib/i18n'
import type { PaneProps } from '../../lib/plugins'
import {
  loadChatGrid,
  loadGraphify,
  loadMarkdown,
  loadOrchestrator,
  loadVideo,
  loadWeb,
  loadWorker,
} from './corePaneChunks'
import styles from './WorkspaceView.module.css'

const GraphifyView = lazy(() => loadGraphify().then((m) => ({ default: m.GraphifyView })))
export const MarkdownPane = lazy(() => loadMarkdown().then((m) => ({ default: m.MarkdownPane })))
export const OrchestratorPane = lazy(() =>
  loadOrchestrator().then((m) => ({ default: m.OrchestratorPane })),
)
export const WorkerPane = lazy(() => loadWorker().then((m) => ({ default: m.WorkerPane })))
export const WebPane = lazy(() => loadWeb().then((m) => ({ default: m.WebPane })))
export const VideoPane = lazy(() => loadVideo().then((m) => ({ default: m.VideoPane })))
export const ChatGridPane = lazy(() => loadChatGrid().then((m) => ({ default: m.ChatGridPane })))

export function PaneLoading({ messageKey }: { messageKey: MessageKey }) {
  const t = useT()
  return <div className={styles.paneLoading}>{t(messageKey)}</div>
}

export function GraphifyPane({ projectId, terminal }: PaneProps) {
  return <GraphifyView repo={terminal.cwd} projectId={projectId} terminalId={terminal.id} />
}
