import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { WorkspaceTab } from '../../lib/types'
import { useProjectsStore } from '../../stores/projectsStore'
import { WorkspaceTabStrip } from './WorkspaceTabStrip'

const tab: WorkspaceTab = {
  id: 'tab-1',
  kind: 'composition',
  label: 'Risk Engine + 1',
  snapshot: {
    containers: [],
    activeProjectId: null,
    activeGroupId: null,
    focusedTerminalId: null,
    workspaceFlat: false,
    fullscreenContainerId: null,
  },
  createdAt: 1,
  updatedAt: 1,
}

beforeEach(() => {
  useProjectsStore.setState({
    workspace: { ...useProjectsStore.getState().workspace, tabs: [tab], activeTabId: tab.id },
  })
})

afterEach(() => {
  cleanup()
  useProjectsStore.setState({
    workspace: { ...useProjectsStore.getState().workspace, tabs: [], activeTabId: null },
  })
})

function renameBy(name: string, key: 'Enter' | 'Escape') {
  fireEvent.doubleClick(screen.getByRole('tab', { name: /Risk Engine/ }))
  const input = screen.getByRole('textbox', { name: 'Rename tab' })
  fireEvent.change(input, { target: { value: name } })
  fireEvent.keyDown(input, { key })
}

describe('WorkspaceTabStrip', () => {
  it('renames a tab by double-clicking it and pressing Enter', () => {
    render(<WorkspaceTabStrip className="" onTabMenu={vi.fn()} />)

    renameBy('Order flow', 'Enter')

    expect(screen.getByRole('tab', { name: 'Order flow' })).toBeTruthy()
    expect(screen.queryByRole('textbox')).toBeNull()
  })

  it('keeps the old name when Escape cancels the rename', () => {
    render(<WorkspaceTabStrip className="" onTabMenu={vi.fn()} />)

    renameBy('Order flow', 'Escape')

    expect(screen.getByRole('tab', { name: 'Risk Engine + 1' })).toBeTruthy()
    expect(useProjectsStore.getState().workspace.tabs[0].customLabel).toBeUndefined()
  })

  it('offers Rename tab in the tab menu', () => {
    const onTabMenu = vi.fn()
    render(<WorkspaceTabStrip className="" onTabMenu={onTabMenu} />)

    fireEvent.contextMenu(screen.getByRole('tab', { name: 'Risk Engine + 1' }))

    const labels = onTabMenu.mock.calls[0][0].items.map((item: { label?: string }) => item.label)
    expect(labels).toContain('Rename tab')
  })
})
