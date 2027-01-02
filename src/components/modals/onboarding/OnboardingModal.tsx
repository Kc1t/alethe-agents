import { type ReactElement, useEffect, useMemo, useState } from 'react'

import { useT } from '../../../lib/i18n'
import { type OnboardingGoal, toggleGoal } from '../../../lib/onboarding/goals'
import { mergedSettings } from '../../../lib/onboarding/otherAppSettings'
import { starterAgent } from '../../../lib/onboarding/starter'
import { mcpShares } from '../../../lib/onboarding/tools'
import { pickDirectory } from '../../../lib/platform/dialog'
import { homeDirectory } from '../../../lib/tauri'
import { useProjectsStore } from '../../../stores/projectsStore'
import { finishOnboarding, personName } from './finishOnboarding'
import { GoalsStep } from './GoalsStep'
import { ImportStep } from './ImportStep'
import { LanguagePicker } from './LanguagePicker'
import { OnboardingFrame, StepFooter } from './OnboardingFrame'
import frame from './OnboardingFrame.module.css'
import { SetupStep } from './SetupStep'
import { useAgentScan } from './useAgentScan'
import { useOtherApps } from './useOtherApps'
import { useSystemLanguage } from './useSystemLanguage'
import { WelcomeStep } from './WelcomeStep'

const STEPS = ['goals', 'import', 'setup', 'welcome'] as const

type Step = (typeof STEPS)[number]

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

  const [step, setStep] = useState<Step>('goals')
  const [importAccepted, setImportAccepted] = useState(false)
  const [goals, setGoals] = useState<OnboardingGoal[]>([])
  const [shareMcps, setShareMcps] = useState(true)
  const [folder, setFolder] = useState<string | null>(null)
  const [closing, setClosing] = useState(false)

  const scan = useAgentScan()
  const otherApps = useOtherApps()
  const home = useHomeDirectory()

  const steps = STEPS.filter((name) => name !== 'import' || otherApps.found.length > 0)
  const index = steps.indexOf(step)
  const imports = importAccepted ? otherApps.chosen : []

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

  const bringing = step === 'import' && otherApps.chosen.length > 0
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
            imports,
            folder,
            starter: starterAgent(chosenAgents, mergedSettings(imports).agent),
          },
    )
  }
  const next = () => {
    if (step === 'welcome') return close(false)
    if (step === 'import') setImportAccepted(true)
    setStep(steps[index + 1])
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
      ) : step === 'import' ? (
        <ImportStep {...otherApps} />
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
          imports={imports}
          folder={folder}
          home={home}
        />
      )}
      <StepFooter
        step={index + 1}
        total={steps.length}
        stepLabel={t('onboarding.stepOf', { step: index + 1, total: steps.length })}
        secondary={
          step === 'goals' ? (
            <button type="button" className={frame.buttonGhost} onClick={() => close(true)}>
              {t('common.skip')}
            </button>
          ) : (
            <button
              type="button"
              className={frame.buttonGhost}
              onClick={() => setStep(steps[index - 1])}
            >
              {t('common.back')}
            </button>
          )
        }
        primary={
          <button type="button" className={frame.buttonPrimary} disabled={closing} onClick={next}>
            {step !== 'welcome'
              ? t(bringing ? 'onboarding.import.bring' : 'onboarding.continue')
              : t(folder ? 'onboarding.setup.openProject' : 'onboarding.setup.start')}
          </button>
        }
      />
    </OnboardingFrame>
  )
}
