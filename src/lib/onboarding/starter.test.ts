import { describe, expect, it } from 'vitest'

import { starterAgent, starterLayout, welcomeText } from './starter'

const agent = (id: string) => ({ id, label: id })

describe('starterAgent', () => {
  it('prefers an agent the app can chat with, whatever the order', () => {
    expect(starterAgent([agent('opencode'), agent('codex'), agent('claude')])?.id).toBe('claude')
    expect(starterAgent([agent('opencode'), agent('codex')])?.id).toBe('codex')
    expect(starterAgent([agent('opencode'), agent('cursor')])?.id).toBe('opencode')
    expect(starterAgent([])).toBeNull()
  })

  it('starts with the imported agent only when it is one of the chosen', () => {
    const chosen = [agent('claude'), agent('opencode')]
    expect(starterAgent(chosen, 'opencode')?.id).toBe('opencode')
    expect(starterAgent(chosen, 'codex')?.id).toBe('claude')
  })
})

describe('welcomeText', () => {
  it('stays plain ASCII and narrow, so no terminal breaks the logo', () => {
    const logo = welcomeText('Olá').split('\n').slice(2, 6)
    for (const line of logo) {
      expect(line).toMatch(/^\u001b\[1m[\u0020-\u007e]+\u001b\[0m$/)
      expect(line.length - 8).toBeLessThanOrEqual(34)
    }
    expect(welcomeText('Olá\n\nfim')).toContain('\n Olá\n\n fim\n')
  })
})

describe('starterLayout', () => {
  it('gives the conversation the wide side, and stacks the welcome over the page', () => {
    const { cells, colSizes } = starterLayout({ terminal: 't', agent: 'a', page: 'p' })
    expect(cells.t).toMatchObject({ col: 1, row: 1 })
    expect(cells.p).toMatchObject({ col: 1, row: 2 })
    expect(cells.a).toMatchObject({ col: 2, row: 1, rowSpan: 2 })
    expect(colSizes).toEqual([2, 3])
  })

  it('puts two panes side by side, the terminal first', () => {
    const layout = starterLayout({ terminal: 't', agent: 'a', page: null })
    expect(layout).toMatchObject({ cols: 2, rows: 1 })
    expect(layout.cells.a.col).toBe(2)
    expect(starterLayout({ terminal: 't', agent: null, page: 'p' }).cells.p.col).toBe(2)
  })
})
