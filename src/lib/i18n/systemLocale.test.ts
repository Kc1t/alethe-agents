import { describe, expect, it } from 'vitest'

import { matchLocale } from './systemLocale'

describe('matchLocale', () => {
  it('takes the first language the app speaks, in any region', () => {
    expect(matchLocale(['pt-PT', 'en-US'])).toBe('pt-BR')
    expect(matchLocale(['fr-FR', 'zh-Hans-CN', 'en'])).toBe('zh-CN')
    expect(matchLocale(['en-GB', 'pt-BR'])).toBe('en')
  })

  it('prefers the language of the place when the system is in English', () => {
    expect(matchLocale(['en-BR', 'pt-BR'])).toBe('pt-BR')
    expect(matchLocale(['en-US'], 'America/Sao_Paulo')).toBe('pt-BR')
    expect(matchLocale(['en-US'], 'Asia/Shanghai')).toBe('zh-CN')
    expect(matchLocale(['en-US'], 'America/New_York')).toBe('en')
    expect(matchLocale(['zh-CN'], 'America/Sao_Paulo')).toBe('zh-CN')
    expect(matchLocale(['fr-FR'], 'America/Manaus')).toBe('pt-BR')
  })

  it('answers nothing when it speaks none of them', () => {
    expect(matchLocale(['fr', 'de-DE'])).toBeNull()
    expect(matchLocale([])).toBeNull()
  })
})
