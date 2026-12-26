import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

const SRC = resolve(__dirname, '..')
const COMPOSES = /composes:\s*([^;]+?)(?:\s+from\s+['"]([^'"]+)['"])?\s*;/g

function brokenComposes(): string[] {
  const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter((file) =>
    file.endsWith('.module.css'),
  )
  return files.flatMap((file) => {
    const path = join(SRC, file)
    const css = readFileSync(path, 'utf8')
    return [...css.matchAll(COMPOSES)].flatMap(([, names = '', from]) => {
      const target = from ? resolve(dirname(path), from) : path
      const targetCss = existsSync(target) ? readFileSync(target, 'utf8') : ''
      return names
        .trim()
        .split(/\s+/)
        .filter((name) => !new RegExp(`\\.${name}(?![\\w-])`).test(targetCss))
        .map((name) => `${file}: .${name} is not in ${from ?? 'the same file'}`)
    })
  })
}

// Vite drops a composed class that does not exist without a warning, so the layout breaks silently.
describe('CSS modules', () => {
  it('compose only classes that exist', () => {
    expect(brokenComposes()).toEqual([])
  })
})
