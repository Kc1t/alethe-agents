import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { useUiStore } from '../../stores/uiStore'
import { ModalSlot } from './ModalSlot'

afterEach(() => {
  cleanup()
  act(() => useUiStore.setState({ openModal: null }))
})

describe('ModalSlot', () => {
  it('renders nothing until its modal opens', () => {
    render(
      <ModalSlot kind="findJump">
        <p>modal</p>
      </ModalSlot>,
    )
    expect(screen.queryByText('modal')).toBeNull()
    act(() => useUiStore.setState({ openModal: 'findJump' }))
    expect(screen.getByText('modal')).toBeTruthy()
  })

  it('unmounts on close unless asked to keep the modal mounted', () => {
    render(
      <>
        <ModalSlot kind="findJump">
          <p>dropped</p>
        </ModalSlot>
        <ModalSlot kind="findJump" keepMounted>
          <p>kept</p>
        </ModalSlot>
      </>,
    )
    act(() => useUiStore.setState({ openModal: 'findJump' }))
    act(() => useUiStore.setState({ openModal: null }))
    expect(screen.queryByText('dropped')).toBeNull()
    expect(screen.getByText('kept')).toBeTruthy()
  })

  it('does not mount for another modal', () => {
    render(
      <ModalSlot kind="findJump" keepMounted>
        <p>modal</p>
      </ModalSlot>,
    )
    act(() => useUiStore.setState({ openModal: 'profiles' }))
    expect(screen.queryByText('modal')).toBeNull()
  })
})
