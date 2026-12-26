import { type ReactElement, useEffect, useMemo, useState } from 'react'

import { useT } from '../../../lib/i18n'
import { type OnboardingGoal, toggleGoal } from '../../../lib/onboarding/goals'
import { starterAgent } from '../../../lib/onboarding/starter'
import { mcpShares } from '../../../lib/onboarding/tools'
import { pickDirectory } from '../../../lib/platform/dialog'
import { homeDirectory } from '../../../lib/tauri'
import { useProjectsStore } from '../../../stores/projectsStore'
import { finishOnboarding, personName } from './finishOnboarding'
import { GoalsStep } from './GoalsStep'
import { LanguagePicker } from './LanguagePicker'
import { OnboardingFrame, StepFooter } from './OnboardingFrame'
import frame from './OnboardingFrame.module.css'
import { SetupStep } from './SetupStep'
import { useAgentScan } from './useAgentScan'
import { useSystemLanguage } from './useSystemLanguage'
import { WelcomeStep } from './WelcomeStep'

const STEPS = ['goals', 'setup', 'welcome'] as const

/**
 * Mounts the first-launch flow only once `projects.json` has loaded and says onboarding is not
 * done. Before hydration the store holds the defaults, where `onboardingDone` is false, so a flow
 * mounted then started agent CLI detection, version checks and registry lookups on every launch.
 */
export function OnboardingModal(): ReactElement | null {
  const hydrated = useProjectsStore((s) => s.hydrated)
  const onboardingDone = useProjectsStore((s) => s.preferences.onboardingDone)
  if (!hydrated || onboardingDone) return null
  return <OnboardingFlow />
}

function OnboardingFlow(): ReactElement | null {
  return useSystemLanguage() ? <OnboardingSteps /> : null
}

function useHomeDirectory(): string | null {
  const [home, setHome] = useState<string | null>(null)
  useEffect(() => {
    let cancelled = false
    void homeDirectory().then(
      (path) => {
        if (!cancelled) setHome(path)
      },
      () => undefined,
    )
    return () => {
      cancelled = true
    }
  }, [])
  return home
}

function OnboardingSteps(): ReactElement {
  const t = useT()
  const enabledAgents = useProjectsStore((s) => s.preferences.enabledAgents)
  const setAgentEnabled = useProjectsStore((s) => s.setAgentEnabled)

  const [index, setIndex] = useState(0)
  const [goals, setGoals] = useState<OnboardingGoal[]>([])
  const [shareMcps, setShareMcps] = useState(true)
  const [folder, setFolder] = useState<string | null>(null)
  const [closing, setClosing] = useState(false)

  const scan = useAgentScan()
  const home = useHomeDirectory()

  const chosen = useMemo(
    () =>
      new Set<string>(
        scan.installed.filter((agent) => enabledAgents[agent.id]).map((agent) => agent.id),
      ),
    [scan.installed, enabledAgents],
  )
  // Until the scan ends nothing is known to be missing, so the usual pair is assumed.
  const agents = {
    claude: scan.scanning || chosen.has('claude'),
    codex: scan.scanning || chosen.has('codex'),
  }
  const shares = mcpShares(scan.mcpGroups, chosen)
  const chosenAgents = scan.installed.filter((agent) => chosen.has(agent.id))

  const step = STEPS[index]
  const close = (skipped: boolean) => {
    if (closing) return
    setClosing(true)
    void finishOnboarding(
      { name: personName(home) },
      skipped
        ? null
        : {
            goals,
            agents,
            shares: shareMcps ? shares : [],
            folder,
            starter: starterAgent(chosenAgents),
          },
    )
  }
  const next = () => {
    if (step === 'welcome') close(false)
    else setIndex(index + 1)
  }
  const pickFolder = async () => {
    const directory = await pickDirectory({ defaultPath: folder ?? undefined })
    if (directory) setFolder(directory)
  }

  return (
    <OnboardingFrame narrow={step === 'welcome'} onEnter={next}>
      <LanguagePicker />
      {step === 'goals' ? (
        <GoalsStep
          title={t('onboarding.goals.title')}
          goals={goals}
          agents={agents}
          onToggle={(goal) => setGoals((current) => toggleGoal(current, goal))}
        />
      ) : step === 'setup' ? (
        <SetupStep
          scan={scan}
          agentCards={{
            enabled: enabledAgents,
            onToggle: setAgentEnabled,
            onInstalled: (agent) => {
              setAgentEnabled(agent, true)
              scan.rescan()
            },
          }}
          shares={shares}
          shareMcps={shareMcps}
          onShareMcps={() => setShareMcps((value) => !value)}
          sharesText={shares.map((share) => share.name).join(', ')}
          folder={folder}
          home={home}
          onPickFolder={() => void pickFolder()}
        />
      ) : (
        <WelcomeStep
          goals={goals}
          agents={chosenAgents}
          sameMcps={shares.length > 0 ? shareMcps : null}
          folder={folder}
          home={home}
        />
      )}
      <StepFooter
        step={index + 1}
        total={STEPS.length}
        stepLabel={t('onboarding.stepOf', { step: index + 1, total: STEPS.length })}
        secondary={
          step === 'goals' ? (
            <button type="button" className={frame.buttonGhost} onClick={() => close(true)}>
              {t('common.skip')}
            </button>
          ) : (
            <button type="button" className={frame.buttonGhost} onClick={() => setIndex(index - 1)}>
              {t('common.back')}
            </button>
          )
        }
        primary={
          <button type="button" className={frame.buttonPrimary} disabled={closing} onClick={next}>
            {step !== 'welcome'
              ? t('onboarding.continue')
              : t(folder ? 'onboarding.setup.openProject' : 'onboarding.setup.start')}
          </button>
        }
      />
    </OnboardingFrame>
  )
}
