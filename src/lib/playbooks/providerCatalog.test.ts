import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

import { BUILT_IN_PROVIDERS } from './catalog'
import { parseProviderCatalog } from './providerCatalog'

const COPY = resolve(__dirname, 'providers.json')
const VENDORED = resolve(__dirname, '../../../src-tauri/assets/skills/alethe/assets/providers.json')

const WINDOW = { id: '5h', label: '5h', main: true }
const PROVIDER = {
  label: 'Acme',
  cli: 'acme',
  adapter: 'built-in',
  readOnly: true,
  effort: false,
  reader: false,
  windows: [WINDOW],
}

const file = (providers: unknown, formatVersion: unknown = 1) =>
  JSON.stringify({ formatVersion, providers })
const withProvider = (patch: Record<string, unknown>) => file({ acme: { ...PROVIDER, ...patch } })
const withWindows = (...windows: unknown[]) => withProvider({ windows })

describe('parseProviderCatalog', () => {
  it('maps a valid file, trimming and capping its text and ignoring unknown fields', () => {
    const catalog = parseProviderCatalog(
      withProvider({
        label: `  ${'a'.repeat(50)}  `,
        cli: 'c'.repeat(80),
        future: true,
        windows: [
          { ...WINDOW, future: 1 },
          { id: 'orbit', label: ' orbit ', cycle: 'orbit', aliases: ['old'] },
        ],
      }),
    )
    expect(catalog?.acme).toEqual({
      label: 'a'.repeat(40),
      agent: 'acme',
      cli: 'c'.repeat(64),
      adapter: 'built-in',
      readOnly: true,
      effort: false,
      reader: false,
      models: [],
      windows: [
        { key: 'short', token: '5h', label: '5h', labelKey: 'fiveHours', main: true },
        { key: 'orbit', token: 'orbit', label: 'orbit', cycle: 'orbit', aliases: ['old'] },
      ],
    })
  })

  it('adds the page data of the providers Alethe knows', () => {
    expect(BUILT_IN_PROVIDERS.agy.agent).toBe('antigravity')
    expect(BUILT_IN_PROVIDERS.claude.models).toEqual(['haiku', 'sonnet', 'opus'])
    expect(BUILT_IN_PROVIDERS.claude.windows[2]).toMatchObject({ short: 'Opus' })
  })

  it.each([
    ['text that is not JSON', '{'],
    ['another format version', file({ acme: PROVIDER }, 2)],
    ['providers that are not a map', file([PROVIDER])],
    ['no provider', file({})],
    [
      'more than 64 providers',
      file(Object.fromEntries(Array.from({ length: 65 }, (_, i) => [`p${i}`, PROVIDER]))),
    ],
    ['an upper case id', file({ Acme: PROVIDER })],
    ['an id longer than 32 characters', file({ ['a'.repeat(33)]: PROVIDER })],
    ['an id of Object.prototype', file({ constructor: PROVIDER })],
    ['a __proto__ id', `{"formatVersion":1,"providers":{"__proto__":${JSON.stringify(PROVIDER)}}}`],
    ['a route name as id', file({ router9: PROVIDER })],
    ['a condition word as id', file({ spent: PROVIDER })],
    ['the automatic choice as id', file({ auto: PROVIDER })],
    ['no main window', withWindows({ id: 'orbit', label: 'orbit' })],
    [
      'more than 8 aliases',
      withWindows({ ...WINDOW, aliases: Array.from({ length: 9 }, (_, i) => `a${i}`) }),
    ],
    ['a blank label', withProvider({ label: '   ' })],
    ['a missing cli', withProvider({ cli: undefined })],
    ['an unknown adapter', withProvider({ adapter: 'plugin' })],
    ['a boolean written as text', withProvider({ readOnly: 'true' })],
    ['a missing boolean', withProvider({ reader: undefined })],
    ['an unknown dialect', withProvider({ dialect: 'other' })],
    ['no window', withWindows()],
    ['more than 8 windows', withWindows(...'abcdefghi'.split('').map((id) => ({ ...WINDOW, id })))],
    ['a window id with a dash', withWindows({ ...WINDOW, id: 'a-b' })],
    ['a reserved window id', withWindows({ ...WINDOW, id: 'reset' })],
    ['a window id of Object.prototype', withWindows({ ...WINDOW, id: 'constructor' })],
    ['a reserved alias', withWindows({ ...WINDOW, aliases: ['expires'] })],
    ['a repeated window id', withWindows(WINDOW, WINDOW)],
    ['an alias that repeats an id', withWindows(WINDOW, { ...WINDOW, id: 'b', aliases: ['5h'] })],
    ['two windows with one usage key', withWindows(WINDOW, { ...WINDOW, id: 'short' })],
    ['a main flag that is not a boolean', withWindows(WINDOW, { id: 'b', label: 'b', main: 1 })],
    ['a blank cycle', withWindows({ ...WINDOW, cycle: '' })],
  ])('rejects the whole file for %s', (_, text) => {
    expect(parseProviderCatalog(text)).toBeNull()
  })

  it('rejects the whole file when only one provider is wrong', () => {
    expect(parseProviderCatalog(file({ acme: PROVIDER, other: {} }))).toBeNull()
  })
})

describe('bundled provider catalog', () => {
  it.skipIf(!existsSync(VENDORED))('is the copy of the vendored skill', () => {
    expect(readFileSync(COPY, 'utf8')).toBe(readFileSync(VENDORED, 'utf8'))
  })
})
