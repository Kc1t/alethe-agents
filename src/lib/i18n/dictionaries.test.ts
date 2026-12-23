import { describe, expect, it } from 'vitest'

import { useProjectsStore } from '../../stores/projectsStore'
import { dictionaryFor, loadLocale } from './dictionaries'
import { en } from './messages/en'
import { ptBR } from './messages/pt-BR'

describe('locale catalogues', () => {
  it('always has English', () => {
    expect(dictionaryFor('en')).toBe(en)
  })

  it('reports a catalogue that is already loaded as not newly loaded', async () => {
    await expect(loadLocale('pt-BR')).resolves.toBe(false)
    expect(dictionaryFor('pt-BR')).toBe(ptBR)
  })

  it('applies only the latest language pick', async () => {
    const { setLanguage } = useProjectsStore.getState()
    setLanguage('pt-BR')
    setLanguage('zh-CN')
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(useProjectsStore.getState().preferences.language).toBe('zh-CN')
  })
})
