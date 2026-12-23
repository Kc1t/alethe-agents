import { act, renderHook } from '@testing-library/react'
import type { MouseEvent } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { useProjectsStore } from '../../stores/projectsStore'
import { useSidebarPickStore } from '../../stores/sidebarPickStore'
import type { MenuItem } from './ContextMenu'
import { pickedChatsMenu } from './sidebarPickMenu'
import { usePickableRow } from './usePickableRow'

const click = (modifiers: Partial<MouseEvent> = {}) =>
  ({ ctrlKey: false, metaKey: false, preventDefault: vi.fn(), ...modifiers }) as MouseEvent

const deps = { t: (key: string) => key, setActiveView: vi.fn() } as unknown as Parameters<
  typeof pickedChatsMenu
>[0]

function itemLabeled(items: MenuItem[] | null, label: string) {
  const found = items?.find((item) => item.kind === 'item' && item.label === label)
  if (!found || found.kind !== 'item') throw new Error(`no menu item ${label}`)
  return found
}

afterEach(() => {
  useSidebarPickStore.setState({ picked: [] })
  vi.restoreAllMocks()
})

describe('picking sidebar chats', () => {
  it('picks with Ctrl+click and Cmd+click without opening the chat', () => {
    const onClick = vi.fn()
    const a = renderHook(() => usePickableRow('risk', 'chat-1', onClick))
    const b = renderHook(() => usePickableRow('charts', 'chat-2', onClick))

    act(() => a.result.current.handleClick(click({ ctrlKey: true })))
    act(() => b.result.current.handleClick(click({ metaKey: true })))

    expect(onClick).not.toHaveBeenCalled()
    expect(a.result.current.picked).toBe(true)
    expect(useSidebarPickStore.getState().picked).toEqual([
      { projectId: 'risk', terminalId: 'chat-1' },
      { projectId: 'charts', terminalId: 'chat-2' },
    ])

    act(() => a.result.current.handleClick(click({ ctrlKey: true })))
    expect(a.result.current.picked).toBe(false)
  })

  it('drops the picks on a plain click and opens the chat as before', () => {
    const onClick = vi.fn()
    useSidebarPickStore.setState({ picked: [{ projectId: 'risk', terminalId: 'chat-1' }] })
    const row = renderHook(() => usePickableRow('charts', 'chat-2', onClick))

    act(() => row.result.current.handleClick(click()))

    expect(onClick).toHaveBeenCalledOnce()
    expect(useSidebarPickStore.getState().picked).toEqual([])
  })
})

describe('menu of picked chats', () => {
  const picked = [
    { projectId: 'risk', terminalId: 'chat-1' },
    { projectId: 'charts', terminalId: 'chat-2' },
  ]

  it('is the normal menu unless the chat is one of two or more picked', () => {
    useSidebarPickStore.setState({ picked: [picked[0]] })
    expect(pickedChatsMenu(deps, 'risk', 'chat-1')).toBeNull()

    useSidebarPickStore.setState({ picked })
    expect(pickedChatsMenu(deps, 'other', 'chat-9')).toBeNull()
    expect(pickedChatsMenu(deps, 'risk', 'chat-1')).not.toBeNull()
  })

  it('opens the picked chats together and clears the picks', () => {
    const openTerminalsTogether = vi.fn()
    useProjectsStore.setState({ openTerminalsTogether })
    useSidebarPickStore.setState({ picked })

    itemLabeled(
      pickedChatsMenu(deps, 'charts', 'chat-2'),
      'ui.sidebar.openPickedTogether',
    ).onClick()

    expect(openTerminalsTogether).toHaveBeenCalledWith(picked)
    expect(useSidebarPickStore.getState().picked).toEqual([])
    expect(deps.setActiveView).toHaveBeenCalledWith('workspace')
  })

  it('adds each picked chat to the current view', () => {
    const addTerminalToWorkspace = vi.fn()
    useProjectsStore.setState({ addTerminalToWorkspace })
    useSidebarPickStore.setState({ picked })

    itemLabeled(pickedChatsMenu(deps, 'risk', 'chat-1'), 'ui.sidebar.addPickedToCurrent').onClick()

    expect(addTerminalToWorkspace.mock.calls).toEqual([
      ['risk', 'chat-1'],
      ['charts', 'chat-2'],
    ])
  })
})
