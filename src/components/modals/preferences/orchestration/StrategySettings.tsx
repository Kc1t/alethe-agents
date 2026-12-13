import { Route } from 'lucide-react'

import { useT } from '../../../../lib/i18n'
import { isLightTheme, useAppliedTheme } from '../../../../lib/themes'
import type {
  AgentType,
  OrchestrationSkillProvider,
  OrchestrationSkillSettings,
  OrchestrationStrategy,
  Theme,
} from '../../../../lib/types'
import { useProjectsStore } from '../../../../stores/projectsStore'
import { AgentIcon } from '../../../icons/AgentIcons'
import { Dropdown } from '../../../ui/Dropdown'
import controls from '../../controls.module.css'
import { StrategyArchitecture } from '../StrategyArchitecture'
import orchestrationStyles from './Orchestration.module.css'
import { ChoiceChips, Disclosure, SettingRow } from './rowControls'
import styles from './StrategySettings.module.css'
import { useOrchestrationSettings } from './useOrchestrationSettings'

const STRATEGIES: readonly OrchestrationStrategy[] = [
  'auto',
  'economy',
  'balanced',
  'quality',
  'research',
  'parallel',
  'rescue',
]
const BACKENDS: readonly OrchestrationSkillSettings['backend'][] = ['auto', 'skill', 'mcp']
const SWITCH_POLICIES: readonly OrchestrationSkillSettings['providerSwitch'][] = [
  'ask',
  'automatic',
  'never',
]
const SKILL_PROVIDERS: readonly {
  value: OrchestrationSkillProvider
  label: string
  agent: AgentType
}[] = [
  { value: 'codex', label: 'Codex', agent: 'codex' },
  { value: 'claude', label: 'Claude Code', agent: 'claude' },
  { value: 'agy', label: 'Agy / Antigravity', agent: 'antigravity' },
  { value: 'kimi', label: 'Kimi Code', agent: 'kimi' },
]

function oneOf<T extends string>(list: readonly T[], value: string): T | undefined {
  return list.find((entry) => entry === value)
}

function providerFrom(value: string): OrchestrationSkillProvider | null {
  return SKILL_PROVIDERS.find((provider) => provider.value === value)?.value ?? null
}

function providerOptions(emptyLabel: string, theme: Theme) {
  return [
    { value: '', label: emptyLabel },
    ...SKILL_PROVIDERS.map((provider) => ({
      value: provider.value,
      label: (
        <span className={controls.iconLabel}>
          <AgentIcon type={provider.agent} size={14} theme={theme} />
          {provider.label}
        </span>
      ),
    })),
  ]
}

type Props = {
  onOpenPlaybooks?: () => void
}

export function StrategySettings({ onOpenPlaybooks }: Props) {
  const t = useT()
  const { settings, saveSkill } = useOrchestrationSettings()
  const router9 = useProjectsStore((state) => state.preferences.router9)
  const uiTheme = useProjectsStore((state) => state.preferences.uiTheme)
  const appliedTheme = useAppliedTheme(uiTheme)
  const skill = settings.skill

  return (
    <div className={orchestrationStyles.stack}>
      <ChoiceChips
        label={t('prefs.orchestrationSkillStrategy')}
        value={skill.defaultStrategy}
        options={STRATEGIES.map((value) => ({
          value,
          label: t(`prefs.orchestrationSkillStrategy.${value}`),
        }))}
        onChange={(defaultStrategy) => saveSkill({ defaultStrategy })}
      />
      <StrategyArchitecture
        strategy={skill.defaultStrategy}
        provider={skill.preferredProvider}
        routedThrough9router={Boolean(router9?.enabled && router9.defaultForNewAgents)}
        lightTheme={isLightTheme(appliedTheme)}
      />

      <div className={orchestrationStyles.group}>
        <SettingRow
          label={t('prefs.orchestrationSkillPreferred')}
          hint={t('prefs.orchestrationSkillPreferredHint')}
        >
          <Dropdown
            rootClassName={orchestrationStyles.select}
            value={skill.preferredProvider ?? ''}
            ariaLabel={t('prefs.orchestrationSkillPreferred')}
            options={providerOptions(t('prefs.orchestrationSkillProviderAuto'), uiTheme)}
            onChange={(value) => saveSkill({ preferredProvider: providerFrom(value) })}
          />
        </SettingRow>
        <SettingRow
          label={t('prefs.orchestrationSkillConserve')}
          hint={t('prefs.orchestrationSkillConserveHint')}
        >
          <Dropdown
            rootClassName={orchestrationStyles.select}
            value={skill.conserveProvider ?? ''}
            ariaLabel={t('prefs.orchestrationSkillConserve')}
            options={providerOptions(t('prefs.orchestrationSkillProviderNone'), uiTheme)}
            onChange={(value) => saveSkill({ conserveProvider: providerFrom(value) })}
          />
        </SettingRow>
        {skill.conserveProvider ? (
          <SettingRow label={t('prefs.orchestrationSkillSwitch')}>
            <Dropdown
              rootClassName={orchestrationStyles.select}
              value={skill.providerSwitch}
              ariaLabel={t('prefs.orchestrationSkillSwitch')}
              options={SWITCH_POLICIES.map((value) => ({
                value,
                label: t(`prefs.orchestrationSkillSwitch.${value}`),
              }))}
              onChange={(value) => {
                const providerSwitch = oneOf(SWITCH_POLICIES, value)
                if (providerSwitch) saveSkill({ providerSwitch })
              }}
            />
          </SettingRow>
        ) : null}
      </div>

      <Disclosure label={t('prefs.orchestrationAdvanced')}>
        <div className={orchestrationStyles.group}>
          <SettingRow
            label={t('prefs.orchestrationSkillBackend')}
            hint={t('prefs.orchestrationSkillBackendHint')}
          >
            <Dropdown
              rootClassName={orchestrationStyles.select}
              value={skill.backend}
              ariaLabel={t('prefs.orchestrationSkillBackend')}
              options={BACKENDS.map((value) => ({
                value,
                label: t(`prefs.orchestrationSkillBackend.${value}`),
              }))}
              onChange={(value) => {
                const backend = oneOf(BACKENDS, value)
                if (backend) saveSkill({ backend })
              }}
            />
          </SettingRow>
        </div>
      </Disclosure>

      {onOpenPlaybooks ? (
        <button
          type="button"
          className={`${controls.btn} ${controls.btnSm} ${styles.footerLink}`}
          onClick={onOpenPlaybooks}
        >
          <Route size={14} />
          {t('prefs.strategyDiagramOpenPlaybooks')}
        </button>
      ) : null}
    </div>
  )
}
