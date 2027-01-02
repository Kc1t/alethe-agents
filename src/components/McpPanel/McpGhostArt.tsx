import { FileText, Plug } from 'lucide-react'
import type { ReactElement } from 'react'

import { GhostLine } from '../ui/EmptyPreview'
import styles from './McpGhostArt.module.css'

const GHOST_SERVERS = [
  { name: '58%', agents: 3 },
  { name: '42%', agents: 2 },
  { name: '66%', agents: 1 },
] as const

const GHOST_SKILLS = [
  { name: '48%', summary: '78%' },
  { name: '62%', summary: '64%' },
  { name: '38%', summary: '72%' },
] as const

const GHOST_DOC_LINES = ['92%', '84%', '96%', '58%'] as const

export function GhostServerRows(): ReactElement {
  return (
    <div className={styles.rows}>
      {GHOST_SERVERS.map((server) => (
        <div key={server.name} className={styles.row}>
          <Plug size={13} />
          <GhostLine width={server.name} />
          <span className={styles.dots}>
            {Array.from({ length: server.agents }, (_, index) => (
              <i key={index} />
            ))}
          </span>
        </div>
      ))}
    </div>
  )
}

export function GhostSkillRows(): ReactElement {
  return (
    <div className={styles.rows}>
      {GHOST_SKILLS.map((skill) => (
        <div key={skill.name} className={styles.row}>
          <FileText size={13} />
          <div className={styles.lines}>
            <GhostLine width={skill.name} />
            <GhostLine width={skill.summary} />
          </div>
        </div>
      ))}
    </div>
  )
}

export function GhostSkillDoc(): ReactElement {
  return (
    <div className={styles.doc}>
      <div className={styles.docHead}>
        <FileText size={14} />
        <GhostLine width="44%" />
      </div>
      {GHOST_DOC_LINES.map((width) => (
        <GhostLine key={width} width={width} />
      ))}
    </div>
  )
}
