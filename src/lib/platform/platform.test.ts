import { afterEach, describe, expect, it, vi } from 'vitest'

import { hasDmabufRenderer, isLinux, isWindows, normalizeCwd } from './platform'

function setUserAgent(ua: string) {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(ua)
}

describe('isWindows', () => {
  afterEach(() => vi.restoreAllMocks())

  it('detects Windows from the user agent', () => {
    setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36')
    expect(isWindows()).toBe(true)
  })

  it('is false on Linux', () => {
    setUserAgent('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36')
    expect(isWindows()).toBe(false)
  })
})

describe('isLinux', () => {
  afterEach(() => vi.restoreAllMocks())

  it('detects Linux from the user agent', () => {
    setUserAgent('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15')
    expect(isLinux()).toBe(true)
  })

  it('is false on Windows', () => {
    setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36')
    expect(isLinux()).toBe(false)
  })
})

describe('hasDmabufRenderer', () => {
  afterEach(() => {
    delete window.__ALETHE_DMABUF__
  })

  it('is off unless the backend turned it on', () => {
    expect(hasDmabufRenderer()).toBe(false)
    window.__ALETHE_DMABUF__ = true
    expect(hasDmabufRenderer()).toBe(true)
  })
})

describe('normalizeCwd', () => {
  it('strips the trailing slash', () => {
    expect(normalizeCwd('/home/user/project/')).toBe('/home/user/project')
  })

  it('normalizes separators and case only for paths with a drive letter (Windows)', () => {
    expect(normalizeCwd('C:/Users/Miguel/Project/')).toBe('c:\\users\\miguel\\project')
    expect(normalizeCwd('C:\\Users\\Miguel\\Project')).toBe('c:\\users\\miguel\\project')
  })

  it('keeps case and separators in Unix paths (case-sensitive)', () => {
    expect(normalizeCwd('/home/user/Project')).toBe('/home/user/Project')
    expect(normalizeCwd('/home/user/project')).toBe('/home/user/project')
  })

  it('strips the verbatim prefix so worktrees match their real path', () => {
    expect(normalizeCwd('\\\\?\\D:\\Projetos\\PICLESV2\\.alethe\\worktrees\\opencode-x')).toBe(
      normalizeCwd('D:\\Projetos\\PICLESV2\\.alethe\\worktrees\\opencode-x'),
    )
  })

  it('strips the verbatim UNC prefix', () => {
    expect(normalizeCwd('\\\\?\\UNC\\server\\share\\project')).toBe('\\\\server\\share\\project')
  })
})
