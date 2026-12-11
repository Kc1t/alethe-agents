import { lazy } from 'react'

import type { MessageKey } from '../../lib/i18n'
import { useT } from '../../lib/i18n'
import type { PaneProps } from '../../lib/plugins'
import styles from './WorkspaceView.module.css'

const GraphifyView = lazy(() =>
  import('../GraphifyView').then((m) => ({ default: m.GraphifyView })),
)
export const MarkdownPane = lazy(() =>
  import('../MarkdownPane').then((m) => ({ default: m.MarkdownPane })),
)

export function PaneLoading({ messageKey }: { messageKey: MessageKey }) {
  const t = useT()
  return <div className={styles.paneLoading}>{t(messageKey)}</div>
}

export function GraphifyPane({ projectId, terminal }: PaneProps) {
  return <GraphifyView repo={terminal.cwd} projectId={projectId} terminalId={terminal.id} />
}
