import type { IBuffer } from '@xterm/xterm'
import { describe, expect, it } from 'vitest'

import { welcomeText } from '../../lib/onboarding/starter'
import { findWelcomeRows, isSampleShell } from './welcomeScene'

const plain = (text: string) => text.replace(/\u001b\[\d+m/g, '').split('\n')

function bufferOf(lines: string[]): IBuffer {
  return {
    length: lines.length,
    getLine: (row: number) =>
      row in lines ? { translateToString: () => lines[row].trimEnd() } : undefined,
  } as unknown as IBuffer
}

describe('isSampleShell', () => {
  it('is only the plain shell of the sample project', () => {
    expect(isSampleShell(null, '/Users/ana/Alethe/demo')).toBe(true)
    expect(isSampleShell('shell', 'C:\\Users\\ana\\Alethe\\demo')).toBe(true)
    expect(isSampleShell('claude', '/Users/ana/Alethe/demo')).toBe(false)
    expect(isSampleShell('shell', '/Users/ana/Alethe/demo/src')).toBe(false)
    expect(isSampleShell('shell', null)).toBe(false)
  })
})

describe('findWelcomeRows', () => {
  const welcome = plain(welcomeText('Welcome.\n\nPress Enter.'))

  it('covers the name and the blank rows around it, and not the message', () => {
    const lines = ['ana % cat welcome.txt', ...welcome, 'ana %']
    const found = findWelcomeRows(bufferOf(lines))
    expect(found).toEqual({ last: 9, count: 9 })
    expect(lines[10]).toBe(' Welcome.')
  })

  it('takes the newest one when the file was printed again', () => {
    const once = ['ana % cat welcome.txt', ...welcome]
    const found = findWelcomeRows(bufferOf([...once, ...once, 'ana %']))
    expect(found).toEqual({ last: once.length + 9, count: 9 })
  })

  it('waits for the message under the name', () => {
    expect(findWelcomeRows(bufferOf(['ana % cat welcome.txt', ...welcome.slice(0, 8)]))).toBeNull()
  })

  it('leaves any other terminal text alone', () => {
    expect(findWelcomeRows(bufferOf(['ana % ls', 'start-here.md', '', 'ana %']))).toBeNull()
    expect(findWelcomeRows(bufferOf([]))).toBeNull()
  })
})
