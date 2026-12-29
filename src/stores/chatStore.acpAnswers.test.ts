import { describe, expect, it } from 'vitest'

import type { AcpTool } from '../lib/chat/chatStream'
import {
  acpFormResult,
  acpModeAllows,
  acpPermissionResult,
  acpQuestions,
} from './chatStore.acpAnswers'

const tool = (name: string, ...paths: string[]): AcpTool => ({ id: 't', name, input: {}, paths })

describe('what the mode of the chat allows by itself', () => {
  it('lets edits through only inside the folder of the chat', () => {
    const allows = (...paths: string[]) =>
      acpModeAllows('acceptEdits', tool('Edit', ...paths), '/r')
    expect(allows('/r/src/a.ts')).toBe(true)
    expect(allows('/r/src/a.ts', '/etc/hosts')).toBe(false)
    expect(allows('/r/../etc/hosts')).toBe(false)
    expect(allows('/repo-other/a.ts')).toBe(false)
    // What `write ~/.zshrc` is reported as; OpenCode then writes in the home folder
    expect(allows('/r/~/.zshrc')).toBe(false)
    expect(allows('/r/src/a~.ts')).toBe(true)
    expect(allows()).toBe(false)
    expect(acpModeAllows('acceptEdits', tool('Write', 'C:\\Repo\\a.ts'), 'c:/repo')).toBe(true)
    expect(acpModeAllows('acceptEdits', tool('Write', 'C:\\Repo\\~\\a.ts'), 'C:\\Repo')).toBe(false)
    expect(acpModeAllows('acceptEdits', tool('Write', '\\\\pc\\r\\a.ts'), '\\\\pc\\r')).toBe(true)
  })

  it('asks about everything else unless the person gave full access', () => {
    expect(acpModeAllows('acceptEdits', tool('Bash', '/r'), '/r')).toBe(false)
    expect(acpModeAllows('default', tool('Edit', '/r/a'), '/r')).toBe(false)
    expect(acpModeAllows('plan', tool('Edit', '/r/a'), '/r')).toBe(false)
    expect(acpModeAllows('bypassPermissions', tool('Bash'), '/r')).toBe(true)
  })

  it('answers with the options of the agent', () => {
    expect(acpPermissionResult('allowSession')).toEqual({
      outcome: { outcome: 'selected', optionId: 'always' },
    })
  })
})

describe('the questions of a form', () => {
  const schema = {
    type: 'object',
    properties: {
      q0: {
        type: 'string',
        title: 'Color',
        description: 'Blue or green?',
        oneOf: [
          { const: 'blue', title: 'Blue', description: 'Like the sky' },
          { const: 'green', title: 'Green' },
        ],
      },
      q0_custom: { type: 'string', title: 'Color (other)' },
      q1: { type: 'array', title: 'Sizes', items: { anyOf: [{ const: 'S' }, { const: 'M' }] } },
    },
  }

  it('become cards, with the free field as the other answer', () => {
    expect(acpQuestions(schema)).toEqual([
      {
        id: 'q0',
        header: 'Color',
        question: 'Blue or green?',
        options: [
          { label: 'Blue', description: 'Like the sky' },
          { label: 'Green', description: '' },
        ],
        multiSelect: false,
        allowOther: true,
      },
      expect.objectContaining({ id: 'q1', multiSelect: true, allowOther: false }),
    ])
  })

  it('are answered by value, and by the free field for anything typed', () => {
    expect(acpFormResult(schema, { q0: ['Blue'], q1: ['S', 'M'] })).toEqual({
      action: 'accept',
      content: { q0: 'blue', q1: ['S', 'M'] },
    })
    expect(acpFormResult(schema, { q0: ['Red'] })).toEqual({
      action: 'accept',
      content: { q0_custom: 'Red' },
    })
  })

  it('are refused when the chat cannot show one of the fields', () => {
    expect(acpQuestions({ properties: { age: { type: 'number' } } })).toBeNull()
    expect(acpQuestions(undefined)).toBeNull()
  })
})
