export function isWindows(): boolean {
  if (typeof navigator === 'undefined') return false
  return /Windows/i.test(navigator.userAgent)
}

export function isLinux(): boolean {
  if (typeof navigator === 'undefined') return false
  return /Linux/i.test(navigator.userAgent) && !/Android/i.test(navigator.userAgent)
}

declare global {
  interface Window {
    __ALETHE_DMABUF__?: boolean
  }
}

export function hasDmabufRenderer(): boolean {
  return typeof window !== 'undefined' && window.__ALETHE_DMABUF__ === true
}

export function normalizeCwd(path: string): string {
  const trimmed = path.trim().replace(/[\\/]+$/, '')
  const unprefixed = trimmed.replace(/^\\\\\?\\UNC\\/i, '\\\\').replace(/^\\\\\?\\/, '')
  if (/^[a-z]:/i.test(unprefixed)) return unprefixed.replace(/\//g, '\\').toLowerCase()
  return unprefixed
}
