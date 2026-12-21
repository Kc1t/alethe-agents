import { describe, expect, it } from 'vitest'

import { codeLanguageForPath, loadCodeLanguage } from './codeEditor.languages'

describe('codeLanguageForPath', () => {
  it.each([
    ['C:\\app\\src\\main.ts', 'typescript'],
    ['App.TSX', 'tsx'],
    ['index.mjs', 'javascript'],
    ['view.jsx', 'jsx'],
    ['package.json', 'json'],
    ['tsconfig.jsonc', 'json'],
    ['theme.css', 'css'],
    ['index.html', 'html'],
    ['README.md', 'markdown'],
    ['lib.rs', 'rust'],
    ['script.py', 'python'],
    ['ci.yml', 'yaml'],
    ['Cargo.toml', 'toml'],
    ['Cargo.lock', 'toml'],
    ['install.sh', 'shell'],
    ['/home/me/.bashrc', 'shell'],
    ['.env', 'properties'],
    ['.env.local', 'properties'],
    ['notes.txt', 'plain'],
    ['Makefile', 'plain'],
  ])('%s → %s', (path, language) => {
    expect(codeLanguageForPath(path)).toBe(language)
  })
})

describe('loadCodeLanguage', () => {
  it('needs no grammar for plain text', async () => {
    await expect(loadCodeLanguage('plain')).resolves.toEqual([])
  })

  it('loads grammars lazily', async () => {
    await expect(loadCodeLanguage('typescript')).resolves.toBeTruthy()
    await expect(loadCodeLanguage('properties')).resolves.toBeTruthy()
  })
})
