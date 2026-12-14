import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { setAgentCanvasMirror } from '../tauri'

vi.mock('../tauri', () => ({
  setAgentCanvasMirror: vi.fn(async () => true),
  agentCanvasMirror: vi.fn(async () => null),
}))

const snapshotsSent = () =>
  vi.mocked(setAgentCanvasMirror).mock.calls.filter(([snapshot]) => snapshot !== null).length

let setTeamName: (teamName: string) => void

const change = async (teamName: string) => {
  setTeamName(teamName)
  await vi.advanceTimersByTimeAsync(400)
}

describe('agent canvas mirror once the detached board closes', () => {
  let startAgentCanvasMirror: () => void
  beforeEach(async () => {
    vi.useFakeTimers()
    vi.clearAllMocks()
    vi.mocked(setAgentCanvasMirror).mockResolvedValue(true)
    // Publishing lasts for the module, so each test starts from a fresh one.
    vi.resetModules()
    ;({ startAgentCanvasMirror } = await import('./agentCanvasMirror'))
    const { useAgentCanvasStore } = await import('../../stores/agentCanvasStore')
    setTeamName = (teamName) => useAgentCanvasStore.setState({ teamName })
  })
  afterEach(() => vi.useRealTimers())

  it('keeps publishing while a board is open and stops, freeing the copy, once none is', async () => {
    startAgentCanvasMirror()
    await vi.advanceTimersByTimeAsync(0)
    await change('a')
    expect(snapshotsSent()).toBe(2)

    // The board closed after its grace period: the next change is the last one published.
    vi.mocked(setAgentCanvasMirror).mockResolvedValue(false)
    await vi.advanceTimersByTimeAsync(11_000)
    await change('b')
    expect(snapshotsSent()).toBe(3)
    expect(setAgentCanvasMirror).toHaveBeenLastCalledWith(null)

    await change('c')
    expect(snapshotsSent()).toBe(3)

    // Detaching a board again starts it over.
    vi.mocked(setAgentCanvasMirror).mockResolvedValue(true)
    startAgentCanvasMirror()
    await vi.advanceTimersByTimeAsync(0)
    await change('d')
    expect(snapshotsSent()).toBe(5)
  })

  it('does not stop while a board that is being opened has no window yet', async () => {
    vi.mocked(setAgentCanvasMirror).mockResolvedValue(false)
    startAgentCanvasMirror()
    await vi.advanceTimersByTimeAsync(0)
    await change('e')
    expect(setAgentCanvasMirror).not.toHaveBeenCalledWith(null)
  })
})
