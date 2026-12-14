import { CheckCircle2, ChevronDown, FolderOpen, Send } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'

import { resolveUnrestrictedFlag } from '../../lib/agents/agentProviders'
import { useT } from '../../lib/i18n'
import { pickDirectory } from '../../lib/platform/dialog'
import type { AgentType, Project } from '../../lib/types'
import { getProjectDefaultCwd, useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import { AgentIcon } from '../icons/AgentIcons'
import styles from './HomeQuickLaunch.module.css'

const QUICK_AGENTS: Array<{ type: AgentType; label: string }> = [
  { type: 'claude', label: 'Claude' },
  { type: 'codex', label: 'Codex' },
  { type: 'copilot', label: 'GitHub Copilot' },
  { type: 'cursor', label: 'Cursor' },
  { type: 'antigravity', label: 'Antigravity' },
  { type: 'opencode', label: 'OpenCode' },
]

function compactWorkspacePath(path: string): string {
  const homeCollapsed = path.replace(/^[A-Za-z]:[\\/]Users[\\/][^\\/]+/i, '~')
  const parts = homeCollapsed.split(/[\\/]/).filter(Boolean)
  if (parts.length <= 4) return homeCollapsed
  const separator = homeCollapsed.includes('\\') ? '\\' : '/'
  return `${homeCollapsed.startsWith('~') ? `~${separator}` : ''}…${separator}${parts.slice(-3).join(separator)}`
}

type Props = {
  recentProjects: Project[]
}

/** The terminal-styled prompt on Home: pick an agent, a folder and a mode, then send a first prompt
 *  to a new terminal in the target project. */
export function HomeQuickLaunch({ recentProjects }: Props) {
  const t = useT()
  const { preferences, projects, setActiveProjectOnly, createAgentTerminal } = useProjectsStore(
    useShallow((s) => ({
      preferences: s.preferences,
      projects: s.projects,
      setActiveProjectOnly: s.setActiveProjectOnly,
      createAgentTerminal: s.createAgentTerminal,
    })),
  )

  const { setActiveView, setActiveTerminal, requestPaneFocus } = useUiStore(
    useShallow((s) => ({
      setActiveView: s.setActiveView,
      setActiveTerminal: s.setActiveTerminal,
      requestPaneFocus: s.requestPaneFocus,
    })),
  )

  const quickAgents = QUICK_AGENTS.filter((agent) => preferences.enabledAgents[agent.type])
  const fallbackQuickTarget = recentProjects[0] ?? projects[0] ?? null
  const [quickProjectId, setQuickProjectId] = useState(() => fallbackQuickTarget?.id ?? '')
  const quickTarget =
    projects.find((project) => project.id === quickProjectId) ?? fallbackQuickTarget
  const [quickAgentRaw, setQuickAgent] = useState<AgentType>('claude')
  const quickAgentMenuRef = useRef<HTMLDetailsElement>(null)
  const quickModeMenuRef = useRef<HTMLDetailsElement>(null)
  const [quickUnrestricted, setQuickUnrestricted] = useState(false)
  const quickPromptRef = useRef<HTMLInputElement>(null)
  const [quickCwd, setQuickCwd] = useState('')

  const quickAgent = quickAgents.some((agent) => agent.type === quickAgentRaw)
    ? quickAgentRaw
    : (quickAgents[0]?.type ?? 'claude')
  const quickAgentLabel =
    QUICK_AGENTS.find((agent) => agent.type === quickAgent)?.label ?? quickAgent

  useEffect(() => {
    if (quickTarget && quickTarget.id !== quickProjectId) setQuickProjectId(quickTarget.id)
  }, [quickProjectId, quickTarget])

  useEffect(() => {
    if (!quickCwd && quickTarget) setQuickCwd(getProjectDefaultCwd(quickTarget, projects))
  }, [projects, quickCwd, quickTarget])

  const browseQuickFolder = async () => {
    const folder = await pickDirectory({ defaultPath: quickCwd || undefined })
    if (folder) setQuickCwd(folder)
  }

  const submitQuickPrompt = async (event: React.FormEvent) => {
    event.preventDefault()
    const prompt = quickPromptRef.current?.value.trim() ?? ''
    if (!quickTarget || !prompt) return
    const cwd = quickCwd.trim() || getProjectDefaultCwd(quickTarget, projects)
    const flag = quickUnrestricted ? resolveUnrestrictedFlag(quickAgent) : null
    const label = QUICK_AGENTS.find((agent) => agent.type === quickAgent)?.label ?? quickAgent
    const terminal = await createAgentTerminal(quickTarget.id, {
      name: label,
      cwd,
      firstTab: {
        type: quickAgent,
        cwd,
        extraArgs: flag ? [flag] : undefined,
        initialInput: prompt,
      },
    })
    setActiveProjectOnly(quickTarget.id)
    useProjectsStore.getState().focusWorkspaceTerminal(quickTarget.id, terminal.id)
    setActiveTerminal(quickTarget.id, terminal.id)
    requestPaneFocus(terminal.id)
    if (quickPromptRef.current) quickPromptRef.current.value = ''
    setActiveView('workspace')
  }

  return (
    <form className={styles.quickLaunch} onSubmit={(e) => void submitQuickPrompt(e)}>
      <div className={styles.quickTerminalBar} aria-hidden="true">
        <span className={`${styles.quickTerminalDot} ${styles.quickTerminalClose}`} />
        <span className={`${styles.quickTerminalDot} ${styles.quickTerminalWait}`} />
        <span className={`${styles.quickTerminalDot} ${styles.quickTerminalReady}`} />
        <span className={styles.quickTerminalTitle}>{t('home.quickTerminalTitle')}</span>
      </div>
      <label className={styles.quickPromptLine}>
        <span aria-hidden="true">›</span>
        <input
          ref={quickPromptRef}
          className={styles.quickPrompt}
          placeholder={t('home.quickPromptPlaceholder')}
          aria-label={t('home.quickPrompt')}
          required
        />
      </label>
      <div className={styles.quickToolbar}>
        <details
          ref={quickAgentMenuRef}
          className={styles.quickAgentMenu}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false
          }}
        >
          <summary title={t('home.quickAgent')} aria-label={t('home.quickAgent')}>
            <AgentIcon type={quickAgent} size={15} theme={preferences.uiTheme} />
            <span className={styles.quickControlLabel}>{t('home.quickAgentShort')}:</span>
            <span>{quickAgentLabel}</span>
            <ChevronDown size={10} />
          </summary>
          <div className={styles.quickAgentOptions}>
            {quickAgents.map((agent) => (
              <button
                key={agent.type}
                type="button"
                className={quickAgent === agent.type ? styles.quickAgentActive : ''}
                title={agent.label}
                aria-label={agent.label}
                onClick={() => {
                  setQuickAgent(agent.type)
                  quickAgentMenuRef.current?.removeAttribute('open')
                }}
              >
                <AgentIcon type={agent.type} size={19} theme={preferences.uiTheme} />
                <span>{agent.label}</span>
                {quickAgent === agent.type ? <CheckCircle2 size={13} /> : null}
              </button>
            ))}
          </div>
        </details>
        <button
          type="button"
          className={styles.quickProject}
          onClick={() => void browseQuickFolder()}
          title={quickCwd || t('term.chooseFolder')}
          aria-label={t('term.chooseFolder')}
        >
          <FolderOpen size={13} />
          <span className={styles.quickControlLabel}>{t('home.quickPath')}:</span>
          <span className={styles.quickPathValue}>
            {compactWorkspacePath(quickCwd || t('home.quickFolderPlaceholder'))}
          </span>
          <ChevronDown size={10} />
        </button>
        <details
          ref={quickModeMenuRef}
          className={styles.quickMode}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false
          }}
        >
          <summary aria-label={t('home.quickPermissions')}>
            <span className={styles.quickModeDot} aria-hidden="true" />
            <span className={styles.quickControlLabel}>{t('home.quickMode')}:</span>
            <span>
              {quickUnrestricted ? t('home.quickUnrestricted') : t('home.quickRestricted')}
            </span>
            <ChevronDown size={10} />
          </summary>
          <div className={`${styles.quickSelectOptions} ${styles.quickModeOptions}`}>
            {(['restricted', 'unrestricted'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                className={
                  quickUnrestricted === (mode === 'unrestricted') ? styles.quickSelectActive : ''
                }
                onClick={() => {
                  setQuickUnrestricted(mode === 'unrestricted')
                  quickModeMenuRef.current?.removeAttribute('open')
                }}
              >
                <span className={styles.quickModeDot} aria-hidden="true" />
                <span>
                  {mode === 'unrestricted'
                    ? t('home.quickUnrestricted')
                    : t('home.quickRestricted')}
                </span>
              </button>
            ))}
          </div>
        </details>
        <button
          type="submit"
          className={styles.quickSend}
          disabled={!quickTarget || quickAgents.length === 0}
          title={t('home.quickSend')}
          aria-label={t('home.quickSend')}
        >
          <Send size={14} />
        </button>
      </div>
    </form>
  )
}
