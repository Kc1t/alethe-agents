import { afterEach, describe, expect, it } from 'vitest'

import {
  endLaunch,
  expectLaunch,
  isBackgroundLaunch,
  launchAttached,
  launchFailed,
  launchOutcome,
  launchStarted,
  messageForSpawn,
  startedWithMessage,
} from './agentLaunches'

const TAB = 'tab-1'

afterEach(() => endLaunch(TAB))

describe('a launch asked for by an agent', () => {
  it('hands the message to the process once, so a restart does not send it again', async () => {
    expectLaunch(TAB, { firstMessage: 'Fix the cart' })
    // A spawn that fails and is tried again still carries it.
    expect(messageForSpawn(TAB)).toBe('Fix the cart')
    expect(messageForSpawn(TAB)).toBe('Fix the cart')
    launchStarted(TAB)
    await expect(launchOutcome(TAB)).resolves.toBeUndefined()
    expect(messageForSpawn(TAB)).toBeUndefined()
    expect(startedWithMessage(TAB)).toBe(true)

    expectLaunch(TAB)
    expect(startedWithMessage(TAB)).toBe(false)
  })

  it('tells whoever waits why it did not start', async () => {
    expectLaunch(TAB)
    const outcome = launchOutcome(TAB)
    launchFailed(TAB, 'no memory')
    await expect(outcome).rejects.toThrow('no memory')
    expect(isBackgroundLaunch(TAB)).toBe(false)
  })

  it('does not claim a message arrived in a process that was already there', async () => {
    expectLaunch(TAB, { firstMessage: 'Fix the cart' })
    const outcome = launchOutcome(TAB)
    launchAttached(TAB)
    await expect(outcome).rejects.toThrow('it was already running')
    expect(startedWithMessage(TAB)).toBe(false)
  })

  it('waits for the pane that is already spawning it', async () => {
    expectLaunch(TAB, { firstMessage: 'Fix the cart' })
    const outcome = launchOutcome(TAB)
    messageForSpawn(TAB)
    launchAttached(TAB)
    launchStarted(TAB)
    await expect(outcome).resolves.toBeUndefined()
    expect(startedWithMessage(TAB)).toBe(true)
  })

  it('leaves the terminals the person opens alone', async () => {
    expect(isBackgroundLaunch('theirs')).toBe(false)
    expect(messageForSpawn('theirs')).toBeUndefined()
    launchStarted('theirs')
    launchFailed('theirs', 'x')
    await expect(launchOutcome('theirs')).resolves.toBeUndefined()
  })
})
