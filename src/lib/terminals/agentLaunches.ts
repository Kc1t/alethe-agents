/**
 * Launches an agent asked for through the workspace tools. They differ from the ones the person
 * starts: they may carry a first message, somebody waits to hear whether they worked, and the pane
 * must not take the keyboard from wherever the person is typing.
 */
export type BackgroundLaunch = {
  /** Passed to the agent as its last argument. Never saved, so a restart does not send it again. */
  firstMessage?: string
}

export class CommandNotFoundError extends Error {
  constructor(readonly agent: string) {
    super(`${agent} was not found on this computer`)
    this.name = 'CommandNotFoundError'
  }
}

type Launch = BackgroundLaunch & {
  isSpawning: boolean
  outcome: Promise<void>
  settle: (error?: Error) => void
}

const launches = new Map<string, Launch>()
/** Tabs whose running process was given a message when it started. */
const messaged = new Set<string>()

/** Announces that the tab is about to be started for an agent. */
export function expectLaunch(tabId: string, launch: BackgroundLaunch = {}): void {
  let settle: Launch['settle'] = () => undefined
  const outcome = new Promise<void>((resolve, reject) => {
    settle = (error) => (error ? reject(error) : resolve())
  })
  // Whoever waits hears about a failure; without anybody waiting it is not an unhandled one.
  outcome.catch(() => undefined)
  messaged.delete(tabId)
  launches.set(tabId, { ...launch, isSpawning: false, outcome, settle })
}

/** Resolves once the agent runs, and rejects with why it does not. */
export function launchOutcome(tabId: string): Promise<void> {
  return launches.get(tabId)?.outcome ?? Promise.resolve()
}

/** The message for the process about to be spawned. It stays until the spawn is known to work. */
export function messageForSpawn(tabId: string): string | undefined {
  const launch = launches.get(tabId)
  if (!launch) return undefined
  launch.isSpawning = true
  return launch.firstMessage
}

export function startedWithMessage(tabId: string): boolean {
  return messaged.has(tabId)
}

export function isBackgroundLaunch(tabId: string): boolean {
  return launches.has(tabId)
}

/** The agent runs, and has its first message. */
export function launchStarted(tabId: string): void {
  const launch = launches.get(tabId)
  if (!launch) return
  if (launch.firstMessage) messaged.add(tabId)
  launch.firstMessage = undefined
  launch.settle()
}

/** A pane found the process already there instead of starting it. */
export function launchAttached(tabId: string): void {
  const launch = launches.get(tabId)
  // Another pane is still spawning it, and settles the launch itself.
  if (!launch || (launch.isSpawning && launch.firstMessage)) return
  if (launch.firstMessage) launchFailed(tabId, new Error('it was already running'))
  else launchStarted(tabId)
  endLaunch(tabId)
}

export function launchFailed(tabId: string, error: unknown): void {
  const launch = launches.get(tabId)
  if (!launch) return
  launch.settle(error instanceof Error ? error : new Error(String(error)))
  launches.delete(tabId)
}

/** From here on the tab behaves like any other. */
export function endLaunch(tabId: string): void {
  launches.delete(tabId)
}
