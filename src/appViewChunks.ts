// The lazily loaded main views' chunks, shared by `React.lazy` in App and the idle prefetch.
export const loadChatView = () => import('./components/ChatView')
export const loadHomeView = () => import('./components/HomeView')
