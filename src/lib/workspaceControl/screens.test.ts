import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ attach: vi.fn(async () => ''), io: 0 }))

vi.mock('../tauri', () => ({ attachPty: mocks.attach, lastPtySize: () => null }))
vi.mock('../pty/ptyIoClock', () => ({ ptyLastIoAt: () => mocks.io }))
vi.mock('../pty/ptyVisibility', () => ({
  computeVisibleFocusedPtyIds: () => ({ visible: new Set(), focused: new Set() }),
}))

import { isAskingThePerson } from './screens'

const QUESTION = [
  ' alethe — Alethe Report Tool: (MCP)',
  ' Do you want to proceed?',
  ' ❯ 1. Yes',
  "   2. Yes, and don't ask again for this tool",
  '   3. No',
  ' Esc to cancel · Tab to amend',
].join('\r\n')

describe('isAskingThePerson', () => {
  beforeEach(() => {
    mocks.attach.mockClear()
    mocks.io = 1
  })

  it("knows Claude's permission question while its dot blinks", async () => {
    mocks.attach.mockResolvedValue(`${QUESTION}\r\n\u001b[1;1H●\u001b[1;1H `)
    expect(await isAskingThePerson('blinking', 5_000)).toBe(true)
  })

  it('is not fooled by an answer with a numbered list', async () => {
    mocks.attach.mockResolvedValue('● Both work:\r\n  1. Yes, it builds\r\n  2. No warnings\r\n❯ ')
    expect(await isAskingThePerson('list')).toBe(false)
  })

  it('reads a screen that keeps changing only now and then', async () => {
    mocks.attach.mockResolvedValue('Working')
    expect(await isAskingThePerson('busy', 5_000)).toBe(false)
    mocks.io = 2
    expect(await isAskingThePerson('busy', 5_000)).toBe(false)
    expect(mocks.attach).toHaveBeenCalledTimes(1)
    // Before typing, only what is there now counts.
    mocks.attach.mockResolvedValue(QUESTION)
    expect(await isAskingThePerson('busy')).toBe(true)
  })
})
