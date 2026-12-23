import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  checkForUpdate,
  installPendingUpdate,
  installRelease,
  updateFailureReason,
} from './updater'

const order = vi.hoisted(() => [] as string[])
const flush = vi.hoisted(() => vi.fn(async () => {}))

vi.mock('@tauri-apps/plugin-updater', () => ({
  check: vi.fn(async () => ({ version: '9.9.9', currentVersion: '1.0.0' })),
}))
vi.mock('../tauri/releases', () => ({
  downloadUpdate: vi.fn(async () => {
    order.push('download')
  }),
  downloadRelease: vi.fn(async (version: string) => {
    order.push(`download ${version}`)
  }),
  installDownloadedRelease: vi.fn(async () => {
    order.push('install')
  }),
}))
vi.mock('@tauri-apps/plugin-process', () => ({
  relaunch: vi.fn(async () => {
    order.push('relaunch')
  }),
}))
vi.mock('../../stores/projectsStore', () => ({ flushProjectsState: flush }))

beforeEach(() => {
  order.length = 0
  flush.mockReset()
  flush.mockImplementation(async () => {
    order.push('flush')
  })
})

describe('installPendingUpdate', () => {
  it('saves the workspace before the installer takes the process down', async () => {
    await checkForUpdate()
    await installPendingUpdate()

    expect(order).toEqual(['download', 'flush', 'install', 'relaunch'])
  })

  it('still installs when the workspace cannot be saved', async () => {
    flush.mockRejectedValueOnce(new Error('disk full'))
    await checkForUpdate()
    await installPendingUpdate()

    expect(order).toEqual(['download', 'install', 'relaunch'])
  })
})

describe('installRelease', () => {
  it('downloads the chosen version and installs it through the same teardown', async () => {
    await installRelease('1.7.8')

    expect(order).toEqual(['download 1.7.8', 'flush', 'install', 'relaunch'])
  })
})

describe('updateFailureReason', () => {
  const t = (key: string, vars?: Record<string, string | number>) => `${key} ${vars?.path}`

  it('explains an open copy that could not be replaced', () => {
    expect(updateFailureReason(t, 'running_copy_not_replaced:/opt/alethe')).toBe(
      'update.copyNotReplaced /opt/alethe',
    )
  })

  it('passes other errors through', () => {
    expect(updateFailureReason(t, 'no_release_downloaded')).toBe('no_release_downloaded')
  })
})
