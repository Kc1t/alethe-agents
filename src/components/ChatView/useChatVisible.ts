import { useUiStore } from '../../stores/uiStore'
import { useWorkspaceSurface } from '../WorkspaceView/workspaceSurface'

/** Hidden workspace chats retain their DOM but must not force layout through scroll observers. */
export function useChatVisible(): boolean {
  const view = useUiStore((state) => state.activeView)
  const surface = useWorkspaceSurface()
  return surface ? view === 'workspace' && surface.active : view === 'chat' || view === 'workspace'
}
