import { describe, expect, it } from 'vitest'

import {
  comparablePath,
  type FileOpenProject,
  isBinaryPath,
  projectContaining,
  routeFileOpen,
} from './fileOpenRoute'

const APP: FileOpenProject = {
  id: 'app',
  path: 'C:\\Code\\app',
  terminals: [
    { id: 'chat-1', kind: 'chat' },
    { id: 'file-1', kind: 'file', filePath: 'C:\\Code\\app\\src\\main.ts' },
  ],
}
const NESTED: FileOpenProject = { id: 'nested', path: 'C:/Code/app/packages/ui', terminals: [] }
const OTHER: FileOpenProject = { id: 'other', path: '/home/me/other', terminals: [] }
const PROJECTS = [APP, NESTED, OTHER]

describe('routeFileOpen', () => {
  it('sends markdown to the right-sidebar reader', () => {
    expect(
      routeFileOpen({ path: 'C:/Code/app/README.md', hostProjectId: 'app', projects: PROJECTS }),
    ).toEqual({ kind: 'markdownSidebar', path: 'C:/Code/app/README.md' })
  })

  it('keeps images and binaries on VS Code', () => {
    for (const path of ['C:/Code/app/logo.png', 'C:/Code/app/dist/app.exe', 'C:/x/a.PDF']) {
      expect(routeFileOpen({ path, hostProjectId: 'app', projects: PROJECTS }).kind).toBe('vscode')
    }
  })

  it('opens text in a file pane of the host project', () => {
    expect(
      routeFileOpen({ path: 'C:/Code/app/src/new.ts', hostProjectId: 'app', projects: PROJECTS }),
    ).toEqual({
      kind: 'filePane',
      path: 'C:/Code/app/src/new.ts',
      projectId: 'app',
      reusePaneId: null,
    })
  })

  it('hosts a file outside the folder in the chat project', () => {
    const route = routeFileOpen({ path: 'D:/tmp/x.json', hostProjectId: 'app', projects: PROJECTS })
    expect(route).toMatchObject({ kind: 'filePane', projectId: 'app' })
  })

  it('reuses an open pane for the same file, across slashes, case and a line suffix', () => {
    const route = routeFileOpen({
      path: 'c:/code/APP/src/main.ts:42:7',
      hostProjectId: 'app',
      projects: PROJECTS,
    })
    expect(route).toMatchObject({ kind: 'filePane', reusePaneId: 'file-1' })
  })

  it('falls back to the deepest project holding the file when the chat has none', () => {
    const route = routeFileOpen({
      path: 'C:\\Code\\app\\packages\\ui\\button.tsx',
      hostProjectId: null,
      projects: PROJECTS,
    })
    expect(route).toMatchObject({ kind: 'filePane', projectId: 'nested' })
  })

  it('falls back to VS Code when no project can host the file', () => {
    expect(
      routeFileOpen({ path: 'E:/loose/notes.txt', hostProjectId: null, projects: PROJECTS }),
    ).toEqual({ kind: 'vscode', path: 'E:/loose/notes.txt' })
    expect(
      routeFileOpen({ path: '/tmp/a.ts', hostProjectId: 'missing', projects: PROJECTS }).kind,
    ).toBe('vscode')
  })

  it('opens dotfiles such as .env as text', () => {
    expect(
      routeFileOpen({ path: 'C:/Code/app/.env', hostProjectId: 'app', projects: PROJECTS }).kind,
    ).toBe('filePane')
  })
})

describe('path helpers', () => {
  it('folds case only for Windows paths', () => {
    expect(comparablePath('C:\\A\\b\\')).toBe('c:/a/b')
    expect(comparablePath('/Home/A')).toBe('/Home/A')
  })

  it('does not match a sibling folder that shares a prefix', () => {
    expect(projectContaining('C:/Code/application/x.ts', PROJECTS)).toBeNull()
  })

  it('treats extensionless files and dotfiles as text', () => {
    expect(isBinaryPath('Makefile')).toBe(false)
    expect(isBinaryPath('.gitignore')).toBe(false)
    expect(isBinaryPath('icon.SVG')).toBe(true)
  })
})
