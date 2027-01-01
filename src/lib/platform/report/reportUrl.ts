export const REPOSITORY_URL = 'https://github.com/Kc1t/alethe-agents'
export const ISSUES_URL = `${REPOSITORY_URL}/issues`
const MAX_URL_LENGTH = 5999
export type ReportKind = 'bug' | 'idea'
export type ReportInput = {
  kind: ReportKind
  text: string
  steps: string
  version: string
  os: string
  agent: string
  unknownSteps: string
}
export function buildReportUrl(input: ReportInput): string {
  if (!input.text.trim()) throw new Error('empty_report')
  const url = new URL(`${ISSUES_URL}/new`)
  url.searchParams.set('template', input.kind === 'bug' ? 'bug_report.yml' : 'feature_request.yml')
  if (input.kind === 'bug') {
    url.searchParams.set('version', input.version)
    url.searchParams.set('os', input.os)
    url.searchParams.set('agent', input.agent)
  }
  const fields =
    input.kind === 'bug'
      ? [
          ['what-happened', input.text.trim()],
          ['steps', input.steps.trim() || input.unknownSteps],
        ]
      : [['problem', input.text.trim()]]
  const budget = Math.floor((MAX_URL_LENGTH - url.href.length) / fields.length)
  for (const [key, value] of fields) {
    let encoded = ''
    for (const point of value) {
      const next = new URLSearchParams({ [key]: point }).toString().split('=')[1]
      if (encoded.length + next.length + key.length + 2 > budget) break
      encoded += next
    }
    url.searchParams.set(key, decodeURIComponent(encoded.replace(/\+/g, ' ')))
  }
  return url.href
}
