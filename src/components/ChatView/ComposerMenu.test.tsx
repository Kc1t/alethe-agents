import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { Menu, type MenuSection } from './ComposerMenu'

const option = (value: string) => ({ value, label: value.toUpperCase(), description: value })
const combos: MenuSection = { heading: 'Combos', options: [option('work'), option('home')] }
const models: MenuSection = {
  heading: 'Models',
  options: ['a/one', 'a/two', 'b/one', 'b/two'].map(option),
  few: [option('a/one')],
}

function open(sections: MenuSection[], onSelect = vi.fn()) {
  render(<Menu label="Now" sections={sections} value="work" onSelect={onSelect} />)
  fireEvent.click(screen.getByRole('button', { name: 'Now' }))
  return onSelect
}
const options = () =>
  screen.queryAllByRole('menuitemradio').map((item) => item.firstElementChild?.textContent)
const more = () => screen.queryByRole('menuitem', { name: 'See more models' })
const search = () => screen.getByRole('textbox', { name: 'Search models' })

afterEach(cleanup)

describe('a menu with more than it opens with', () => {
  it('opens with the few, and one click shows all of them with a search', () => {
    const onSelect = open([combos, models])
    expect(options()).toEqual(['WORK', 'HOME', 'A/ONE'])

    fireEvent.click(more()!)
    // The combos were all there already
    expect(options()).toEqual(['A/ONE', 'A/TWO', 'B/ONE', 'B/TWO'])
    expect(search()).toHaveFocus()

    fireEvent.change(search(), { target: { value: 'two' } })
    expect(options()).toEqual(['A/TWO', 'B/TWO'])
    fireEvent.click(screen.getByRole('menuitemradio', { name: /B\/TWO/ }))
    expect(onSelect).toHaveBeenCalledExactlyOnceWith('b/two')
    expect(options()).toEqual([])
  })

  it('takes the first match with Enter, and nothing before a search', () => {
    const onSelect = open([combos, models])
    fireEvent.click(more()!)
    fireEvent.keyDown(search(), { key: 'Enter' })
    expect(onSelect).not.toHaveBeenCalled()

    fireEvent.change(search(), { target: { value: 'b/' } })
    fireEvent.keyDown(search(), { key: 'Enter' })
    expect(onSelect).toHaveBeenCalledExactlyOnceWith('b/one')
  })

  it('goes back to the few, and says when nothing matches', () => {
    open([combos, models])
    fireEvent.click(more()!)
    fireEvent.change(search(), { target: { value: 'nothing like it' } })
    expect(screen.getByRole('status')).toHaveTextContent('No model found.')

    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(options()).toEqual(['WORK', 'HOME', 'A/ONE'])
    expect(more()).toHaveFocus()
  })

  it('folds the groups of the full list, all but the one in use', () => {
    const other: MenuSection = { heading: 'Other', options: [option('c/two')], few: [] }
    render(<Menu label="Now" sections={[models, other]} value="a/two" onSelect={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Now' }))
    fireEvent.click(more()!)
    expect(options()).toEqual(['A/ONE', 'A/TWO', 'B/ONE', 'B/TWO'])

    const heading = (name: string) => screen.getByRole('menuitem', { name })
    fireEvent.click(heading('Models 4'))
    expect(options()).toEqual([])
    fireEvent.click(heading('Other 1'))
    expect(options()).toEqual(['C/TWO'])
    expect(heading('Other 1')).toHaveAttribute('aria-expanded', 'true')

    // A search looks into the folded ones too
    fireEvent.change(search(), { target: { value: 'two' } })
    expect(options()).toEqual(['A/TWO', 'B/TWO', 'C/TWO'])
  })

  it('leaves out a group with none of the few, until everything is asked for', () => {
    open([combos, { ...models, few: [] }])
    expect(screen.queryByText('Models')).not.toBeInTheDocument()
    fireEvent.click(more()!)
    expect(screen.getByText('Models')).toBeInTheDocument()
  })
})

it('has no button for more when everything is there', () => {
  open([combos, { ...models, few: models.options }])
  expect(options()).toHaveLength(6)
  expect(more()).toBeNull()
})

describe('a menu that can be refreshed', () => {
  const refreshButton = () => screen.getByLabelText('Refresh list')
  const openWith = (onRefresh?: () => Promise<boolean>, sections = [combos, models]) => {
    const menu = { label: 'Now', value: 'work', onSelect: vi.fn(), onRefresh }
    const { rerender } = render(<Menu {...menu} sections={sections} />)
    fireEvent.click(screen.getByRole('button', { name: 'Now' }))
    return (next: MenuSection[]) => rerender(<Menu {...menu} sections={next} />)
  }
  const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  it('has the button only when it is given a way to', () => {
    openWith()
    expect(screen.queryByLabelText('Refresh list')).toBeNull()
  })

  it('stays open, shows what came, and turns long enough to be seen', async () => {
    const onRefresh = vi.fn(() => Promise.resolve(true))
    const show = openWith(onRefresh)
    fireEvent.click(refreshButton())
    show([{ ...combos, options: [...combos.options, option('new')] }, models])
    await wait(100)
    expect(options()).toEqual(['WORK', 'HOME', 'NEW', 'A/ONE'])
    expect(refreshButton()).toBeDisabled()

    await wait(1000)
    expect(refreshButton()).toBeEnabled()
    expect(onRefresh).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('says when there was no answer, until the next one', async () => {
    const onRefresh = vi.fn(() => Promise.resolve(false))
    openWith(onRefresh)
    fireEvent.click(refreshButton())
    await wait(1000)
    expect(screen.getByRole('status')).toHaveTextContent('OpenCode did not answer.')
    expect(options()).toHaveLength(3)

    onRefresh.mockResolvedValueOnce(true)
    fireEvent.click(refreshButton())
    expect(screen.queryByRole('status')).toBeNull()
    await wait(1000)
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('has it next to the search too, also when nothing matches', async () => {
    const onRefresh = vi.fn(() => Promise.resolve(true))
    openWith(onRefresh)
    fireEvent.click(more()!)
    fireEvent.change(search(), { target: { value: 'nothing like it' } })
    fireEvent.click(refreshButton())
    await wait(1000)
    expect(onRefresh).toHaveBeenCalledTimes(1)
    expect(search()).toHaveValue('nothing like it')
  })

  it('has it when there is nothing more to see', () => {
    openWith(() => Promise.resolve(true), [combos])
    expect(more()).toBeNull()
    expect(refreshButton()).toBeEnabled()
  })
})
