import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

import { playbookPicks } from './picks'
import { parsePlaybooksYaml } from './yaml'

describe('playbook picks', () => {
  it('follows the pick order and lists the strategies each playbook runs its workers with', () => {
    const picks = playbookPicks({
      pickOrder: [
        { when: 'Independent modules', playbook: 'parallel' },
        { when: 'Gone', playbook: 'missing' },
        { when: 'A narrow task', playbook: 'direct' },
      ],
      playbooks: {
        direct: { name: 'Direct', phases: [{ id: 'do', who: 'lead', runner: 'economy' }] },
        parallel: {
          phases: [
            { id: 'plan', who: 'lead' },
            { id: 'build', runner: 'parallel' },
            { id: 'review', runner: 'quality' },
            { id: 'again', runner: 'parallel' },
          ],
        },
      },
    })

    expect(picks).toEqual([
      {
        key: 'parallel',
        name: 'parallel',
        when: 'Independent modules',
        runners: ['parallel', 'quality'],
      },
      { key: 'direct', name: 'Direct', when: 'A narrow task', runners: [] },
    ])
  })

  it('reads nothing from a document that is not a playbooks file', () => {
    expect(playbookPicks(null)).toEqual([])
    expect(playbookPicks({ pickOrder: 'no' })).toEqual([])
  })

  it('reads every pick from the playbooks Alethe ships', () => {
    const shipped = readFileSync(
      resolve(__dirname, '../../../src-tauri/assets/skills/alethe/playbooks.yaml'),
      'utf8',
    )
    const picks = playbookPicks(parsePlaybooksYaml(shipped))

    expect(picks.length).toBeGreaterThan(5)
    expect(picks.every((pick) => pick.when && pick.name)).toBe(true)
  })
})
