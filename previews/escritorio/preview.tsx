/**
 * Development-only preview of the Office plugin, served by `npm run dev` at
 * /previews/escritorio/index.html. It is not part of the app bundle: nothing in src/ imports it,
 * and the plugin itself only ever reads the real plugin context. The scripted sessions below
 * exist so the scene can be looked at in a plain browser, where Tauri commands do not work.
 *
 * Query parameters: `lang=pt-BR|zh-CN|en`, `theme=<theme id>`, `agents=<1..12>` (how many of the
 * scripted sessions are open), `grow=<seconds>` (start with `start` sessions, default 1, and open the
 * next one every N seconds until `agents` is reached, to watch the office level up).
 */
import '../../src/styles/reset.css'
import '../../src/styles/theme.css'

import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'

import { AgentIcon } from '../../src/components/icons/AgentIcons'
import { agentAccentVar, agentLabel } from '../../src/lib/agentProviders'
import type { Locale } from '../../src/lib/i18n'
import type {
  AgentHookEvent,
  Disposable,
  TerminalExit,
  TerminalSession,
} from '../../src/lib/plugins/types'
import { OfficeView } from '../../src/plugins/escritorio/OfficeView'
import type { OfficeSource } from '../../src/plugins/escritorio/source'
import { useProjectsStore } from '../../src/stores/projectsStore'

const params = new URLSearchParams(location.search)
const slow = Number(params.get('slow') ?? 1)
if (slow > 0 && slow < 1) {
  // the scene animates from rAF timestamps, so scaling them slows every animation evenly
  const nativeFrame = window.requestAnimationFrame.bind(window)
  window.requestAnimationFrame = (callback) => nativeFrame((time) => callback(time * slow))
}
const theme = params.get('theme') ?? 'dark'
document.documentElement.dataset.theme = theme
document.body.style.margin = '0'
document.body.style.background = 'var(--bg)'
const language = (params.get('lang') ?? 'en') as Locale
useProjectsStore.setState((state) => ({
  preferences: { ...state.preferences, language, uiTheme: theme },
}))

const started = Date.now()
type Script = Partial<TerminalSession> & { id: string; agent: string; name: string }
const scripted: Script[] = [
  {
    id: 's1',
    agent: 'claude',
    name: 'api-refactor',
    tabName: 'Main',
    projectName: 'alethe',
    status: 'working',
  },
  { id: 's2', agent: 'codex', name: 'billing-tests', tabName: 'Main', projectName: 'checkout' },
  {
    id: 's3',
    agent: 'shell',
    name: 'dev server',
    tabName: 'npm',
    projectName: 'alethe',
    shell: true,
  },
  { id: 's4', agent: 'opencode', name: 'docs pass', tabName: 'Main', projectName: 'site' },
  {
    id: 's5',
    agent: 'cursor',
    name: 'ui polish',
    tabName: 'Main',
    projectName: 'checkout',
    status: 'working',
  },
  {
    id: 's6',
    agent: 'claude',
    name: 'migration',
    tabName: 'Main',
    projectName: 'infra',
    status: 'offline',
  },
  { id: 's7', agent: 'kimi', name: 'research', tabName: 'Main', projectName: 'site' },
  {
    id: 's8',
    agent: 'antigravity',
    name: 'onboarding',
    tabName: 'Main',
    projectName: 'mobile',
    status: 'working',
  },
  { id: 's9', agent: 'kiro', name: 'spec review', tabName: 'Main', projectName: 'infra' },
  {
    id: 's10',
    agent: 'shell',
    name: 'tests',
    tabName: 'vitest',
    projectName: 'checkout',
    shell: true,
    status: 'working',
  },
  { id: 's11', agent: 'grok', name: 'push setup', tabName: 'Main', projectName: 'mobile' },
  {
    id: 's12',
    agent: 'codex',
    name: 'perf audit',
    tabName: 'Main',
    projectName: 'alethe',
    status: 'working',
  },
]
const all: TerminalSession[] = scripted.map((item, order) => ({
  terminalId: `t-${item.id}`,
  projectId: `p-${item.projectName}`,
  projectName: '',
  tabName: 'Main',
  agentLabel: agentLabel(item.agent),
  shell: false,
  status: 'waiting',
  cwd: `/work/${item.projectName}`,
  tabActive: true,
  visible: true,
  agentSessionId: null,
  disabled: false,
  order,
  startedAt: started - (order + 1) * 7 * 60_000 - order * 13_000,
  ...item,
}))
const target = Math.max(1, Math.min(all.length, Number(params.get('agents') ?? 7)))
const growEvery = Number(params.get('grow') ?? 0)
const sessions: TerminalSession[] = all.slice(
  0,
  growEvery > 0 ? Math.max(1, Math.min(target, Number(params.get('start') ?? 1))) : target,
)

const changeHandlers = new Set<() => void>()
const outputHandlers = new Map<string, (chunk: string) => void>()
const disposable = (dispose: () => void): Disposable => ({ dispose })
const emitChange = () => changeHandlers.forEach((handler) => handler())
const setStatus = (id: string, status: TerminalSession['status']) => {
  const session = sessions.find((item) => item.id === id)
  if (session) session.status = status
  emitChange()
}

// output keeps arriving for the working agent and the shell
setInterval(() => {
  for (const id of ['s1', 's3', 's8', 's10', 's12']) outputHandlers.get(id)?.('…')
}, 300)
if (growEvery > 0) {
  const grow = setInterval(() => {
    if (sessions.length >= target) {
      clearInterval(grow)
      return
    }
    sessions.push(all[sessions.length])
    emitChange()
  }, growEvery * 1000)
}
// the research agent printed something half a minute in, so it is awake but waiting
const celebrateAt = Number(params.get('celebrateAt') ?? 58)
setTimeout(() => outputHandlers.get('s7')?.('…'), Math.max(0, celebrateAt - 28) * 1000)
// the cursor agent finishes its turn
setTimeout(() => setStatus('s5', 'waiting'), celebrateAt * 1000)

const source: OfficeSource = {
  sessions: () => sessions.map((session) => ({ ...session })),
  onChange: (handler) => {
    changeHandlers.add(handler)
    return disposable(() => changeHandlers.delete(handler))
  },
  onOutput: (id, handler) => {
    outputHandlers.set(id, handler)
    return disposable(() => outputHandlers.delete(id))
  },
  onExit: (_id: string, _handler: (exit: TerminalExit) => void) => disposable(() => undefined),
  readScreen: (id) =>
    id === 's2' ? ' Do you want to proceed?\n ❯ 1. Yes\n   2. No, and tell Codex what to do' : '',
  onHook: (_handler: (event: AgentHookEvent) => void) => disposable(() => undefined),
  snapshot: () => ({
    projects: [...new Set(sessions.map((session) => session.projectName))].map((name) => ({
      id: `p-${name}`,
      name,
      path: `/work/${name}`,
    })),
    terminals: sessions.map((session) => ({
      id: session.terminalId,
      projectId: session.projectId,
      projectName: session.projectName,
      name: session.name,
      agent: session.agent,
      agentLabel: session.agentLabel,
      cwd: session.cwd,
      running: true,
      busy: session.status === 'working',
    })),
    agents: [],
    focusedProjectId: null,
    focusedTerminalId: null,
  }),
  focusSession: async (id) => console.info('[preview] focus session', id),
  focusTerminal: (id) => console.info('[preview] focus terminal', id),
  accent: (agent) => agentAccentVar(agent),
  AgentIcon: ({ agent, size }) => <AgentIcon type={agent} size={size} theme={theme} />,
  reducedMotion: () => false,
  onAppearanceChange: () => disposable(() => undefined),
}

function Preview() {
  const [, force] = useState(0)
  useEffect(() => {
    ;(window as unknown as { __officeReady: boolean }).__officeReady = true
    force(1)
  }, [])
  return (
    <div style={{ height: '100vh', padding: 16, boxSizing: 'border-box' }}>
      <OfficeView source={source} />
    </div>
  )
}

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <Preview />
  </StrictMode>,
)
