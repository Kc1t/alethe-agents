import { paneContributions } from '../../lib/plugins'
import { DiffPane } from '../DiffPane'
import { ImagePane } from '../ImagePane'
import { PluginDetailPane } from '../PluginDetailPane'
import { TerminalPane } from '../TerminalPane'
import {
  ChatGridPane,
  GraphifyPane,
  MarkdownPane,
  OrchestratorPane,
  PaneLoading,
  VideoPane,
  WebPane,
  WorkerPane,
} from './corePaneViews'

const LOADING = <PaneLoading messageKey="ws.paneLoading" />

/** The default pane, used for any kind with no contribution of its own. */
export const TERMINAL_PANE_ID = 'terminal'

/**
 * Core panes go through the same registry as plugin panes, so there is a single
 * lookup path and a plugin cannot silently shadow a built-in kind.
 */
export function registerCorePanes(): void {
  if (!paneContributions.has('chat')) {
    paneContributions.add('core', { id: 'chat', component: ChatGridPane, fallback: LOADING })
  }
  if (paneContributions.has(TERMINAL_PANE_ID)) return

  paneContributions.add('core', { id: TERMINAL_PANE_ID, component: TerminalPane })
  paneContributions.add('core', {
    id: 'graphify',
    component: GraphifyPane,
    fallback: <PaneLoading messageKey="ws.paneLoadingGraph" />,
  })
  paneContributions.add('core', {
    id: 'markdown',
    component: MarkdownPane,
    fallback: <PaneLoading messageKey="ws.paneLoadingMarkdown" />,
  })
  paneContributions.add('core', {
    id: 'file',
    component: MarkdownPane,
    fallback: <PaneLoading messageKey="ws.paneLoadingMarkdown" />,
  })
  paneContributions.add('core', { id: 'web', component: WebPane, fallback: LOADING })
  paneContributions.add('core', { id: 'video', component: VideoPane, fallback: LOADING })
  paneContributions.add('core', { id: 'image', component: ImagePane })
  paneContributions.add('core', { id: 'diff', component: DiffPane })
  paneContributions.add('core', {
    id: 'orchestrator',
    component: OrchestratorPane,
    fallback: LOADING,
  })
  paneContributions.add('core', { id: 'worker', component: WorkerPane, fallback: LOADING })
  paneContributions.add('core', { id: 'plugin', component: PluginDetailPane })
}
