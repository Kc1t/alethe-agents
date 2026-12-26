import {
  Coins,
  Compass,
  GitBranch,
  LifeBuoy,
  type LucideIcon,
  Route,
  Scale,
  ShieldCheck,
  Sparkles,
} from 'lucide-react'

import { useT } from '../../../../lib/i18n'
import type {
  AgentType,
  OrchestrationSkillProvider,
  OrchestrationSkillSettings,
  OrchestrationStrategy,
  Theme,
} from '../../../../lib/types'
import { useProjectsStore } from '../../../../stores/projectsStore'
import { AgentIcon } from '../../../icons/AgentIcons'
import { Button } from '../../../ui/Button'
import { Dropdown } from '../../../ui/Dropdown'
import { IconLabel } from '../../../ui/IconLabel'
import { ChoiceList } from './ChoiceList'
import { ORCHESTRATION_STRATEGIES } from './orchestration.constants'
import orchestrationStyles from './Orchestration.module.css'
import { Disclosure, SettingRow } from './rowControls'
import styles from './StrategySettings.module.css'
import { useOrchestrationSettings } from './useOrchestrationSettings'

const STRATEGY_ICON: Record<OrchestrationStrategy, LucideIcon> = {
  auto: Sparkles,
  economy: Coins,
  balanced: Scale,
  quality: ShieldCheck,
  research: Compass,
  parallel: GitBranch,
  rescue: LifeBuoy,
}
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
        <IconLabel>
          <AgentIcon type={provider.agent} size={14} theme={theme} />
          {provider.label}
        </IconLabel>
      ),
    })),
  ]
}

type Props = {
  onOpenPlaybooks?: (playbook?: string) => void
}

export function StrategySettings({ onOpenPlaybooks }: Props) {
  const t = useT()
  const { settings, saveSkill } = useOrchestrationSettings()
  const uiTheme = useProjectsStore((state) => state.preferences.uiTheme)
  const skill = settings.skill

  return (
    <div className={orchestrationStyles.stack}>
      <ChoiceList
        label={t('prefs.orchestrationSkillStrategy')}
        value={skill.defaultStrategy}
        choices={ORCHESTRATION_STRATEGIES.map((value) => ({
          value,
          icon: STRATEGY_ICON[value],
          label: t(`prefs.orchestrationSkillStrategy.${value}`),
          description: t(`prefs.orchestrationSkillStrategyDesc.${value}`),
        }))}
        onChange={(defaultStrategy) => saveSkill({ defaultStrategy })}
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
        <div className={styles.footer}>
          <p className={styles.footerHint}>{t('prefs.orchestrationStrategyPlaybooksHint')}</p>
          <Button size="sm" type="button" onClick={() => onOpenPlaybooks()}>
            <Route size={14} />
            {t('prefs.strategyDiagramOpenPlaybooks')}
          </Button>
        </div>
      ) : null}
    </div>
  )
}
