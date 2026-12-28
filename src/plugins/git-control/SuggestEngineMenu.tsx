import { Check, ChevronDown } from 'lucide-react'
import { useRef, useState } from 'react'

import { ClaudeIcon, CodexIcon } from '../../components/icons/AgentIcons'
import { useOnClickOutside } from '../../hooks/useOnClickOutside'
import { useOnEscape } from '../../hooks/useOnEscape'
import { useT } from '../../lib/i18n'
import {
  findCodexModel,
  type SuggestAgent,
  suggestModelLabel,
  useCommitSuggestSettings,
} from './commitSuggestSettings'
import styles from './SuggestEngineMenu.module.css'

const AGENTS: SuggestAgent[] = ['claude', 'codex']

function AgentMark({ agent }: { agent: SuggestAgent }) {
  return agent === 'claude' ? <ClaudeIcon size={13} /> : <CodexIcon size={13} />
}

export function SuggestEngineMenu() {
  const t = useT()
  const agent = useCommitSuggestSettings((state) => state.agent)
  const codexModel = useCommitSuggestSettings((state) => state.codexModel)
  const pick = useCommitSuggestSettings((state) => state.pick)
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement | null>(null)
  useOnClickOutside(ref, () => setOpen(false), open)
  useOnEscape(() => setOpen(false), open)

  const model = suggestModelLabel(t, agent, codexModel)

  return (
    <div ref={ref} className={styles.root}>
      <button
        type="button"
        className={styles.trigger}
        aria-haspopup="menu"
        aria-expanded={open}
        title={t('git.suggest.engine', { engine: `${t(`chatMode.agent.${agent}`)} · ${model}` })}
        onClick={() => {
          if (!open) void findCodexModel()
          setOpen((shown) => !shown)
        }}
      >
        <AgentMark agent={agent} />
        <span className={styles.triggerText}>{model}</span>
        <ChevronDown size={11} />
      </button>
      {open ? (
        <div className={styles.menu} role="menu">
          <p className={styles.heading}>{t('git.suggest.settings')}</p>
          {AGENTS.map((option) => (
            <button
              key={option}
              type="button"
              role="menuitemradio"
              aria-checked={agent === option}
              className={styles.option}
              onClick={() => {
                pick(option)
                setOpen(false)
              }}
            >
              <span className={styles.optionIcon}>
                <AgentMark agent={option} />
              </span>
              <span className={styles.optionText}>
                <span className={styles.optionName}>{t(`chatMode.agent.${option}`)}</span>
                <span className={styles.optionModel}>
                  {suggestModelLabel(t, option, codexModel)}
                </span>
              </span>
              {agent === option ? <Check size={13} className={styles.check} /> : null}
            </button>
          ))}
          <p className={styles.note}>{t('git.suggest.costNote')}</p>
        </div>
      ) : null}
    </div>
  )
}
