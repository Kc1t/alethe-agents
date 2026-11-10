import { ArrowLeft, ArrowRight, Pin, Workflow, X } from 'lucide-react'

import { useT } from '../../lib/i18n'
import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import type { MenuItem } from '../ProjectSidebar/ContextMenu'
import { GridTabsToggle } from './GridTabsToggle'
import { useTabReorder } from './useTabReorder'
import styles from './WorkspaceTabStrip.module.css'

type Props = {
  className: string
  /** Opens the tab context menu at the pointer with these items. */
  onTabMenu: (menu: { x: number; y: number; items: MenuItem[] }) => void
}

/** The saved workspace tabs of the top bar, with back and forward through the tab history. */
export function WorkspaceTabStrip({ className, onTabMenu }: Props) {
  const t = useT()
  const setActiveView = useUiStore((s) => s.setActiveView)
  const workspaceTabs = useProjectsStore((s) => s.workspace.tabs)
  const activeWorkspaceTabId = useProjectsStore((s) => s.workspace.activeTabId)
  const historyIndex = useProjectsStore((s) => s.workspace.historyIndex)
  const historyLength = useProjectsStore((s) => s.workspace.history.length)
  const toggleWorkspaceTabPinned = useProjectsStore((s) => s.toggleWorkspaceTabPinned)
  const closeSavedWorkspaceTab = useProjectsStore((s) => s.closeSavedWorkspaceTab)
  const moveWorkspaceTab = useProjectsStore((s) => s.moveWorkspaceTab)
  const tabReorder = useTabReorder(workspaceTabs, moveWorkspaceTab)
  const addWorkspaceTabToCurrent = useProjectsStore((s) => s.addWorkspaceTabToCurrent)
  const activateWorkspaceTab = useProjectsStore((s) => s.activateWorkspaceTab)
  const navigateWorkspaceHistory = useProjectsStore((s) => s.navigateWorkspaceHistory)
  return (
    <div
      className={className}
      role="tablist"
      aria-label={t('ui.titlebar.recentTabs')}
      data-tauri-drag-region
    >
      <div className={styles.historyControls}>
        <button
          type="button"
          className={styles.historyBtn}
          disabled={historyIndex <= 0}
          onClick={() => {
            navigateWorkspaceHistory(-1)
            setActiveView('workspace')
          }}
          title={t('ui.titlebar.back')}
          aria-label={t('ui.titlebar.back')}
        >
          <ArrowLeft size={13} />
        </button>
        <button
          type="button"
          className={styles.historyBtn}
          disabled={historyIndex < 0 || historyIndex >= historyLength - 1}
          onClick={() => {
            navigateWorkspaceHistory(1)
            setActiveView('workspace')
          }}
          title={t('ui.titlebar.forward')}
          aria-label={t('ui.titlebar.forward')}
        >
          <ArrowRight size={13} />
        </button>
      </div>
      {workspaceTabs.map((tab, index) => {
        const active = activeWorkspaceTabId === tab.id
        return (
          <div
            key={tab.id}
            ref={tabReorder.register(tab.id)}
            className={`${styles.groupTab} ${active ? styles.groupTabActive : ''} ${tab.pinned ? styles.groupTabPinned : ''} ${tabReorder.draggingId === tab.id ? styles.groupTabDragging : ''}`}
            style={tabReorder.styleFor(tab.id, index)}
            {...tabReorder.handlers(tab.id)}
            onAuxClick={(event) => {
              // Middle-click closes the tab, matching browser tab-strip convention.
              if (event.button === 1) closeSavedWorkspaceTab(tab.id)
            }}
            onContextMenu={(event) => {
              event.preventDefault()
              const project =
                tab.kind === 'project'
                  ? useProjectsStore.getState().projects.find((item) => item.id === tab.sourceId)
                  : undefined
              const gridTabsItems: MenuItem[] =
                project && project.mode !== 'agentSandbox'
                  ? [
                      {
                        kind: 'item',
                        label: project.gridTabs
                          ? t('projectGrid.tabsOff')
                          : t('projectGrid.tabsOn'),
                        onClick: () =>
                          useProjectsStore
                            .getState()
                            .setProjectGridTabs(project.id, !project.gridTabs),
                      },
                      { kind: 'separator' },
                    ]
                  : []
              onTabMenu({
                x: event.clientX,
                y: event.clientY,
                items: [
                  ...gridTabsItems,
                  {
                    kind: 'item',
                    label: t('ui.workspace.openIndividually'),
                    onClick: () => {
                      activateWorkspaceTab(tab.id)
                      setActiveView('workspace')
                    },
                  },
                  {
                    kind: 'item',
                    label: t('ui.workspace.addToCurrent'),
                    onClick: () => {
                      addWorkspaceTabToCurrent(tab.id)
                      setActiveView('workspace')
                    },
                  },
                  { kind: 'separator' },
                  {
                    kind: 'item',
                    label: t('ui.titlebar.moveTabLeft'),
                    onClick: () => moveWorkspaceTab(tab.id, index - 1),
                  },
                  {
                    kind: 'item',
                    label: t('ui.titlebar.moveTabRight'),
                    onClick: () => moveWorkspaceTab(tab.id, index + 1),
                  },
                  { kind: 'separator' },
                  {
                    kind: 'item',
                    label: tab.pinned ? t('ui.titlebar.unpinTab') : t('ui.titlebar.pinTab'),
                    onClick: () => toggleWorkspaceTabPinned(tab.id),
                  },
                  { kind: 'separator' },
                  {
                    kind: 'item',
                    label: t('ui.titlebar.removeFromTopbar'),
                    danger: true,
                    onClick: () => closeSavedWorkspaceTab(tab.id),
                  },
                ],
              })
            }}
          >
            <button
              type="button"
              role="tab"
              aria-selected={active}
              className={styles.groupTabMain}
              onClick={() => {
                activateWorkspaceTab(tab.id)
                setActiveView('workspace')
              }}
              title={tab.label}
            >
              {tab.pinned ? <Pin size={11} className={styles.groupTabPinIcon} /> : null}
              {tab.iconUrl ? (
                <img src={tab.iconUrl} alt="" className={styles.groupTabIcon} />
              ) : tab.kind === 'composition' ? (
                <Workflow size={14} className={styles.groupTabIconSvg} />
              ) : (
                <span
                  className={styles.groupTabDot}
                  style={{ background: tab.color ?? '#6ea8ff' }}
                />
              )}
              <span className={styles.groupTabName}>{tab.label}</span>
            </button>
            {tab.kind === 'project' && tab.sourceId ? (
              <GridTabsToggle projectId={tab.sourceId} />
            ) : null}
            <button
              type="button"
              className={styles.groupTabClose}
              data-tab-no-drag
              onClick={(event) => {
                event.stopPropagation()
                closeSavedWorkspaceTab(tab.id)
              }}
              title={t('ui.titlebar.removeFromTopbar')}
              aria-label={t('ui.titlebar.removeNameFromTopbar', { name: tab.label })}
            >
              <X size={11} />
            </button>
          </div>
        )
      })}
    </div>
  )
}
