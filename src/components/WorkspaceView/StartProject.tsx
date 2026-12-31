import { FolderOpen } from 'lucide-react'
import { type ReactElement, useState } from 'react'

import { agentLabel } from '../../lib/agents/agentProviders'
import { useT } from '../../lib/i18n'
import { pickDirectory } from '../../lib/platform/dialog'
import { projectOfFolder } from '../../lib/projects/openFolder'
import type { AgentType } from '../../lib/types'
import { useProjectsStore } from '../../stores/projectsStore'
import { AgentIcon } from '../icons/AgentIcons'
import { Button } from '../ui/Button'
import { cx } from '../ui/cx'
import { EmptyPreview } from '../ui/EmptyPreview'
import { GhostPanes } from './GhostPanes'
import styles from './StartProject.module.css'

const START_AGENTS: AgentType[] = [
  'claude',
  'codex',
  'cursor',
  'antigravity',
  'opencode',
  'shell',
  'wsl',
]

/** Opens the folder as a project, with one terminal of the chosen agent in front. */
async function openFolder(cwd: string, agent: AgentType): Promise<void> {
  const project = await projectOfFolder(cwd)
  const { createTerminal, openTerminalWorkspace } = useProjectsStore.getState()
  const terminal = createTerminal(project.id, {
    name: agentLabel(agent),
    cwd,
    firstTab: { type: agent, cwd, runtimeProfile: 'lean' },
  })
  openTerminalWorkspace(project.id, terminal.id)
}

type AgentPickerProps = {
  agents: AgentType[]
  picked: AgentType
  onPick: (agent: AgentType) => void
}

function AgentPicker({ agents, picked, onPick }: AgentPickerProps): ReactElement {
  const t = useT()
  const theme = useProjectsStore((s) => s.preferences.terminalTheme ?? s.preferences.uiTheme)
  return (
    <div className={styles.agents} role="group" aria-label={t('ws.emptyAgentLabel')}>
      {agents.map((agent) => (
        <button
          key={agent}
          type="button"
          className={cx(styles.agent, agent === picked && styles.picked)}
          aria-pressed={agent === picked}
          onClick={() => onPick(agent)}
        >
          <AgentIcon type={agent} size={14} theme={theme} />
          {agentLabel(agent)}
        </button>
      ))}
    </div>
  )
}

/** The workspace without a project: pick who works, then the folder, and it opens. */
export function StartProject({ onUseForm }: { onUseForm: () => void }): ReactElement {
  const t = useT()
  const enabled = useProjectsStore((s) => s.preferences.enabledAgents)
  const agents = START_AGENTS.filter((agent) => enabled[agent])
  const [wanted, setWanted] = useState<AgentType>('claude')
  const [opening, setOpening] = useState(false)
  const picked = agents.includes(wanted) ? wanted : (agents[0] ?? 'shell')

  const chooseFolder = async (): Promise<void> => {
    setOpening(true)
    try {
      const folder = await pickDirectory({})
      if (folder) await openFolder(folder, picked)
    } finally {
      setOpening(false)
    }
  }

  return (
    <EmptyPreview
      art={<GhostPanes />}
      title={t('ws.emptyProjectTitle')}
      description={t('ws.emptyProjectDesc')}
    >
      <AgentPicker agents={agents} picked={picked} onPick={setWanted} />
      <Button
        type="button"
        variant="primary"
        disabled={opening}
        onClick={() => void chooseFolder()}
      >
        <FolderOpen size={14} aria-hidden />
        {t('ws.emptyFolderAction')}
      </Button>
      <Button type="button" variant="link" className={styles.form} onClick={onUseForm}>
        {t('ws.emptyModalAction')}
      </Button>
    </EmptyPreview>
  )
}
