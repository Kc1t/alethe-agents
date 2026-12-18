import { describe, expect, it } from 'vitest'

import { enqueuePaneTask } from './cdpPaneQueue'

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('enqueuePaneTask', () => {
  it('runs a close queued during an unfinished open only after the open settles', async () => {
    const order: string[] = []
    let finishOpen: () => void = () => {}
    const opening = new Promise<void>((resolve) => {
      finishOpen = resolve
    })
    void enqueuePaneTask('pane-a', async () => {
      await opening
      order.push('open')
    })
    const closed = enqueuePaneTask('pane-a', async () => {
      order.push('close')
    })

    await flush()
    expect(order, 'the close must wait for the open it would otherwise miss').toEqual([])

    finishOpen()
    await closed
    expect(order).toEqual(['open', 'close'])
  })

  it('keeps the queue moving after a task fails', async () => {
    const order: string[] = []
    void enqueuePaneTask('pane-b', async () => {
      throw new Error('open failed')
    })
    await enqueuePaneTask('pane-b', async () => {
      order.push('close')
    })
    expect(order).toEqual(['close'])
  })

  it('never holds one pane behind another', async () => {
    const order: string[] = []
    void enqueuePaneTask('pane-c', () => new Promise<void>(() => {}))
    await enqueuePaneTask('pane-d', async () => {
      order.push('other pane')
    })
    expect(order).toEqual(['other pane'])
  })
})
