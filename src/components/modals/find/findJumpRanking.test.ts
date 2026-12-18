import { describe, expect, it } from 'vitest'

import {
  type JumpCandidate,
  matchJump,
  normalizeForJump,
  queryWords,
  rankJumpCandidates,
} from './findJumpRanking'

const entry = (
  kind: JumpCandidate['kind'],
  name: string,
  extra: Partial<JumpCandidate> = {},
): JumpCandidate => ({ kind, key: `${kind}:${name}`, name, ...extra })

const names = (list: JumpCandidate[]) => list.map((item) => `${item.kind}:${item.name}`)

describe('quick open matching', () => {
  it('ignores case and accents', () => {
    expect(normalizeForJump('Ação Rápida')).toBe('acao rapida')
    expect(queryWords('  Café   API ')).toEqual(['cafe', 'api'])
  })

  it('needs every word, each in the name, the project or the extra text', () => {
    const terminal = entry('terminal', 'api server', { context: 'Alethe', extra: 'D:/repo' })
    expect(matchJump(terminal, queryWords('alethe server'))).toBe(3)
    expect(matchJump(terminal, queryWords('server api'))).toBe(2)
    expect(matchJump(terminal, queryWords('repo api'))).toBe(3)
    expect(matchJump(terminal, queryWords('alethe web'))).toBeNull()
  })

  it('tells an exact name from a prefix', () => {
    expect(matchJump(entry('chat', 'Build'), queryWords('build'))).toBe(0)
    expect(matchJump(entry('chat', 'Build fix'), queryWords('BUILD'))).toBe(1)
  })
})

describe('quick open ranking', () => {
  it('lists terminals by recent use, then projects, chats and commands', () => {
    const ranked = rankJumpCandidates(
      [
        entry('command', 'Open settings'),
        entry('chat', 'Fix tests', { recency: 5 }),
        entry('project', 'Alethe'),
        entry('terminal', 'old', { recency: 1 }),
        entry('terminal', 'new', { recency: 9 }),
      ],
      '',
    )
    expect(names(ranked)).toEqual([
      'terminal:new',
      'terminal:old',
      'project:Alethe',
      'chat:Fix tests',
      'command:Open settings',
    ])
  })

  it('puts exact and prefix names ahead of word matches of any kind', () => {
    const ranked = rankJumpCandidates(
      [
        entry('terminal', 'claude', { context: 'deploy', recency: 9 }),
        entry('command', 'Deploy preview'),
        entry('project', 'deploy'),
      ],
      'deploy',
    )
    expect(names(ranked)).toEqual(['project:deploy', 'command:Deploy preview', 'terminal:claude'])
  })

  it('caps the list', () => {
    const many = Array.from({ length: 5 }, (_, i) => entry('terminal', `t${i}`))
    expect(rankJumpCandidates(many, '', 3)).toHaveLength(3)
  })
})
