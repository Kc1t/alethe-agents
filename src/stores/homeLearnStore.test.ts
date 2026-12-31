import { afterEach, describe, expect, it } from 'vitest'

import { readScopedStorage, setStorageNamespace } from '../lib/storageNamespace'
import { useHomeLearnStore } from './homeLearnStore'

afterEach(() => {
  setStorageNamespace('default')
  localStorage.clear()
})
describe('Home learned news version', () => {
  it('persists only the opened version in the active namespace', () => {
    setStorageNamespace('home-test')
    useHomeLearnStore.getState().markOpened('1.8.0')
    expect(readScopedStorage('home.openedNewsVersion')).toBe('1.8.0')
    expect(useHomeLearnStore.getState().openedVersion).toBe('1.8.0')
    setStorageNamespace('another-profile')
    expect(readScopedStorage('home.openedNewsVersion')).toBeNull()
  })
})
