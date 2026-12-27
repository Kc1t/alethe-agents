import { lazy, memo, Suspense, useState } from 'react'

import { loadChatView, loadHomeView } from '../../appViewChunks'
import { AGENT_SANDBOX_ENABLED } from '../../lib/featureFlags'
import { useUiStore } from '../../stores/uiStore'
import { AgentSandbox } from '../AgentSandbox'
import { ErrorBoundary } from '../ErrorBoundary'
import { WorkspaceView as WorkspaceViewRegion } from '../WorkspaceView'
import styles from './MainViews.module.css'

const ChatView = lazy(() => loadChatView().then((module) => ({ default: module.ChatView })))
const HomeView = lazy(() => loadHomeView().then((module) => ({ default: module.HomeView })))
const WhatsNewView = lazy(() =>
  import('../WhatsNewView').then((module) => ({ default: module.WhatsNewView })),
)
const WorkspaceView = memo(WorkspaceViewRegion)

export function MainViews(): React.JSX.Element {
  const activeView = useUiStore((state) => state.activeView)
  const workspaceActive =
    activeView !== 'home' &&
    activeView !== 'chat' &&
    activeView !== 'whatsNew' &&
    !(activeView === 'agentSandbox' && AGENT_SANDBOX_ENABLED)
  const [workspaceVisited, setWorkspaceVisited] = useState(workspaceActive)
  if (workspaceActive && !workspaceVisited) setWorkspaceVisited(true)

  return (
    <div className={styles.views}>
      <div
        className={`${styles.view} ${workspaceActive ? '' : styles.hidden}`}
        aria-hidden={workspaceActive ? undefined : true}
      >
        <ErrorBoundary label="workspace">
          <Suspense fallback={null}>{workspaceVisited ? <WorkspaceView /> : null}</Suspense>
        </ErrorBoundary>
      </div>
      {!workspaceActive ? (
        <div className={styles.view}>
          <ErrorBoundary label="view">
            <Suspense fallback={null}>
              {activeView === 'home' ? (
                <HomeView />
              ) : activeView === 'chat' ? (
                <ChatView />
              ) : activeView === 'whatsNew' ? (
                <WhatsNewView />
              ) : (
                <AgentSandbox />
              )}
            </Suspense>
          </ErrorBoundary>
        </div>
      ) : null}
    </div>
  )
}
