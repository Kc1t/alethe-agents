import type { ReactNode } from 'react'

import { getAppIconImage } from '../../../lib/appearance/themeIcons'
import { useT } from '../../../lib/i18n'
import { ONBOARDING_GOALS, type OnboardingGoal } from '../../../lib/onboarding/goals'
import { OTHER_APP_LABELS } from '../../../lib/onboarding/otherApps'
import { mergedSettings } from '../../../lib/onboarding/otherAppSettings'
import type { StarterAgent } from '../../../lib/onboarding/starter'
import { folderName, folderParent } from '../../../lib/projects/openFolder'
import type { AppSetup } from '../../../lib/tauri'
import { useProjectsStore } from '../../../stores/projectsStore'
import { StepBody, StepHeader } from './OnboardingFrame'
import { settingsText } from './otherAppText'
import { ThemedAgentIcon } from './ThemedAgentIcon'
import styles from './WelcomeStep.module.css'

type Props = {
  goals: readonly OnboardingGoal[]
  agents: readonly StarterAgent[]
  /** Whether the agents end up with the same MCP servers, or null when there is nothing to share. */
  sameMcps: boolean | null
  imports: readonly AppSetup[]
  /** The person's folder, or null for the sample project. */
  folder: string | null
  home: string | null
}

/** The end of the setup: a welcome and what was chosen, to look over before starting. */
export function WelcomeStep({ goals, agents, sameMcps, imports, folder, home }: Props) {
  const t = useT()
  const icon = useProjectsStore((s) => s.preferences.appIconTheme)
  const { agent: imported, ...look } = mergedSettings(imports)
  const first = agents.find(({ id }) => id === imported)?.id
  const settings = settingsText(t, { ...look, agent: first })
  const withProjects = imports.filter(({ projects }) => projects.length > 0)
  const chosenGoals = ONBOARDING_GOALS.filter((goal) => goals.includes(goal))
  return (
    <StepBody>
      <div className={styles.welcome}>
        <img src={getAppIconImage(icon)} alt="" className={styles.logo} />
        <StepHeader title={t('onboarding.welcome.title')} lead={t('onboarding.welcome.lead')} />
      </div>
      <dl className={styles.summary}>
        <Line name={t('onboarding.welcome.goals')}>
          {chosenGoals.map((goal) => t(`onboarding.goals.${goal}`)).join(', ') ||
            t('onboarding.welcome.noGoals')}
        </Line>
        <Line name={t('onboarding.welcome.agents')}>
          {agents.map((agent) => (
            <span key={agent.id} className={styles.agent}>
              <ThemedAgentIcon type={agent.id} size={18} />
              {agent.label}
            </span>
          ))}
          {agents.length === 0 ? t('onboarding.welcome.noAgents') : null}
        </Line>
        {sameMcps === null ? null : (
          <Line name={t('onboarding.welcome.mcps')}>
            {t(sameMcps ? 'onboarding.welcome.sameMcps' : 'onboarding.welcome.ownMcps')}
          </Line>
        )}
        {withProjects.length > 0 ? (
          <Line name={t('onboarding.welcome.imports')}>
            {withProjects
              .map(({ app, projects }) => `${OTHER_APP_LABELS[app]} (${projects.length})`)
              .join(', ')}
          </Line>
        ) : null}
        {settings ? <Line name={t('onboarding.welcome.importedSettings')}>{settings}</Line> : null}
        <Line name={t('onboarding.welcome.project')}>
          {folder ? folderName(folder) : t('onboarding.setup.sample')}
          <small>{folder ? folderParent(folder, home) : '~/Alethe/demo'}</small>
        </Line>
      </dl>
    </StepBody>
  )
}

function Line({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div>
      <dt>{name}</dt>
      <dd>{children}</dd>
    </div>
  )
}
