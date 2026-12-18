import { render } from '@testing-library/react'
import { expect, it } from 'vitest'

import { inMountOrder } from './workspaceSurface'

function Tabs({ active }: { active: string }) {
  const activeFirst = [active, ...['a', 'b', 'c'].filter((key) => key !== active)]
  return (
    <div>
      {inMountOrder(activeFirst.map((key) => ({ key }))).map(({ key }) => (
        <section key={key} />
      ))}
    </div>
  )
}

it('never moves a mounted tab in the DOM when another one becomes active', async () => {
  const { container, rerender } = render(<Tabs active="a" />)
  const moves = new MutationObserver(() => undefined)
  moves.observe(container, { childList: true, subtree: true })

  rerender(<Tabs active="c" />)
  rerender(<Tabs active="b" />)

  expect(moves.takeRecords()).toEqual([])
  moves.disconnect()
})
