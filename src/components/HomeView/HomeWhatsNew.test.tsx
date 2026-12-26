import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { translate } from '../../lib/i18n'
import { HomeWhatsNew } from './HomeWhatsNew'

vi.mock('../../lib/platform/changelogData', () => ({
  CHANGELOG_RELEASES: [
    {
      version: '1.7.10',
      date: '2026-12-17',
      noteKeys: [
        'whatsNew.v1710.note1',
        'whatsNew.v1710.note2',
        'whatsNew.v1710.note3',
        'whatsNew.v1710.note4',
        'whatsNew.v1710.note5',
        'whatsNew.v1710.note6',
      ],
    },
  ],
  formatReleaseDate: (date: string) => date,
}))

const latest = { version: '1.7.10', noteKeys: ['whatsNew.v1710.note1'] as const, total: 6 }

describe('HomeWhatsNew', () => {
  it('shows the first notes of the latest release', () => {
    render(<HomeWhatsNew language="en" onOpenAll={() => {}} />)

    expect(screen.getByText(`v${latest.version}`)).toBeInTheDocument()
    expect(screen.getAllByRole('listitem')).toHaveLength(4)
    expect(screen.getByText(translate('en', latest.noteKeys[0]))).toBeInTheDocument()
  })

  it('opens every release from the rest of the notes', () => {
    const onOpenAll = vi.fn()
    render(<HomeWhatsNew language="en" onOpenAll={onOpenAll} />)

    const hidden = latest.total - 4
    fireEvent.click(screen.getByRole('button', { name: `+${hidden} more in this release` }))

    expect(onOpenAll).toHaveBeenCalledOnce()
  })
})
