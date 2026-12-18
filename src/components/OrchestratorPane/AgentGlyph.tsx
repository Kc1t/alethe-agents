import { Cpu } from 'lucide-react'

import { parseAgentType } from '../../lib/agents/agentProviders'
import type { Theme } from '../../lib/types'
import { AgentIcon } from '../icons/AgentIcons'

export type AgentGlyphProps = {
  agent: string | null
  theme: Theme
  size?: number
  title?: string
  /** The caller's own CSS module class for the glyph wrapper (`.glyph` in both consumers today). */
  className: string
}

export function AgentGlyph({ agent, theme, size = 15, title, className }: AgentGlyphProps) {
  const type = parseAgentType(agent)
  return (
    <span className={className} title={title} aria-hidden>
      {type ? <AgentIcon type={type} size={size} theme={theme} /> : <Cpu size={size} />}
    </span>
  )
}
