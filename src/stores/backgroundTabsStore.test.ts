import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useBackgroundTabsStore } from './backgroundTabsStore'

const store = () => useBackgroundTabsStore.getState()
const TAB = { projectId: 'p1', terminalId: 't1', tabId: 'tab-1' }

beforeEach(() => useBackgroundTabsStore.setState({ tabs: [], shown: {} }))

describe('tabs started for an agent', () => {
  it('counts the starts of one tab instead of listing it twice', () => {
    store().keep(TAB)
    store().restart(TAB)
    expect(store().tabs).toEqual([{ ...TAB, run: 2 }])
    store().drop(TAB.tabId)
    expect(store().tabs).toEqual([])
  })

  it('starts again in the pane that shows the tab, and only there', () => {
    const [first, second] = [vi.fn(), vi.fn()]
    const hideFirst = store().show(TAB.tabId, first)
    const hideSecond = store().show(TAB.tabId, second)
    store().keep(TAB)
    expect(second).not.toHaveBeenCalled()

    store().restart(TAB)
    expect(second).toHaveBeenCalledTimes(1)
    expect(first).not.toHaveBeenCalled()

    hideSecond()
    store().restart(TAB)
    expect(first).toHaveBeenCalledTimes(1)
    hideFirst()
    expect(store().shown).toEqual({})
  })
})
