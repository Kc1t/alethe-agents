import { ChevronDown } from 'lucide-react'
import { useRef, useState } from 'react'

import { ClaudeIcon, CodexIcon } from '../../components/icons/AgentIcons'
import { useOnClickOutside } from '../../hooks/useOnClickOutside'
import { useOnEscape } from '../../hooks/useOnEscape'
import { modelLabel } from '../../lib/chat/chatStream'
import { useT } from '../../lib/i18n'
import { chatClaudeModels, orchestratorCodexModels } from '../../lib/tauri'
import {
  SUGGEST_DEFAULT_MODEL,
  SUGGEST_EFFORTS,
  type SuggestAgent,
  suggestEngineLabel,
  useCommitSuggestSettings,
} from './commitSuggestSettings'
import styles from './SuggestEngineMenu.module.css'

const CLAUDE_ALIASES = ['haiku', 'sonnet', 'opus']
const AGENTS: SuggestAgent[] = ['claude', 'codex']

type ModelOption = { value: string; label: string }

async function modelOptions(agent: SuggestAgent): Promise<ModelOption[]> {
  if (agent === 'codex') {
    const models = await orchestratorCodexModels().catch(() => [])
    return models.map((model) => ({ value: model.model, label: model.name || model.model }))
  }
  const models = await chatClaudeModels().catch(() => [])
  const listed = models.map((model) => ({ value: model.id, label: model.name }))
  return [
    ...CLAUDE_ALIASES.map((alias) => ({ value: alias, label: modelLabel(alias) })),
    ...listed.filter((model) => !CLAUDE_ALIASES.includes(model.value)),
  ]
}

export function SuggestEngineMenu() {
  const t = useT()
  const settings = useCommitSuggestSettings((state) => state.settings)
  const update = useCommitSuggestSettings((state) => state.update)
  const [open, setOpen] = useState(false)
  const [models, setModels] = useState<ModelOption[] | null>(null)
  const ref = useRef<HTMLDivElement | null>(null)
  useOnClickOutside(ref, () => setOpen(false), open)
  useOnEscape(() => setOpen(false), open)

  const loadModels = (agent: SuggestAgent) => {
    setModels(null)
    void modelOptions(agent).then(setModels)
  }

  const pickAgent = (agent: SuggestAgent) => {
    if (agent === settings.agent) return
    update({ agent, model: SUGGEST_DEFAULT_MODEL[agent], effort: '' })
    loadModels(agent)
  }

  const label = suggestEngineLabel(t, settings.agent, settings.model)

  return (
    <div ref={ref} className={styles.root}>
      <button
        type="button"
        className={styles.trigger}
        aria-expanded={open}
        title={t('git.suggest.engine', { engine: label })}
        onClick={() => {
          if (!open) loadModels(settings.agent)
          setOpen((shown) => !shown)
        }}
      >
        <span className={styles.triggerText}>{label}</span>
        <ChevronDown size={11} />
      </button>
      {open ? (
        <div className={styles.menu}>
          <p className={styles.heading}>{t('git.suggest.settings')}</p>
          <div className={styles.segmented} role="radiogroup">
            {AGENTS.map((agent) => (
              <button
                key={agent}
                type="button"
                role="radio"
                aria-checked={settings.agent === agent}
                className={`${styles.segment} ${settings.agent === agent ? styles.segmentOn : ''}`}
                onClick={() => pickAgent(agent)}
              >
                {agent === 'claude' ? <ClaudeIcon size={13} /> : <CodexIcon size={13} />}
                {t(`chatMode.agent.${agent}`)}
              </button>
            ))}
          </div>
          <label className={styles.field}>
            <span>{t('git.suggest.model')}</span>
            <select
              value={settings.model}
              onChange={(event) => update({ model: event.target.value })}
            >
              <option value="">{t('git.suggest.cliDefault')}</option>
              {settings.model && !models?.some((model) => model.value === settings.model) ? (
                <option value={settings.model}>
                  {modelLabel(settings.model) || settings.model}
                </option>
              ) : null}
              {models?.map((model) => (
                <option key={model.value} value={model.value}>
                  {model.label}
                </option>
              ))}
            </select>
          </label>
          <label className={styles.field}>
            <span>{t('git.suggest.effort')}</span>
            <select
              value={settings.effort}
              onChange={(event) => update({ effort: event.target.value })}
            >
              {SUGGEST_EFFORTS.map((effort) => (
                <option key={effort} value={effort}>
                  {effort ? t(`chatMode.effort.${effort}`) : t('git.suggest.cliDefault')}
                </option>
              ))}
            </select>
          </label>
          <p className={styles.note}>{t('git.suggest.costNote')}</p>
        </div>
      ) : null}
    </div>
  )
}
