import { ArrowRight, FolderPlus, Layers, TerminalSquare } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'

import { formatRelativeTimestamp } from '../../lib/greeting'
import { type TFunction, useT } from '../../lib/i18n'
import type { Project } from '../../lib/types'
import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import { EmptyState } from '../EmptyState'
import { openSample } from '../modals/onboarding/openStarter'
import { ActivityGraph } from './ActivityGraph'
import { HomeBackdrop } from './HomeBackdrop'
import { HomeFooter } from './HomeFooter'
import { HomeHero } from './HomeHero'
import { HomeKbd } from './HomeKbd'
import { HomeNotificationList } from './HomeNotificationList'
import styles from './HomeView.module.css'
import { HomeWhatsNew } from './HomeWhatsNew'
import { SetupWalkthrough } from './SetupWalkthrough'
import { TimeAnalytics } from './TimeAnalytics'
import { UsageStrip } from './UsageStrip'

const RECENT_PROJECTS_LIMIT = 6

export function HomeView() {
  const t = useT()
  const {
    language,
    preferences,
    projects,
    recentProjectIds,
    containers,
    openContainerWithAllPanes,
    setActiveProjectOnly,
  } = useProjectsStore(
    useShallow((s) => ({
      language: s.preferences.language,
      preferences: s.preferences,
      projects: s.projects,
      recentProjectIds: s.workspace.recentProjectIds,
      containers: s.workspace.containers,
      openContainerWithAllPanes: s.openContainerWithAllPanes,
      setActiveProjectOnly: s.setActiveProjectOnly,
    })),
  )

  const { openModal, setActiveView, notifications, clearNotifications } = useUiStore(
    useShallow((s) => ({
      openModal: s.openModal_,
      setActiveView: s.setActiveView,
      notifications: s.notifications,
      clearNotifications: s.clearNotifications,
    })),
  )

  const lastUsedByProject = useMemo(() => {
    const map = new Map<string, number>()
    for (const c of containers) {
      if (c.lastUsedAt) map.set(c.projectId, c.lastUsedAt)
    }
    for (const p of projects) {
      const fromTerminals = p.terminals.reduce((max, t) => Math.max(max, t.lastUsedAt ?? 0), 0)
      const prev = map.get(p.id) ?? 0
      if (fromTerminals > prev) map.set(p.id, fromTerminals)
    }
    return map
  }, [containers, projects])

  const recentProjects = useMemo<Project[]>(() => {
    const byId = new Map(projects.map((p) => [p.id, p]))
    const ordered: Project[] = []
    const seen = new Set<string>()
    for (const id of recentProjectIds) {
      const p = byId.get(id)
      if (p && !seen.has(id)) {
        ordered.push(p)
        seen.add(id)
      }
    }
    // Fill up with the remaining projects, most recently used first.
    if (ordered.length < RECENT_PROJECTS_LIMIT) {
      const rest = projects
        .filter((p) => !seen.has(p.id))
        .sort((a, b) => (lastUsedByProject.get(b.id) ?? 0) - (lastUsedByProject.get(a.id) ?? 0))
      ordered.push(...rest)
    }
    return ordered.slice(0, RECENT_PROJECTS_LIMIT)
  }, [projects, recentProjectIds, lastUsedByProject])

  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const interval = setInterval(() => setNow(new Date()), 30_000)
    return () => clearInterval(interval)
  }, [])

  const handleNewTerminal = () => {
    const target = recentProjects[0] ?? projects[0]
    if (target) {
      openModal('newTerminal', { projectId: target.id })
    } else {
      openModal('newProject')
    }
  }

  const openProject = (project: Project) => {
    setActiveProjectOnly(project.id)
    openContainerWithAllPanes(project.id)
    setActiveView('workspace')
  }

  return (
    <section className={styles.home}>
      <HomeBackdrop
        reducedMotion={preferences.motionPreference === 'reduced'}
        theme={preferences.uiTheme}
      />
      <HomeHero
        className={styles.heroStage}
        now={now}
        recentProjects={recentProjects}
        onNewTerminal={handleNewTerminal}
      />

      <SetupWalkthrough />

      <div className={styles.overviewGrid}>
        <section className={styles.section}>
          <div className={styles.sectionHeader}>
            {t('home.recentProjects')}
            {recentProjects.length > 0 ? (
              <>
                <span className={styles.sectionCount}>{recentProjects.length}</span>
                <button
                  type="button"
                  className={styles.sectionAction}
                  onClick={() => setActiveView('workspace')}
                >
                  {t('home.viewAll')}
                </button>
              </>
            ) : null}
          </div>
          {recentProjects.length > 0 ? (
            <div className={styles.projectGrid}>
              {recentProjects.map((project) => (
                <RecentProjectCard
                  key={project.id}
                  project={project}
                  lastUsedAt={lastUsedByProject.get(project.id) ?? 0}
                  now={now.getTime()}
                  onOpen={() => openProject(project)}
                  t={t}
                />
              ))}
            </div>
          ) : (
            <EmptyState
              icon={<FolderPlus size={22} />}
              title={t('home.projectsEmptyTitle')}
              description={t('home.projectsEmptyDesc')}
              primaryAction={{
                label: t('home.projectsEmptyAction'),
                onClick: () => openModal('newProject'),
              }}
              secondaryAction={{
                label: t('onboarding.starter.openSample'),
                onClick: () => void openSample(),
              }}
            />
          )}
        </section>

        <section className={styles.section}>
          <div className={styles.sectionHeader}>{t('home.startSomething')}</div>
          <div className={styles.actionList}>
            <ActionCard
              icon={<TerminalSquare size={14} />}
              label={t('home.newTerminal')}
              shortcut="Ctrl+T"
              onClick={handleNewTerminal}
            />
            <ActionCard
              icon={<FolderPlus size={14} />}
              label={t('home.newProject')}
              shortcut="Ctrl+Alt+P"
              onClick={() => openModal('newProject')}
            />
            <ActionCard
              icon={<Layers size={14} />}
              label={t('home.newGroup')}
              shortcut="Ctrl+Shift+G"
              onClick={() => openModal('newGroup')}
            />
          </div>
        </section>
      </div>

      <section className={styles.section}>
        <div className={styles.sectionHeader}>{t('home.usageActivity')}</div>
        <UsageStrip />
      </section>

      <section className={`${styles.section} ${styles.timeAnalyticsSection}`}>
        <ActivityGraph />
      </section>

      <section id="time-analytics" className={`${styles.section} ${styles.timeAnalyticsSection}`}>
        <TimeAnalytics />
      </section>

      <div className={styles.bottomGrid}>
        <section className={styles.section}>
          <div className={styles.sectionHeader}>
            {t('home.notifications')}
            {notifications.length > 0 ? (
              <>
                <span className={styles.sectionCount}>{notifications.length}</span>
                <button
                  type="button"
                  className={styles.sectionAction}
                  onClick={() => clearNotifications()}
                >
                  {t('home.clear')}
                </button>
              </>
            ) : null}
          </div>
          <HomeNotificationList
            notifications={notifications}
            now={now}
            language={language}
            theme={preferences.uiTheme}
          />
        </section>

        <section className={styles.section}>
          <div className={styles.sectionHeader}>
            {t('home.whatsNew')}
            <button
              type="button"
              className={styles.sectionAction}
              onClick={() => openModal('whatsNew')}
            >
              {t('home.whatsNewAll')}
            </button>
          </div>
          <HomeWhatsNew language={language} onOpenAll={() => openModal('whatsNew')} />
        </section>
      </div>

      <HomeFooter className={styles.footer} />
    </section>
  )
}

function RecentProjectCard({
  project,
  lastUsedAt,
  now,
  onOpen,
  t,
}: {
  project: Project
  lastUsedAt: number
  now: number
  onOpen: () => void
  t: TFunction
}) {
  const terminalCount = project.terminals.length
  return (
    <button type="button" className={styles.projectCard} onClick={onOpen}>
      <ProjectBadge project={project} />
      <span className={styles.projectInfo}>
        <span className={styles.projectName} title={project.name}>
          {project.name}
        </span>
        <span className={styles.projectMeta}>
          {terminalCount === 1
            ? t('home.terminalsOne', { n: terminalCount })
            : t('home.terminalsMany', { n: terminalCount })}
          {lastUsedAt ? ` · ${formatRelativeTimestamp(lastUsedAt, now)}` : ''}
        </span>
      </span>
      <ArrowRight size={15} className={styles.projectArrow} />
    </button>
  )
}

function ProjectBadge({ project }: { project: Project }) {
  if (project.iconUrl) {
    return <img src={project.iconUrl} alt="" className={styles.projectLogo} draggable={false} />
  }
  const letter = project.name.trim().charAt(0).toUpperCase() || '·'
  return (
    <span
      className={styles.projectLogoFallback}
      style={project.color ? { background: project.color } : undefined}
    >
      {letter}
    </span>
  )
}

function ActionCard({
  icon,
  label,
  shortcut,
  onClick,
}: {
  icon: React.ReactNode
  label: string
  shortcut: string
  onClick: () => void
}) {
  return (
    <button type="button" className={styles.actionCard} onClick={onClick}>
      <span className={styles.actionIcon}>{icon}</span>
      <span className={styles.actionLabel}>{label}</span>
      <span className={styles.actionSpacer} />
      <HomeKbd>{shortcut}</HomeKbd>
    </button>
  )
}
