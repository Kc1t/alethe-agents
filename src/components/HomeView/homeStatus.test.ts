import { describe, expect, it } from 'vitest'

import { translate } from '../../lib/i18n'
import type { HomeProject } from './homeProjects'
import { homeStatus } from './homeStatus'
const row: HomeProject = {
  project: { id: 'p', name: 'p', groupId: null, terminals: [] },
  agent: 'codex',
  status: 'working',
  at: 60_000,
}
const t: Parameters<typeof homeStatus>[2] = (key, values) => translate('en', key, values)
describe('Home status text', () => {
  it('shows known working duration with the agent label', () => {
    expect(homeStatus(row, 180_000, t)).toBe('Codex working for 2 min')
  })
  it('omits a duration when the transition is unknown', () => {
    expect(homeStatus({ ...row, at: 0 }, 180_000, t)).toBe('Codex working')
  })
  it('counts in hours and days once minutes stop helping', () => {
    const now = 60_000 + 26 * 3_600_000
    expect(homeStatus(row, 60_000 + 3 * 3_600_000, t)).toBe('Codex working for 3 hr')
    expect(homeStatus({ ...row, status: 'finished' }, now, t)).toBe('Codex finished yesterday')
  })
  it('does not describe a question as a permission request', () => {
    expect(
      homeStatus({ ...row, status: 'waiting', question: true, detail: 'Which file?' }, 180_000, t),
    ).toBe('Codex is waiting for you: Which file?')
  })
})
