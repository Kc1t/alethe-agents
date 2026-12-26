/**
 * Every e2e profile is born ISOLATED AND EMPTY (explicit request from the owner, after
 * catching a test running against his real profile) — that's why ANY
 * spec that needs to get past the initial screen lands on onboarding first, not
 * directly on the screen the spec wants to test. `onboarding.spec.ts` tests this
 * flow in detail (with its own assertions); this helper only EXISTS TO
 * GET THROUGH it in a real way (clicks, never a hook) in specs that
 * have a different focus — forgetting this hangs the spec right at the start, waiting for a
 * field that never appears because onboarding is still blocking the screen (a
 * real bug seen live in this session, in the first draft of git-pipeline).
 */
import { markScreenshotAndClick } from './screenshot'

let step = 0
function nextShotName(label: string): string {
  step += 1
  return `onboarding-flow--${String(step).padStart(2, '0')}-${label}`
}

const LANGUAGE_PICKER = '[role="dialog"] button[aria-haspopup="listbox"]'
/** "Skip" on the first step, which leaves without choosing. */
const LEAVE_BUTTON = '[role="dialog"] button[class*="buttonGhost"]'

/** The specs read the Portuguese interface, and the app starts in the language of the system. */
export async function selectPortuguese(): Promise<void> {
  const picker = await $(LANGUAGE_PICKER)
  await markScreenshotAndClick(picker, nextShotName('open-languages'))
  const option = await $('[role="option"]*=Português')
  await option.waitForClickable({ timeout: 5_000 })
  await markScreenshotAndClick(option, nextShotName('select-pt-br'))
}

/** True once the setup is on screen, false when this profile already went through it. */
export async function waitForOnboarding(): Promise<boolean> {
  return (await $(LANGUAGE_PICKER)).waitForDisplayed({ timeout: 15_000 }).catch(() => false)
}

/**
 * Idempotent: if onboarding was already completed (profile reused between
 * specs, or a previous session already went through here), the setup never
 * appears, and this returns without error. Explicit request from the owner:
 * "a simple tool that gets through login", always safe to call at the start of
 * any new spec, whether or not the profile's state is known.
 *
 * It leaves through "Skip" on purpose. The last step can copy MCP servers into the
 * agents' own files, which belong to whoever runs the specs and not to the e2e profile.
 */
export async function completeOnboarding(): Promise<void> {
  if (!(await waitForOnboarding())) return
  await selectPortuguese()

  for (let index = 0; index < 3; index += 1) {
    const leave = await $(LEAVE_BUTTON)
    if (!(await leave.isExisting())) break
    await leave.waitForClickable({ timeout: 10_000 })
    await markScreenshotAndClick(leave, nextShotName('leave-' + (index + 1)))
    await browser.pause(300)
  }

  await browser.waitUntil(async () => !(await $(LEAVE_BUTTON).isExisting()), {
    timeout: 20_000,
    timeoutMsg: 'onboarding did not close after it was skipped',
  })
}

/** A more direct name for the same behavior — "get into the app, regardless of the
 *  profile's state". Use this at the start of ad-hoc exploration specs. */
export const quickLogin = completeOnboarding
