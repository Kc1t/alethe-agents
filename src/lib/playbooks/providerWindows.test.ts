import { describe, expect, it } from 'vitest'

import { translate } from '../i18n'
import { BUILT_IN_PROVIDERS } from './catalog'
import { condLabel, cycleLabel, windowLabel } from './labels'
import { codexLiveUsage } from './liveUsage'
import { parseProviderCatalog } from './providerCatalog'
import {
  applyLiveUsage,
  conditionList,
  context,
  createPlaybooksState,
  evalToken,
  exportData,
  longWindow,
  toYaml,
  windowByToken,
  windowRead,
  windowsOf,
} from './state'
import { playbooksProblems } from './validate'

const t = (key: Parameters<typeof translate>[1], params?: Record<string, string | number>) =>
  translate('en', key, params)

const yaml = (providers: string, condition = 'deep') => `version: 1
providers: [${providers}]
tiers: {}
playbooks:
  solo:
    phases:
      - id: build
        rules:
          - { if: '${condition}', use: { tier: cheap } }
`

const INSTALLED = parseProviderCatalog(
  JSON.stringify({
    formatVersion: 1,
    providers: {
      acme: {
        label: 'Acme',
        cli: 'acme',
        adapter: 'built-in',
        readOnly: true,
        effort: false,
        reader: false,
        windows: [{ id: 'orbit', label: 'orbit', main: true, cycle: 'orbit cycle' }],
      },
    },
  }),
)

describe('quota windows from the catalog', () => {
  it('resolves an older window name to the window that replaced it', () => {
    const state = createPlaybooksState(yaml('agy, opencode'))
    expect(windowByToken(state, 'agy', 'gemini')).toMatchObject({ key: 'short', token: '5h' })
    expect(windowByToken(state, 'opencode', 'credits')).toMatchObject({ key: 'month' })
    applyLiveUsage(state, { agy: { short: 90 } })
    expect(evalToken(state, 'agy-gemini-above:80', context(state))).toBe(true)
  })

  it('prefers the first cycle window with a reading', () => {
    const state = createPlaybooksState(yaml('codex, gemini'))
    expect(longWindow(state, 'codex')?.token).toBe('week')
    applyLiveUsage(state, { codex: { month: 10 } })
    expect(longWindow(state, 'codex')?.token).toBe('month')
    expect(longWindow(state, 'gemini')).toBeNull()
  })

  it('leaves the Codex monthly window unread', () => {
    const state = createPlaybooksState(yaml('codex'))
    const window = { used_percent: 12, window_minutes: 10080, resets_at_ms: 0 }
    applyLiveUsage(state, {
      codex: codexLiveUsage({
        primary: window,
        secondary: window,
        plan: 'plus',
        rate_limited: false,
        reset_credits: 0,
      }),
    })
    expect(windowRead(state, 'codex', 'month')).toBe(false)
  })

  it('suggests a condition for every window of the providers in use', () => {
    const suggestions = conditionList(createPlaybooksState(yaml('claude, agy')))
    expect(suggestions).toEqual(
      expect.arrayContaining([
        'claude-opus-above:50',
        'claude-opus-above:80',
        'agy-5h-above:80',
        'agy-argon-above:80',
      ]),
    )
    expect(suggestions.some((token) => token.startsWith('codex-'))).toBe(false)
  })

  it('translates known windows and shows the catalog text for the others', () => {
    const state = createPlaybooksState(yaml('agy, codex'))
    const [fiveHours, week, argon] = windowsOf(state, 'agy')
    expect([fiveHours, week, argon].map((w) => windowLabel(t, w))).toEqual(['5h', 'week', 'argon'])
    expect(cycleLabel(t, windowsOf(state, 'codex')[2])).toBe('month')
  })

  it('keeps a condition on a window that no longer exists', () => {
    const state = createPlaybooksState(yaml('agy', 'agy-claude-above:80'))
    applyLiveUsage(state, { agy: { short: 99, week: 99 } })
    expect(evalToken(state, 'agy-claude-above:80', context(state))).toBe(false)
    expect(condLabel(state, t, 'agy-claude-above:80')).toBe('Antigravity claude over 80%')
    expect(toYaml(state)).toContain('agy-claude-above:80')
    expect(playbooksProblems(exportData(state))).toEqual([])
  })
})

describe('installed provider catalog', () => {
  it('marks only the providers Alethe does not know as coming from the skill', () => {
    const state = createPlaybooksState(yaml('acme'), new Date(), {
      ...BUILT_IN_PROVIDERS,
      ...INSTALLED,
    })
    expect(state.catalog.acme.fromSkill).toBe(true)
    expect(state.catalog.claude.fromSkill).toBeUndefined()
    expect(cycleLabel(t, windowsOf(state, 'acme')[0])).toBe('orbit cycle')
    expect(conditionList(state)).toContain('acme-orbit-above:80')
  })

  it('tells apart two providers whose ids start alike', () => {
    const acme = INSTALLED?.acme
    if (!acme) throw new Error('the installed catalog is invalid')
    const state = createPlaybooksState(yaml('acme, acme-pro'), new Date(), {
      acme,
      'acme-pro': { ...acme, label: 'Acme Pro' },
    })
    applyLiveUsage(state, { 'acme-pro': { orbit: 95 } })
    expect(evalToken(state, 'acme-pro-above:80', context(state))).toBe(true)
    expect(evalToken(state, 'acme-above:80', context(state))).toBe(false)
  })

  it('keeps the default providers when neither the file nor the catalog lists them', () => {
    const text = yaml('claude').replace('providers: [claude]\n', '')
    const state = createPlaybooksState(text, new Date(), INSTALLED ?? undefined)
    expect(state.providers).toEqual(['claude', 'codex'])
    expect(conditionList(state)).not.toContain('claude-opus-above:50')
    expect(playbooksProblems(exportData(state))).toEqual([])
  })

  it('uses the bundled catalog when none is given', () => {
    const state = createPlaybooksState(yaml('claude'))
    expect(Object.keys(state.catalog)).toEqual(Object.keys(BUILT_IN_PROVIDERS))
  })
})
