import { isLightTheme, useAppliedTheme } from '../../../../lib/appearance/themes'
import { useT } from '../../../../lib/i18n'
import { isProtectedRuleSet, resolveRuleSets } from '../../../../lib/orchestrator/workerRules'
import { useProjectsStore } from '../../../../stores/projectsStore'
import { Button } from '../../../ui/Button'
import { StrategyArchitecture } from '../StrategyArchitecture'
import { agentIcon, PLANNER_ICON } from './agentIcons'
import type { OrchestrationSectionId } from './orchestration.constants'
import styles from './OrchestrationPreview.module.css'
import { PreviewPlaybooks } from './PreviewPlaybooks'
import { BOTH_CRITICAL_LABEL, ROUTING_PRESET_LABEL } from './quotaLimits'
import { useDefaultRuleSets } from './useDefaultRuleSets'
import { useOrchestrationSettings } from './useOrchestrationSettings'

type Props = {
  onOpenTab: (tab: OrchestrationSectionId) => void
  onOpenPlaybook?: (key: string) => void
}

type Fact = { label: string; value: string; tab: OrchestrationSectionId }

export function OrchestrationPreview({ onOpenTab, onOpenPlaybook }: Props) {
  const t = useT()
  const { settings } = useOrchestrationSettings()
  const router9 = useProjectsStore((state) => state.preferences.router9)
  const uiTheme = useProjectsStore((state) => state.preferences.uiTheme)
  const storedRuleSets = useProjectsStore((state) => state.preferences.workerRuleSets)
  const appliedTheme = useAppliedTheme(uiTheme)
  const defaults = useDefaultRuleSets()
  const ruleSets = resolveRuleSets(storedRuleSets, defaults.sets)
  const { skill, routing } = settings
  const plannerNote = settings.plannerInstructions.trim()
  const PlannerIcon = PLANNER_ICON

  const facts: Fact[] = [
    {
      label: t('callable.title'),
      value:
        settings.turnedOff.length === 0
          ? t('callable.everything')
          : t('callable.someOff', { count: settings.turnedOff.length }),
      tab: 'tools',
    },
    {
      label: t('prefs.orchestrationConcurrency'),
      value: String(settings.maxConcurrent),
      tab: 'workers',
    },
    {
      label: t('prefs.orchestrationDefaultTimeout'),
      value:
        settings.defaultTimeoutSeconds === 0
          ? t('prefs.orchestrationPreviewNoLimit')
          : `${settings.defaultTimeoutSeconds} ${t('prefs.orchestrationSecondsUnit')}`,
      tab: 'workers',
    },
    {
      label: t('prefs.routingCriticalThreshold'),
      value: `${routing.criticalThreshold}%`,
      tab: 'workers',
    },
    {
      label: t('prefs.routingOnBothCritical'),
      value: t(BOTH_CRITICAL_LABEL[routing.onBothCritical]),
      tab: 'workers',
    },
    {
      label: t('prefs.orchestrationPreviewRouting'),
      value: t(ROUTING_PRESET_LABEL[routing.preset]),
      tab: 'routing',
    },
  ]

  return (
    <div className={styles.preview}>
      <div className={styles.head}>
        <div>
          <h3>
            {t('prefs.orchestrationPreviewTitle', {
              strategy: t(`prefs.orchestrationSkillStrategy.${skill.defaultStrategy}`),
            })}
          </h3>
          <p>{t('prefs.orchestrationPreviewDesc')}</p>
        </div>
        <Button size="sm" type="button" onClick={() => onOpenTab('strategy')}>
          {t('prefs.orchestrationPreviewChange')}
        </Button>
      </div>

      <StrategyArchitecture
        strategy={skill.defaultStrategy}
        provider={skill.preferredProvider}
        routedThrough9router={Boolean(router9?.enabled && router9.defaultForNewAgents)}
        lightTheme={isLightTheme(appliedTheme)}
      />

      <section className={styles.block} aria-label={t('prefs.orchestrationPreviewAgents')}>
        <h4 className={styles.blockTitle}>{t('prefs.orchestrationPreviewAgents')}</h4>
        <ul className={styles.list}>
          <li>
            <button type="button" className={styles.agent} onClick={() => onOpenTab('agents')}>
              <PlannerIcon size={15} className={styles.agentIcon} aria-hidden />
              <span className={styles.agentName}>{t('prefs.agentPlanner')}</span>
              <span className={styles.agentSummary}>
                {plannerNote
                  ? plannerNote.split('\n')[0]
                  : t('prefs.orchestrationPreviewNoPlannerInstructions')}
              </span>
            </button>
          </li>
          {ruleSets.map((set) => {
            const Icon = agentIcon(set.id)
            const general = isProtectedRuleSet(set)
            return (
              <li key={set.id}>
                <button type="button" className={styles.agent} onClick={() => onOpenTab('agents')}>
                  <Icon size={15} className={styles.agentIcon} aria-hidden />
                  <span className={styles.agentName}>
                    {general ? t('prefs.agentGeneral') : set.name}
                  </span>
                  <span className={styles.agentSummary}>
                    {general ? t('prefs.agentGeneralSummary') : set.when || t('prefs.agentNoWhen')}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      </section>

      <PreviewPlaybooks onOpenPlaybook={onOpenPlaybook} />

      <section className={styles.block} aria-label={t('prefs.orchestrationPreviewLimits')}>
        <h4 className={styles.blockTitle}>{t('prefs.orchestrationPreviewLimits')}</h4>
        <dl className={styles.list}>
          {facts.map((fact) => {
            const tabName = t(`prefs.orchestrationTab.${fact.tab}`)
            return (
              <div className={styles.fact} key={fact.label}>
                <dt>{fact.label}</dt>
                <dd>{fact.value}</dd>
                <button
                  type="button"
                  className={styles.edit}
                  aria-label={t('prefs.orchestrationPreviewEditIn', {
                    setting: fact.label,
                    tab: tabName,
                  })}
                  onClick={() => onOpenTab(fact.tab)}
                >
                  {tabName}
                </button>
              </div>
            )
          })}
        </dl>
      </section>
    </div>
  )
}
