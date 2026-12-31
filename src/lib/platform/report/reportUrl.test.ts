import { describe, expect, it } from 'vitest'

import { buildReportUrl } from './reportUrl'
const base = {
  kind: 'bug' as const,
  text: 'a & b?',
  steps: '',
  version: '1.8.0',
  os: 'Windows',
  agent: 'Codex',
  unknownSteps: 'Unknown',
}
describe('report URL', () => {
  it('encodes the bug fields and substitutes unknown steps', () => {
    const url = new URL(buildReportUrl(base))
    expect(url.searchParams.get('what-happened')).toBe('a & b?')
    expect(url.searchParams.get('steps')).toBe('Unknown')
  })
  it('rejects an empty report', () => {
    expect(() => buildReportUrl({ ...base, text: ' ' })).toThrow()
  })
  it('keeps unicode reports below 6000 characters', () => {
    expect(
      buildReportUrl({ ...base, text: '😀'.repeat(10000), steps: '界'.repeat(10000) }).length,
    ).toBeLessThan(6000)
  })
  it('attaches only the problem to an idea', () => {
    const url = new URL(buildReportUrl({ ...base, kind: 'idea' }))
    expect([...url.searchParams.keys()]).toEqual(['template', 'problem'])
  })
})
