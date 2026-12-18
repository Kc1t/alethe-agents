// Each lazily loaded core pane's chunk. The pane registry renders them through `React.lazy`, and
// the app fetches them ahead while it is idle so opening a pane does not wait on the download.
export const loadGraphify = () => import('../GraphifyView')
export const loadMarkdown = () => import('../MarkdownPane')
export const loadOrchestrator = () => import('../OrchestratorPane')
export const loadWorker = () => import('../WorkerPane')
export const loadWeb = () => import('../WebPane')
export const loadVideo = () => import('../VideoPane')
export const loadChatGrid = () => import('../ChatView/ChatGridPane')

/** The lazily loaded panes' chunks, most used first. */
export const PANE_CHUNKS: readonly (() => Promise<unknown>)[] = [
  loadChatGrid,
  loadMarkdown,
  loadWeb,
  loadOrchestrator,
  loadWorker,
  loadVideo,
]
