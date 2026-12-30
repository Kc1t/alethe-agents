import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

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
