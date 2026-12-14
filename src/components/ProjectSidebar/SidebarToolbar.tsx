import { Files, Folder, Home, Plus, Search, Settings, SquareTerminal } from 'lucide-react'

import { useT } from '../../lib/i18n'
import { sidebarTabLabel } from '../../lib/plugins'
import { useSidebarViews } from '../../lib/sidebar/viewPlacement'
import { useUiStore } from '../../stores/uiStore'
import styles from './SidebarToolbar.module.css'

export function SidebarToolbar({ activeProjectId }: { activeProjectId: string | null }) {
  const t = useT()
  const activeView = useUiStore((s) => s.activeView)
  const setActiveView = useUiStore((s) => s.setActiveView)
  const sidebarTab = useUiStore((s) => s.leftSidebarTab)
  const setSidebarTab = useUiStore((s) => s.setLeftSidebarTab)
  const openModal = useUiStore((s) => s.openModal_)
  const contributedTabs = useSidebarViews('left')
  return (
    <>
      <div className={styles.sidebarToolbar} aria-label={t('ui.sidebar.navigation')}>
        <button
          type="button"
          className={`${styles.toolbarButton} ${activeView === 'home' ? styles.toolbarButtonActive : ''}`}
          onClick={() => {
            if (sidebarTab === 'chat') setSidebarTab('projects')
            if (activeView !== 'home') {
              setActiveView('home')
            }
          }}
          title={t('ui.sidebar.homeTitle', { shortcut: 'Ctrl+Shift+H' })}
          aria-label={t('ui.sidebar.home')}
        >
          <Home size={14} />
        </button>
        <span className={styles.toolbarDivider} />
        <button
          type="button"
          aria-label={t('ui.sidebar.projects')}
          title={t('ui.sidebar.projects')}
          className={`${styles.toolbarButton} ${activeView !== 'home' && sidebarTab === 'projects' ? styles.toolbarButtonActive : ''}`}
          onClick={() => {
            setSidebarTab('projects')
            setActiveView('workspace')
          }}
        >
          <Folder size={14} />
        </button>
        <button
          type="button"
          aria-label={t('ui.sidebar.files')}
          title={t('ui.sidebar.files')}
          className={`${styles.toolbarButton} ${activeView !== 'home' && sidebarTab === 'files' ? styles.toolbarButtonActive : ''}`}
          onClick={() => {
            setSidebarTab('files')
            setActiveView('workspace')
          }}
        >
          <Files size={14} />
        </button>
        {contributedTabs.map((tab) => {
          const TabIcon = tab.icon
          const label = sidebarTabLabel(t, tab)
          return (
            <button
              key={tab.id}
              type="button"
              aria-label={label}
              title={label}
              className={`${styles.toolbarButton} ${activeView !== 'home' && sidebarTab === tab.id ? styles.toolbarButtonActive : ''}`}
              onClick={() => {
                setSidebarTab(tab.id)
                setActiveView('workspace')
              }}
            >
              <TabIcon size={14} />
            </button>
          )
        })}
        <span className={styles.toolbarSpacer} />
        <button
          type="button"
          className={styles.toolbarButton}
          onClick={() => openModal('findJump')}
          title={t('ui.sidebar.search')}
          aria-label={t('ui.sidebar.search')}
        >
          <Search size={14} />
        </button>
        <button
          type="button"
          className={`${styles.toolbarButton} ${styles.toolbarCreateButton}`}
          onClick={() => openModal('newProject')}
          title={t('ui.sidebar.newProjectTitle', { shortcut: 'Ctrl+Alt+P' })}
          aria-label={t('ui.sidebar.newProject')}
        >
          <Plus size={15} />
        </button>
        <button
          type="button"
          className={styles.toolbarButton}
          onClick={() => openModal('preferences')}
          title={t('profile.preferences')}
          aria-label={t('profile.preferences')}
        >
          <Settings size={14} />
        </button>
      </div>
      <button
        type="button"
        className={styles.newAgentButton}
        onClick={() => {
          if (activeProjectId) {
            openModal('newTerminal', { projectId: activeProjectId })
          } else {
            openModal('newProject')
          }
        }}
        title={`${t('ui.sidebar.newAgent')}  Ctrl+T`}
      >
        <SquareTerminal size={14} className={styles.newAgentIcon} />
        <span>{t('ui.sidebar.newAgent')}</span>
        <kbd>Ctrl+T</kbd>
      </button>
    </>
  )
}
