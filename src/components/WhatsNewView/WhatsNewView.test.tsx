import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { CHANGELOG_RELEASES, releasesUpTo } from '../../lib/platform/changelogData'
import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import { WhatsNewTab } from '../TitleBar/WhatsNewTab'
import { WhatsNewView } from '.'
import { releasePicture } from './releasePictures'

const runReleaseAction = vi.hoisted(() => vi.fn())
vi.mock('./runReleaseAction', () => ({ runReleaseAction }))
vi.mock('./NewsBanner', () => ({ NewsBanner: () => null }))

describe('WhatsNewView', () => {
  beforeEach(() => {
    useProjectsStore.getState().setPreferences({ language: 'en', whatsNewAfterUpdate: true })
  })
  afterEach(() => {
    cleanup()
    runReleaseAction.mockClear()
  })

  it('shows the newest version with buttons that act in the app', () => {
    render(<WhatsNewView />)
    const newest = CHANGELOG_RELEASES[0].version
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(newest)
    fireEvent.click(screen.getByRole('button', { name: 'Open the sample' }))
    expect(runReleaseAction).toHaveBeenCalledWith('sample')
  })

  it('lists the notes of a version without a page of its own', () => {
    render(<WhatsNewView />)
    fireEvent.click(screen.getByRole('combobox', { name: 'Version' }))
    fireEvent.click(screen.getByRole('option', { name: 'Version 1.7.11' }))
    const changes = screen.getByRole('heading', { level: 2, name: 'What changed' })
    const notes = CHANGELOG_RELEASES.find((release) => release.version === '1.7.11')?.noteKeys
    expect(within(changes.parentElement!).getAllByRole('listitem')).toHaveLength(notes!.length)
  })

  it('can stop opening by itself', () => {
    render(<WhatsNewView />)
    fireEvent.click(screen.getByRole('checkbox'))
    expect(useProjectsStore.getState().preferences.whatsNewAfterUpdate).toBe(false)
  })

  it('has every picture in every language it is written for', () => {
    for (const { version, page } of CHANGELOG_RELEASES)
      for (const { picture } of page?.parts ?? [])
        if (picture)
          for (const language of ['en', 'pt-BR', 'zh-CN'] as const)
            expect(releasePicture(version, picture.name, language)).toBeTruthy()
  })

  it('never shows a build the notes of a later version', () => {
    expect(releasesUpTo('1.7.10')[0].version).toBe('1.7.10')
  })
})

describe('WhatsNewTab', () => {
  it('is there only while the page is open, and closes back to the workspace', () => {
    useUiStore.setState({ whatsNewOpen: false, activeView: 'workspace' })
    const { rerender } = render(<WhatsNewTab />)
    expect(screen.queryByRole('tab')).toBeNull()
    useUiStore.getState().openWhatsNew()
    rerender(<WhatsNewTab />)
    expect(screen.getByRole('tab')).toHaveAttribute('aria-selected', 'true')
    fireEvent.click(screen.getByRole('button', { name: "Close What's new" }))
    expect(useUiStore.getState()).toMatchObject({ whatsNewOpen: false, activeView: 'workspace' })
  })
})
