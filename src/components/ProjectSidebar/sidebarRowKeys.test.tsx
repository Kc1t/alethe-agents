import { fireEvent, render } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { activateOnEnterOrSpace } from './sidebarRowKeys'

function row(activate: () => void) {
  const view = render(
    <div role="button" tabIndex={0} data-testid="row" onKeyDown={activateOnEnterOrSpace(activate)}>
      <button type="button" data-testid="inner">
        +
      </button>
    </div>,
  )
  return { row: view.getByTestId('row'), inner: view.getByTestId('inner') }
}

describe('sidebar row keys', () => {
  it('activates the row on Enter and Space', () => {
    const activate = vi.fn()
    const { row: element } = row(activate)
    fireEvent.keyDown(element, { key: 'Enter' })
    fireEvent.keyDown(element, { key: ' ' })
    expect(activate).toHaveBeenCalledTimes(2)
  })

  it('ignores other keys, modified keys and keys aimed at a control inside the row', () => {
    const activate = vi.fn()
    const { row: element, inner } = row(activate)
    fireEvent.keyDown(element, { key: 'a' })
    fireEvent.keyDown(element, { key: 'Enter', ctrlKey: true })
    fireEvent.keyDown(inner, { key: 'Enter' })
    expect(activate).not.toHaveBeenCalled()
  })
})
