import { getCurrentWindow } from '@tauri-apps/api/window'
import {
  Home,
  Maximize2,
  Menu,
  Minus,
  Newspaper,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Pencil,
  RefreshCw,
  Users,
  X,
} from 'lucide-react'
import { useState } from 'react'

import { requestAppClose } from '../../hooks/useCloseConfirmation'
import { useT } from '../../lib/i18n'
import { useSidebarViews } from '../../lib/sidebar/viewPlacement'
import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import { ContextMenu, type MenuItem } from '../ProjectSidebar/ContextMenu'
import { NotificationHistory } from './NotificationHistory'
import { PomodoroTitleBarPill } from './PomodoroTitleBarPill'
import { RemoteDevicePill } from './RemoteDevicePill'
import styles from './TitleBar.module.css'
import { MemoryPillButton, Router9PillButton } from './TitleBarPills'
import { TitleBarUsagePills } from './TitleBarUsagePills'
import { UiStallPill } from './UiStallPill'
import { useTitleBarUsagePolling } from './useTitleBarUsagePolling'
import { useWindowFocusedRef, useWindowTitle } from './useTitleBarWindow'
import { WorkspaceTabStrip } from './WorkspaceTabStrip'

const APP_TITLE = import.meta.env.DEV ? '(DEV) Alethe' : 'Alethe'

export function TitleBar() {
  const t = useT()
  const toggleMainMenu = useUiStore((s) => s.toggleMainMenu)
  const ramMb = useUiStore((s) => s.ramMb)
  const updateInfo = useUiStore((s) => s.updateInfo)
  const openModal = useUiStore((s) => s.openModal_)
  const activeView = useUiStore((s) => s.activeView)
  const setActiveView = useUiStore((s) => s.setActiveView)
  const workspaceTabs = useProjectsStore((s) => s.workspace.tabs)
  const profiles = useProjectsStore((s) => s.profiles)
  const activeProfileId = useProjectsStore((s) => s.activeProfileId)
  const preferences = useProjectsStore((s) => s.preferences)
  const setPreferences = useProjectsStore((s) => s.setPreferences)
  const rightSidebarTabs = useSidebarViews('right')
  const rightPanelEnabled = preferences.enabledFeatures.mcp || rightSidebarTabs.length > 0
  const [tabMenu, setTabMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null)
  const activeProfile = profiles.find((profile) => profile.id === activeProfileId) ?? null
  const threeAreas = preferences.topbarStyle === 'three-areas'

  const activeRef = useWindowFocusedRef()

  useTitleBarUsagePolling(activeRef)

  useWindowTitle(APP_TITLE)

  return (
    <div
      className={styles.bar}
      data-style={preferences.topbarStyle}
      data-tauri-drag-region
      style={
        {
          '--topbar-left-width': preferences.leftSidebarVisible
            ? `${Math.max(preferences.leftSidebarWidth, 38)}px`
            : '38px',
          '--topbar-right-width': preferences.rightSidebarVisible
            ? `${preferences.rightSidebarWidth}px`
            : '38px',
        } as React.CSSProperties
      }
    >
      <div className={styles.barStart} data-tauri-drag-region>
        <button
          type="button"
          className={styles.iconBtn}
          onClick={toggleMainMenu}
          title={t('ui.titlebar.menu')}
          aria-label={t('ui.titlebar.menu')}
        >
          <Menu size={14} />
        </button>
        <button
          type="button"
          className={`${styles.iconBtn} ${preferences.leftSidebarVisible ? styles.iconBtnActive : ''}`}
          onClick={() => setPreferences({ leftSidebarVisible: !preferences.leftSidebarVisible })}
          title={`${
            preferences.leftSidebarVisible
              ? t('ui.titlebar.closeSidebar')
              : t('ui.titlebar.openSidebar')
          } (Ctrl+B)`}
          aria-label={
            preferences.leftSidebarVisible
              ? t('ui.titlebar.closeSidebar')
              : t('ui.titlebar.openSidebar')
          }
          aria-pressed={preferences.leftSidebarVisible}
        >
          {preferences.leftSidebarVisible ? (
            <PanelLeftClose size={14} />
          ) : (
            <PanelLeftOpen size={14} />
          )}
        </button>
        <button
          type="button"
          className={`${styles.iconBtn} ${activeView === 'home' ? styles.iconBtnActive : ''}`}
          onClick={() => {
            if (useUiStore.getState().leftSidebarTab === 'chat')
              useUiStore.getState().setLeftSidebarTab('projects')
            setActiveView('home')
          }}
          title={t('ui.sidebar.homeTitle', { shortcut: 'Ctrl+Shift+H' })}
          aria-label={t('ui.sidebar.home')}
          aria-pressed={activeView === 'home'}
        >
          <Home size={14} />
        </button>
        {threeAreas ? (
          <button
            type="button"
            className={`${styles.iconBtn} ${updateInfo ? styles.whatsNewPending : ''}`}
            onClick={() => openModal('whatsNew')}
            title={t('whatsNew.button')}
            aria-label={t('whatsNew.button')}
          >
            <Newspaper size={13} />
            {updateInfo ? <span className={styles.whatsNewDot} /> : null}
          </button>
        ) : null}
      </div>
      {workspaceTabs.length > 0 ? (
        <WorkspaceTabStrip className={styles.groupTabs} onTabMenu={setTabMenu} />
      ) : null}
      <div className={styles.spacer} data-tauri-drag-region />
      <div className={styles.barEnd} data-tauri-drag-region>
        <div className={styles.widgets} data-tauri-drag-region>
          <div className={styles.utilityGroup}>
            <NotificationHistory />
            {!threeAreas ? (
              <button
                type="button"
                className={`${styles.iconBtn} ${updateInfo ? styles.whatsNewPending : ''}`}
                onClick={() => openModal('whatsNew')}
                title={t('whatsNew.button')}
                aria-label={t('whatsNew.button')}
              >
                <Newspaper size={13} />
                {updateInfo ? <span className={styles.whatsNewDot} /> : null}
              </button>
            ) : null}
            {!threeAreas && preferences.topbarShowSync ? (
              <button
                type="button"
                className={styles.syncPill}
                title={t('sync.title')}
                aria-label={t('sync.title')}
                onClick={() => openModal('sync')}
              >
                <RefreshCw size={12} />
              </button>
            ) : null}
            <PomodoroTitleBarPill />
            {!threeAreas && preferences.topbarShowProfile ? (
              <button
                type="button"
                className={styles.profilePill}
                title={t('profile.manageAccounts')}
                onClick={() => openModal('profiles')}
              >
                <Users size={12} />
                <span className={styles.profilePillLabel}>
                  {activeProfile?.name ?? t('profile.localAccount')}
                </span>
              </button>
            ) : null}
          </div>
          <div className={styles.statusGroup}>
            <RemoteDevicePill activeRef={activeRef} />
            <TitleBarUsagePills />
            <UiStallPill />
            {preferences.topbarShowMemory && ramMb !== null ? (
              <MemoryPillButton ramMb={ramMb} />
            ) : null}
            {preferences.topbarShowRouter9 ? <Router9PillButton /> : null}
            <button
              type="button"
              className={styles.editWidgets}
              title={t('ui.titlebar.customize')}
              aria-label={t('ui.titlebar.customize')}
              onClick={() => openModal('topbarSettings')}
            >
              <Pencil size={12} />
            </button>
          </div>
        </div>
        {rightPanelEnabled ? (
          <button
            type="button"
            className={`${styles.iconBtn} ${styles.rightSidebarBtn} ${preferences.rightSidebarVisible ? styles.iconBtnActive : ''}`}
            onClick={() =>
              setPreferences({ rightSidebarVisible: !preferences.rightSidebarVisible })
            }
            title={
              preferences.rightSidebarVisible
                ? t('ui.titlebar.closeRightSidebar')
                : t('ui.titlebar.openRightSidebar')
            }
            aria-label={
              preferences.rightSidebarVisible
                ? t('ui.titlebar.closeRightSidebar')
                : t('ui.titlebar.openRightSidebar')
            }
            aria-pressed={preferences.rightSidebarVisible}
          >
            {preferences.rightSidebarVisible ? (
              <PanelRightClose size={14} />
            ) : (
              <PanelRightOpen size={14} />
            )}
          </button>
        ) : null}
        <button
          type="button"
          className={styles.windowBtn}
          onClick={() => void getCurrentWindow().minimize()}
          title={t('ui.titlebar.minimize')}
          aria-label={t('ui.titlebar.minimize')}
        >
          <Minus size={14} />
        </button>
        <button
          type="button"
          className={styles.windowBtn}
          onClick={() => void getCurrentWindow().toggleMaximize()}
          title={t('ui.titlebar.maximize')}
          aria-label={t('ui.titlebar.maximize')}
        >
          <Maximize2 size={12} />
        </button>
        <button
          type="button"
          className={`${styles.windowBtn} ${styles.close}`}
          onClick={() => void requestAppClose()}
          title={t('ui.titlebar.close')}
          aria-label={t('ui.titlebar.close')}
        >
          <X size={14} />
        </button>
      </div>
      {tabMenu ? (
        <ContextMenu
          x={tabMenu.x}
          y={tabMenu.y}
          items={tabMenu.items}
          onClose={() => setTabMenu(null)}
        />
      ) : null}
    </div>
  )
}
