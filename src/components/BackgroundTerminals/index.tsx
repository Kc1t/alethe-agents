import { useEffect, useState } from 'react'

import { launchFailed } from '../../lib/terminals/agentLaunches'
import type { Project } from '../../lib/types'
import { type BackgroundTab, useBackgroundTabsStore } from '../../stores/backgroundTabsStore'
import { useProjectsStore } from '../../stores/projectsStore'
import { useTerminalsStore } from '../../stores/terminalsStore'
import { TabTerminal } from '../TerminalPane/TabTerminal'
import styles from './BackgroundTerminals.module.css'

function entryOf(projects: Project[], ref: BackgroundTab) {
  const terminal = projects
    .find((project) => project.id === ref.projectId)
    ?.terminals.find((item) => item.id === ref.terminalId)
  const tab = terminal?.tabs.find((item) => item.id === ref.tabId)
  return terminal && tab && !terminal.disabled ? { terminal, tab } : null
}

/** Forgets the tab once it was removed, turned off or suspended. */
function useDropWhenOver(ref: BackgroundTab, isGone: boolean, isParked: boolean): void {
  const drop = useBackgroundTabsStore((state) => state.drop)
  useEffect(() => {
    if (!isGone && !isParked) return
    if (isGone) launchFailed(ref.tabId, new Error('the terminal was closed'))
    drop(ref.tabId)
  }, [drop, isGone, isParked, ref.tabId])
}

function BackgroundTerminal({ item }: { item: BackgroundTab }) {
  const projects = useProjectsStore((state) => state.projects)
  const isShown = useBackgroundTabsStore((state) => item.tabId in state.shown)
  const drop = useBackgroundTabsStore((state) => state.drop)
  const entry = entryOf(projects, item)
  const ptyId = entry?.tab.ptyId
  const isParked = useTerminalsStore((state) =>
    ptyId ? state.byPtyId[ptyId]?.parked === true : false,
  )
  // One suspended before this start is still marked as such until its new process runs.
  const [wasParked, setWasParked] = useState(isParked)
  if (wasParked && !isParked) setWasParked(false)
  useDropWhenOver(item, entry === null, isParked && !wasParked)

  // A pane that is mounting for this tab says so before effects run. Waiting for this one keeps
  // both from attaching to the same process.
  const [isReady, setIsReady] = useState(false)
  useEffect(() => setIsReady(true), [])

  if (!entry || !isReady || isShown) return null
  return (
    <div className={styles.screen}>
      <TabTerminal
        projectId={item.projectId}
        terminal={entry.terminal}
        tab={entry.tab}
        onLaunchError={() => drop(item.tabId)}
        onExit={() => drop(item.tabId)}
      />
    </div>
  )
}

/**
 * Runs the terminals that agents open or resume while no pane shows them. The person's screen stays
 * where it is, and the terminal is the same one a pane would run.
 */
export function BackgroundTerminals() {
  const tabs = useBackgroundTabsStore((state) => state.tabs)
  if (tabs.length === 0) return null
  return (
    <div className={styles.host} aria-hidden="true">
      {tabs.map((item) => (
        <BackgroundTerminal key={`${item.tabId}:${item.run}`} item={item} />
      ))}
    </div>
  )
}
