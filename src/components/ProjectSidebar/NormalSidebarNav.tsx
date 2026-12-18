import { Folder, FolderPlus, Grid3x3, Home, Plus, Search } from 'lucide-react'

import { useT } from '../../lib/i18n'
import { sidebarTabLabel } from '../../lib/plugins'
import { type useSidebarViews } from '../../lib/sidebar/viewPlacement'
import { type useUiStore } from '../../stores/uiStore'
import styles from './NormalProjectSidebar.module.css'

type UiState = ReturnType<typeof useUiStore.getState>

type NormalSidebarNavProps = {
  activeView: UiState['activeView']
  sidebarTab: UiState['leftSidebarTab']
  setSidebarTab: UiState['setLeftSidebarTab']
  setActiveView: UiState['setActiveView']
  keepHome: boolean
  contributedTabs: ReturnType<typeof useSidebarViews>
  openModal: UiState['openModal_']
}

/** Tab strip, quick search and the projects header of the normal sidebar layout. */
export function NormalSidebarNav({
  activeView,
  sidebarTab,
  setSidebarTab,
  setActiveView,
  keepHome,
  contributedTabs,
  openModal,
}: NormalSidebarNavProps) {
  const t = useT()
  return (
    <>
      <div className={styles.sidebarTabs} role="tablist" aria-label={t('ui.sidebar.navigation')}>
        <button
          type="button"
          role="tab"
          aria-selected={activeView === 'home'}
          className={`${styles.sidebarTab} ${activeView === 'home' ? styles.sidebarTabActive : ''}`}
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
          <span>{t('ui.sidebar.home')}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={sidebarTab === 'projects'}
          aria-label={t('ui.sidebar.projects')}
          title={t('ui.sidebar.projects')}
          className={`${styles.sidebarTab} ${sidebarTab === 'projects' ? styles.sidebarTabActive : ''}`}
          onClick={() => {
            setSidebarTab('projects')
            if (!keepHome) setActiveView('workspace')
          }}
        >
          <Grid3x3 size={14} />
          <span>{t('ui.sidebar.projects')}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={sidebarTab === 'files'}
          aria-label={t('ui.sidebar.files')}
          title={t('ui.sidebar.files')}
          className={`${styles.sidebarTab} ${sidebarTab === 'files' ? styles.sidebarTabActive : ''}`}
          onClick={() => {
            setSidebarTab('files')
            if (!keepHome) setActiveView('workspace')
          }}
        >
          <Folder size={14} />
          <span>{t('ui.sidebar.files')}</span>
        </button>
        {contributedTabs.map((tab) => {
          const TabIcon = tab.icon
          const label = sidebarTabLabel(t, tab)
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={sidebarTab === tab.id}
              aria-label={label}
              title={label}
              className={`${styles.sidebarTab} ${sidebarTab === tab.id ? styles.sidebarTabActive : ''}`}
              onClick={() => {
                setSidebarTab(tab.id)
                if (!keepHome) setActiveView('workspace')
              }}
            >
              <TabIcon size={14} />
              <span>{label}</span>
            </button>
          )
        })}
      </div>

      {
        <div className={styles.quickNavList}>
          <button
            type="button"
            className={styles.quickNavItem}
            onClick={() => openModal('findJump')}
            title={t('ui.sidebar.search')}
          >
            <Search size={15} className={styles.quickNavIcon} />
            <span>{t('ui.sidebar.search')}</span>
          </button>
        </div>
      }

      {sidebarTab === 'projects' ? (
        <header className={styles.header}>
          <span className={styles.title}>{t('ui.sidebar.projects')}</span>
          <div className={styles.headerActions}>
            <button
              type="button"
              className={styles.iconBtn}
              onClick={() => openModal('newGroup')}
              title={t('ui.sidebar.newGroupTitle', {
                shortcut: 'Ctrl+Shift+G',
              })}
              aria-label={t('ui.sidebar.newGroup')}
            >
              <FolderPlus size={14} />
            </button>
            <button
              type="button"
              className={styles.iconBtn}
              onClick={() => openModal('newProject')}
              title={t('ui.sidebar.newProjectTitle', {
                shortcut: 'Ctrl+Alt+P',
              })}
              aria-label={t('ui.sidebar.newProject')}
            >
              <Plus size={14} />
            </button>
          </div>
        </header>
      ) : null}
    </>
  )
}
