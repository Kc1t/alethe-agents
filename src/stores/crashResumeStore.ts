import { create } from 'zustand'

import { resumeAgents, type ResumeStatus } from '../lib/crashResume/resumeAgents'
import type { WorkingAgentRef } from '../lib/crashResume/workingAgents'
import { getLocale, translate } from '../lib/i18n'
import { type AgentType, isShellAgentType } from '../lib/types'
import { useProjectsStore } from './projectsStore'
import { useUiStore } from './uiStore'

export const CRASH_RESUME_MODAL = 'crashResume'

export type CrashResumeRow = {
  ref: WorkingAgentRef
  agent: AgentType
  name: string
  projectName: string
  cwd: string
  status: ResumeStatus
}

export type CrashResumePhase = 'review' | 'running' | 'done'

type CrashResumeState = {
  rows: CrashResumeRow[]
  phase: CrashResumePhase
  sent: number
  /** Lists the interrupted agents that are still open and asks before resuming them. */
  offer: (refs: WorkingAgentRef[]) => void
  start: () => Promise<void>
}

function describe(ref: WorkingAgentRef): CrashResumeRow | null {
  const project = useProjectsStore.getState().projects.find((item) => item.id === ref.projectId)
  const terminal = project?.terminals.find((item) => item.id === ref.terminalId)
  const tab = terminal?.tabs.find((item) => item.id === ref.tabId)
  if (!project || !terminal || !tab) return null
  if (!tab.sessionId || isShellAgentType(tab.type)) return null
  return {
    ref,
    agent: tab.type,
    name: terminal.name || tab.name,
    projectName: project.name,
    cwd: tab.cwd || terminal.cwd,
    status: 'queued',
  }
}

const sameRef = (a: WorkingAgentRef, b: WorkingAgentRef) =>
  a.projectId === b.projectId && a.terminalId === b.terminalId && a.tabId === b.tabId

export const useCrashResumeStore = create<CrashResumeState>((set, get) => ({
  rows: [],
  phase: 'review',
  sent: 0,

  offer: (refs) => {
    const rows = refs.map(describe).filter((row): row is CrashResumeRow => row !== null)
    if (!rows.length) return
    set({ rows, phase: 'review', sent: 0 })
    useUiStore.getState().openModal_(CRASH_RESUME_MODAL)
  },

  start: async () => {
    if (get().phase !== 'review') return
    const locale = getLocale()
    set({ phase: 'running' })
    const setStatus = (target: WorkingAgentRef, status: ResumeStatus) =>
      set((state) => ({
        rows: state.rows.map((row) => (sameRef(row.ref, target) ? { ...row, status } : row)),
      }))
    try {
      await resumeAgents(
        get().rows.map((row) => row.ref),
        translate(locale, 'crash.resumeAgentsMessage'),
        undefined,
        setStatus,
      )
    } catch (error) {
      console.warn('[crash-resume] resume run stopped:', error)
    }
    for (const row of get().rows) {
      if (row.status !== 'sent') setStatus(row.ref, 'failed')
    }
    const sent = get().rows.filter((row) => row.status === 'sent').length
    const total = get().rows.length
    set({ phase: 'done', sent })
    useUiStore.getState().pushToast({
      title: translate(locale, 'crash.resumeAgentsDoneTitle'),
      body:
        sent === total
          ? translate(
              locale,
              sent === 1 ? 'crash.resumeAgentsDoneBodyOne' : 'crash.resumeAgentsDoneBodyOther',
              { sent },
            )
          : translate(locale, 'crash.resumeAgentsPartialBody', { sent, total }),
    })
  },
}))
